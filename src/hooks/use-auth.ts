"use client";

import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { useVenues } from "@/hooks/use-venues";
import { browserStorage, syncStoreAcrossTabs } from "@/lib/persist-storage";
import { resetIdentity } from "@/lib/analytics";

export type BearerVenueAuth = {
  type: "bearer";
  token: string;
  did: string;
};

export type KeyPairVenueAuth = {
  type: "keypair";
  privateKeyHex: string;
  did: string;
};

export type VenueAuth = BearerVenueAuth | KeyPairVenueAuth;

// An account is identified within a venue by (did, type) — the same DID can in
// principle exist both as a device key and as an OAuth identity.
const sameAccount = (a: VenueAuth, did: string, type?: VenueAuth["type"]) =>
  a.did === did && (type === undefined || a.type === type);

// Most-recently-used first, deduplicated by (did, type).
function upsertAccount(list: VenueAuth[] | undefined, auth: VenueAuth): VenueAuth[] {
  return [auth, ...(list ?? []).filter((a) => !sameAccount(a, auth.did, auth.type))];
}

type AuthStore = {
  // The active account per venue — what the rest of the app authenticates with.
  authMap: Record<string, VenueAuth>;
  // Recent accounts, most-recently-used first. Bearers live only in this tab
  // and are forgotten on sign-out; device keys remain until explicitly removed.
  accountsMap: Record<string, VenueAuth[]>;
  // The default device key — what the sign-in dialog offers first.
  deviceKeyHex: string | null;
  // Every local Ed25519 keypair this browser knows (private key hex). The
  // default key is one of these; managed on the profile's Keys tab.
  deviceKeys: string[];
  addDeviceKey: (hex: string) => void;
  // Removes the key from this browser entirely: the known-key list and every
  // account that signed in with it, on every venue.
  removeDeviceKey: (hex: string) => void;
  loginWithToken: (venueId: string, token: string, did: string) => void;
  loginWithKeypair: (venueId: string, privateKeyHex: string, did: string) => void;
  // Reactivate a known account on a venue (also marks it most recently used).
  switchAccount: (venueId: string, did: string, type?: VenueAuth["type"]) => void;
  // Forget an account entirely; clears the active slot if it was active.
  removeAccount: (venueId: string, did: string, type?: VenueAuth["type"]) => void;
  getDeviceKeyHex: () => string | null;
  setDeviceKeyHex: (hex: string) => void;
  // Deactivates the venue account and forgets its bearer credentials.
  // Device-key accounts remain available for deliberate reactivation.
  logout: (venueId: string) => void;
  // Drops ALL auth state for a venue id — used when the venue is removed, or
  // its identity is replaced (restart with a fresh DID): credentials scoped to
  // an id the app no longer knows only leave orphans.
  purgeVenueAuth: (venueId: string) => void;
  getAuthForVenue: (venueId: string) => VenueAuth | null;
};

function accountsOfType(
  state: Pick<AuthStore, "authMap" | "accountsMap">,
  type: VenueAuth["type"],
): Pick<AuthStore, "authMap" | "accountsMap"> {
  return {
    authMap: Object.fromEntries(Object.entries(state.authMap).filter(([, a]) => a.type === type)),
    accountsMap: Object.fromEntries(Object.entries(state.accountsMap)
      .map(([venueId, accounts]) => [venueId, accounts.filter((a) => a.type === type)] as const)
      .filter(([, accounts]) => accounts.length > 0)),
  };
}

export function useCurrentAuth(): VenueAuth | null {
  const selectedVenueId = useVenues((state) => state.selectedVenueId);
  return useAuthStore((state) =>
    selectedVenueId ? state.authMap[selectedVenueId] ?? null : null,
  );
}

export function useIsAuthenticated(): boolean {
  return useCurrentAuth() !== null;
}

