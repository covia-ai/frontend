"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { browserStorage, syncStoreAcrossTabs } from "@/lib/persist-storage";
import type { VenueAuth } from "@/hooks/use-auth";
import type { PaletteItemKind } from "@/lib/command-palette";

export function paletteAccount(auth: VenueAuth | undefined) {
  return auth ? `${auth.type}:${auth.did}` : null;
}

export type PaletteRecentItem = {
  // Public account identity only. A signed-out visit has its own history.
  account: string | null;
  kind: PaletteItemKind;
  id: string;
  title: string;
  venueId: string;
  href: string;
  requiresVenueSwitch: boolean;
};

const MAX_RECENT_ITEMS = 10;

type CommandPaletteStore = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  recentItems: PaletteRecentItem[];
  pushRecent: (item: PaletteRecentItem) => void;
};

const sameItem = (a: PaletteRecentItem, b: PaletteRecentItem) =>
  a.account === b.account && a.kind === b.kind && a.id === b.id && a.venueId === b.venueId;

export const useCommandPalette = create<CommandPaletteStore>()(
  persist(
    (set, get) => ({
      open: false,
      setOpen: (open) => set({ open }),
      toggle: () => set({ open: !get().open }),
      recentItems: [],
      pushRecent: (item) =>
        set((state) => ({
          recentItems: [item, ...state.recentItems.filter((r) => !sameItem(r, item))].slice(
            0,
            MAX_RECENT_ITEMS,
          ),
        })),
    }),
    {
      name: "command-palette",
      storage: createJSONStorage(browserStorage),
      partialize: (state) => ({ recentItems: state.recentItems }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<CommandPaletteStore> | undefined;
        // Old entries had no owner. They cannot safely be attributed to
        // whichever account happens to be active on the next visit.
        const recentItems = Array.isArray(saved?.recentItems)
          ? saved.recentItems.filter(
              (item): item is PaletteRecentItem =>
                !!item && typeof item === "object" && typeof item.id === "string" &&
                (item.account === null || typeof item.account === "string"),
            )
          : [];
        return { ...current, recentItems: recentItems.slice(0, MAX_RECENT_ITEMS) };
      },
    },
  ),
);

syncStoreAcrossTabs(useCommandPalette);

// Disconnecting removes the whole venue. Forgetting an account only
// removes that account's history on the affected venues.
export function forgetPaletteHistory(venueIds: string[], auth?: VenueAuth) {
  useCommandPalette.setState(({ recentItems }) => ({
    recentItems: recentItems.filter((item) =>
      !venueIds.includes(item.venueId) || (auth && item.account !== paletteAccount(auth))
    ),
  }));
}
