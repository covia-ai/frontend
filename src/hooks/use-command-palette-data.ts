"use client";

import type { Venue } from "@covia/covia-sdk";
import { useEffect, useMemo } from "react";
import { useVenues } from "@/hooks/use-venues";
import { useAuthStore } from "@/hooks/use-auth";
import { useLatestQuery } from "@/hooks/use-latest-query";
import { venueScope } from "@/lib/venue-scope";
import { getVenueFor } from "@/lib/venue-registry";
import { fetchVenueItems, type PaletteItem } from "@/lib/command-palette";

const CACHE_TTL_MS = 30_000;

type CacheEntry = { items: PaletteItem[]; fetchedAt: number };

// Module-level so results survive the palette closing and reopening — the
// dialog's "results within ~150ms" acceptance line only holds if reopening
// doesn't refetch everything from scratch.
const cache = new WeakMap<Venue, CacheEntry>();

function itemsFromCache(clients: Venue[]): PaletteItem[] {
  return clients.flatMap((venue) => cache.get(venue)?.items ?? []);
}

export type CommandPaletteData = {
  items: PaletteItem[];
  refreshing: boolean;
  unreachableVenueIds: string[];
};

// What a refresh publishes: the venue set it read for, that set's items as of
// the read, and the venues that could not be reached.
type Refresh = { scope: string; items: PaletteItem[]; unreachableVenueIds: string[] };

const NO_REFRESH: Refresh = { scope: "", items: [], unreachableVenueIds: [] };

// Fetches every connected venue's palette catalog in parallel, lazily (only
// once `active`, i.e. the palette is actually open). Cached results render
// immediately; anything past CACHE_TTL_MS refreshes silently in the
// background without clearing what's already on screen.
export function useCommandPaletteData(active: boolean): CommandPaletteData {
  const venues = useVenues((state) => state.venues);
  const authMap = useAuthStore((state) => state.authMap);
  // A change of account or endpoint gets a different client even if the
  // venue ID is unchanged. Do not construct clients until the palette opens.
  const clients = useMemo(
    () => active ? venues.map((v) => getVenueFor(v, authMap[v.venueId] ?? null)) : [],
    [active, venues, authMap],
  );
  // Do not retain SDK clients (and their credentials) in the last result.
  const scope = clients.map(venueScope).join(",");
  const { data: refresh, loading: refreshing, run } = useLatestQuery<Refresh>(NO_REFRESH);

  useEffect(() => {
    if (!active) return;
    const now = Date.now();
    const stale = clients.flatMap((venue, index) => {
      const cached = cache.get(venue);
      if (cached && now - cached.fetchedAt <= CACHE_TTL_MS) return [];
      return [{ venue, descriptor: venues[index] }];
    });
    if (stale.length === 0) return;

    void run(async () => {
      const results = await Promise.allSettled(
        stale.map(async ({ venue, descriptor }) => {
          const auth = authMap[descriptor.venueId];
          const { items: venueItems, failed } = await fetchVenueItems(venue, descriptor, {
            authenticated: !!auth,
          });
          cache.set(venue, { items: venueItems, fetchedAt: Date.now() });
          return { venueId: descriptor.venueId, failed };
        }),
      );
      const unreachableVenueIds = results
        .map((result, i) =>
          result.status === "rejected" || result.value.failed ? stale[i].descriptor.venueId : null,
        )
        .filter((id): id is string => id !== null);
      return { scope, items: itemsFromCache(clients), unreachableVenueIds };
    });
  }, [active, venues, clients, scope, authMap, run]);

  const current = active && refresh.scope === scope;
  const items = useMemo(
    () => current ? refresh.items : itemsFromCache(clients),
    [current, refresh, clients],
  );

  return { items, refreshing, unreachableVenueIds: current ? refresh.unreachableVenueIds : [] };
}
