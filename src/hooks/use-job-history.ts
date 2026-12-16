"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import type { JobMetadata, Venue } from "@covia/covia-sdk";
import type { VenueAuth } from "@/hooks/use-auth";
import { revalidateVenueOnFailure } from "@/hooks/use-authenticated-venue";
import { useLatestQuery } from "@/hooks/use-latest-query";
import { jobRecordsFromSlice, sliceJobWindow } from "@/lib/job-history";

export const FILTER_WINDOW = 100;
const STATS_WINDOW = 50;
const EMPTY = { records: [] as JobMetadata[], totalCount: 0 };

// Owned by the list keyed to the authenticated client. Each window keeps its
// previous rows during refresh, but no window survives a change of account.
export function useJobHistory(
  venue: Venue,
  auth: VenueAuth | null,
  visibleCount: number,
  filtered: boolean,
  refreshTick: number,
) {
  const feed = useLatestQuery(EMPTY);
  const recent = useLatestQuery(EMPTY);
  const stats = useLatestQuery(EMPTY);
  const count = useRef<number | null>(null);

  // The lattice index is oldest first. Anchor at the end and let the slice
  // correct the count when jobs arrived after our last read.
  const read = useEffectEvent(async (size: number) => {
    try {
      const guess = count.current ?? (await venue.workspace.list("j", 1)).count ?? 0;
      const windowFor = (end: number) => ({ start: Math.max(0, end - size), end });
      const slice = await sliceJobWindow(venue, windowFor, guess);
      count.current = slice.count;
      return { totalCount: slice.count, records: jobRecordsFromSlice(slice.values) };
    } catch (error) {
      revalidateVenueOnFailure(venue, auth, error);
      throw error;
    }
  });

  // Filtering and growing a filtered list are local to the recent window.
  const current = filtered ? recent : feed;
  const size = filtered ? FILTER_WINDOW : visibleCount;
  const { run } = current;
  useEffect(() => {
    const pending = read(size);
    void run(() => pending);
  }, [venue, run, size, refreshTick]);

  // Wait for the count so the stats read can reuse the initial probe.
  const totalCount = current.data.totalCount;
  const { run: runStats } = stats;
  useEffect(() => {
    if (!totalCount) return;
    const pending = read(STATS_WINDOW);
    void runStats(() => pending);
  }, [venue, totalCount, runStats, refreshTick]);

  return { current, stats };
}
