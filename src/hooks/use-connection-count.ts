"use client";

import { useAuthenticatedVenue } from "@/hooks/use-authenticated-venue";
import { useIsAuthenticated } from "@/hooks/use-auth";
import { useSecretNames } from "@/hooks/use-secret-names";
import { useMemo } from "react";
import { CONNECTIONS } from "@/config/connections";

// The sidebar stays mounted across routes. Secret mutations refresh its count.
export function useConnectionCount(): number {
  const venue = useAuthenticatedVenue();
  const isAuthenticated = useIsAuthenticated();
  const { names } = useSecretNames(venue, { enabled: isAuthenticated });
  return useMemo(() => {
    const present = new Set(names);
    return CONNECTIONS.filter((service) => present.has(service.secretName)).length;
  }, [names]);
}