export const useAuthStore = create(
  persist<AuthStore>(
    (set, get) => ({
      authMap: {},
      accountsMap: {},
      deviceKeyHex: null,
      deviceKeys: [],

      addDeviceKey: (hex: string) => {
        const { deviceKeys, deviceKeyHex } = get();
        set({
          deviceKeys: deviceKeys.includes(hex) ? deviceKeys : [...deviceKeys, hex],
          // The first key a browser learns becomes its default.
          deviceKeyHex: deviceKeyHex ?? hex,
        });
      },

      removeDeviceKey: (hex: string) => {
        const { deviceKeys, deviceKeyHex, authMap, accountsMap } = get();
        const remaining = deviceKeys.filter((k) => k !== hex);
        // Accounts carry their own copy of the key, so dropping it from the
        // list alone would leave it stored — and still usable to sign in.
        const usesKey = (a: VenueAuth) => a.type === "keypair" && a.privateKeyHex === hex;
        set({
          deviceKeys: remaining,
          deviceKeyHex: deviceKeyHex === hex ? remaining[0] ?? null : deviceKeyHex,
          authMap: Object.fromEntries(
            Object.entries(authMap).filter(([, auth]) => !usesKey(auth)),
          ),
          accountsMap: Object.fromEntries(
            Object.entries(accountsMap)
              .map(([venueId, accounts]) => [venueId, accounts.filter((a) => !usesKey(a))] as const)
              .filter(([, accounts]) => accounts.length > 0),
          ),
        });
      },

      loginWithToken: (venueId: string, token: string, did: string) => {
        const auth: VenueAuth = { type: "bearer", token, did };
        const { authMap, accountsMap } = get();
        set({
          authMap: { ...authMap, [venueId]: auth },
          accountsMap: { ...accountsMap, [venueId]: upsertAccount(accountsMap[venueId], auth) },
        });
      },

      loginWithKeypair: (venueId: string, privateKeyHex: string, did: string) => {
        const auth: VenueAuth = { type: "keypair", privateKeyHex, did };
        const { authMap, accountsMap } = get();
        set({
          authMap: { ...authMap, [venueId]: auth },
          accountsMap: { ...accountsMap, [venueId]: upsertAccount(accountsMap[venueId], auth) },
        });
      },

      switchAccount: (venueId: string, did: string, type?: VenueAuth["type"]) => {
        const { authMap, accountsMap } = get();
        const account = (accountsMap[venueId] ?? []).find((a) => sameAccount(a, did, type));
        if (!account) return;
        set({
          authMap: { ...authMap, [venueId]: account },
          accountsMap: { ...accountsMap, [venueId]: upsertAccount(accountsMap[venueId], account) },
        });
      },

      removeAccount: (venueId: string, did: string, type?: VenueAuth["type"]) => {
        const { authMap, accountsMap } = get();
        const remaining = (accountsMap[venueId] ?? []).filter(
          (a) => !sameAccount(a, did, type),
        );
        const nextAccounts = { ...accountsMap };
        if (remaining.length > 0) nextAccounts[venueId] = remaining;
        else delete nextAccounts[venueId];

        const nextAuth = { ...authMap };
        const active = authMap[venueId];
        if (active && sameAccount(active, did, type)) delete nextAuth[venueId];

        set({ authMap: nextAuth, accountsMap: nextAccounts });
      },

      getDeviceKeyHex: () => {
        return get().deviceKeyHex;
      },

      setDeviceKeyHex: (hex: string) => {
        const { deviceKeys } = get();
        set({
          deviceKeyHex: hex,
          // Every key that becomes default is also a known key.
          deviceKeys: deviceKeys.includes(hex) ? deviceKeys : [...deviceKeys, hex],
        });
      },

      logout: (venueId: string) => {
        const { authMap, accountsMap } = get();
        const { [venueId]: _, ...rest } = authMap;
        const nextAccounts = { ...accountsMap };
        const keys = (accountsMap[venueId] ?? []).filter((a) => a.type === "keypair");
        if (keys.length) nextAccounts[venueId] = keys;
        else delete nextAccounts[venueId];
        set({ authMap: rest, accountsMap: nextAccounts });
        // Signing out of any venue drops the analytics identity (D070 §4):
        // subsequent events must not stay attributed to the DID that left.
        resetIdentity();
      },

      purgeVenueAuth: (venueId: string) => {
        const { authMap, accountsMap } = get();
        const { [venueId]: _droppedAuth, ...restAuth } = authMap;
        const { [venueId]: _droppedAccounts, ...restAccounts } = accountsMap;
        set({ authMap: restAuth, accountsMap: restAccounts });
      },

      getAuthForVenue: (venueId: string) => {
        return get().authMap[venueId] ?? null;
      },
    }),
    {
      name: "venue-auth",
      storage: createJSONStorage(browserStorage),
      version: 1,
      // Migration causes Zustand to rewrite the old blob, removing old tokens
      // from disk as well as declining to restore them into memory.
      migrate: (persisted) => persisted as AuthStore,
      partialize: (state) => ({ ...state, ...accountsOfType(state, "keypair") }),
      merge: (persisted, current) => {
        // `persisted` is undefined on a first visit; throwing here would be
        // swallowed by persist and leave the store permanently un-hydrated.
        const old = (persisted ?? {}) as {
          authMap?: Record<string, VenueAuth>;
          accountsMap?: Record<string, VenueAuth[]>;
          deviceKeyHex?: string | null;
          deviceKeys?: string[];
          auth?: VenueAuth | Omit<BearerVenueAuth, "type">;
          activeVenueId?: string | null;
        };
        let authMap = old.authMap ?? {};
        // Backward compat: migrate old single-auth format to authMap
        if (old.auth && !old.authMap) {
          let auth = old.auth;
          // Old format without type field
          if (!("type" in auth)) {
            auth = { type: "bearer", ...auth };
          }
          const venueId = old.activeVenueId || "_migrated";
          authMap = { [venueId]: auth };
        }
        // Account history arrived after authMap — seed it from the active
        // entries so pre-existing sign-ins appear in the Accounts panel.
        let accountsMap =
          old.accountsMap ??
          Object.fromEntries(
            Object.entries(authMap).map(([venueId, auth]) => [venueId, [auth]]),
          );
        const keys = accountsOfType({ authMap, accountsMap }, "keypair");
        const transient = accountsOfType(current, "bearer");
        // Cross-tab key updates must not discard this tab's in-memory sign-in.
        authMap = { ...keys.authMap, ...transient.authMap };
        accountsMap = { ...keys.accountsMap };
        for (const [venueId, accounts] of Object.entries(transient.accountsMap)) {
          accountsMap[venueId] = [...accounts, ...(accountsMap[venueId] ?? [])];
        }
        const deviceKeyHex = old.deviceKeyHex ?? null;
        // The key list arrived after the single default key — seed it so the
        // existing key shows up on the Keys tab.
        const deviceKeys =
          old.deviceKeys ?? (deviceKeyHex ? [deviceKeyHex] : []);
        return {
          ...current,
          authMap,
          accountsMap,
          deviceKeyHex,
          deviceKeys,
        };
      },
    }
  )
);

syncStoreAcrossTabs(useAuthStore);

// Like useVenuesHydrated: persist finishes restoring saved keys a microtask
// after the first render, so an empty store before then means "not loaded
// yet", not "signed out". Anything that acts on an empty store must wait.
export function useAuthHydrated(): boolean {
  return useSyncExternalStore(
    useAuthStore.persist.onFinishHydration,
    useAuthStore.persist.hasHydrated,
    () => false,
  );
}
