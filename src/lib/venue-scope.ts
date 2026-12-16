import type { Venue } from "@covia/covia-sdk";

// The registry returns a stable client per venue, endpoint and credential.
// Use this opaque, tab-local identity where a React key or queue needs a
// primitive. Never persist it or put credentials into keys.
const scopes = new WeakMap<Venue, number>();
let nextScope = 1;

export function venueScope(venue: Venue | null | undefined): number {
  if (!venue) return 0;
  let scope = scopes.get(venue);
  if (scope === undefined) {
    scope = nextScope++;
    scopes.set(venue, scope);
  }
  return scope;
}
