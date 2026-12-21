"use client";

import { useEffect } from "react";
import type { VenueAuth } from "@/hooks/use-auth";
import type { Venue } from "@covia/covia-sdk";
import { useVenueRead } from "@/hooks/use-venue-read";

const NO_NAMES: string[] = [];

// Share only overlapping GETs. A later visit always reads fresh names.
// An invalidation detaches any old request before subscribers reload.
const pending = new WeakMap<Venue, Promise<string[]>>();
const listeners = new WeakMap<Venue, Set<() => void>>();

async function listNames(venue: Venue) {
  const current = pending.get(venue);
  if (current) return current;
  const request = venue.secrets.list().then((names) => Array.isArray(names) ? names : []);
  pending.set(venue, request);
  try {
    return await request;
  } finally {
    if (pending.get(venue) === request) pending.delete(venue);
  }
}

export function invalidateSecretNames(venue: Venue) {
  pending.delete(venue);
  listeners.get(venue)?.forEach((reload) => reload());
}

interface SecretNameOptions {
  enabled?: boolean;
  auth?: VenueAuth | null;
  /** Only the managing page should toast. Badges and pickers fail quietly. */
  failureTitle?: string;
}

export function useSecretNames(
  venue: Venue | null | undefined,
  { enabled = true, auth, failureTitle }: SecretNameOptions = {},
) {
  const { data: names, loading, error, reload } = useVenueRead<string[]>({
    venue,
    auth,
    enabled,
    initial: NO_NAMES,
    notify: !!failureTitle,
    failureTitle: failureTitle ?? "Unable to list secrets",
    load: listNames,
  });

  useEffect(() => {
    if (!venue || !enabled) return;
    const subscribers = listeners.get(venue) ?? new Set();
    listeners.set(venue, subscribers);
    subscribers.add(reload);
    return () => { subscribers.delete(reload); };
  }, [venue, enabled, reload]);

  return { names, loading, error, reload };
}
