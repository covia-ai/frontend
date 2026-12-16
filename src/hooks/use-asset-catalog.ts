"use client";

import { useEffect, useMemo, useState } from "react";
import type { DataAsset, Venue } from "@covia/covia-sdk";
import { useResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { usePinnedAssets } from "@/hooks/use-pinned-assets";
import { errorMessage } from "@/lib/errors";
import { useLatestQuery } from "@/hooks/use-latest-query";
import { useInfiniteWindow } from "@/hooks/use-pagination";

// How many cards to reveal per infinite-scroll step. The fetched catalogue is
// held in memory, so growing the window is a pure client-side slice — no
// refetch. Mirrors OperationsList / JobList so every catalogue in the app
// scrolls the same way rather than paging.
const BATCH_SIZE = 24;
const EMPTY_ASSETS: DataAsset[] = [];
const EMPTY_TAGS: string[] = [];

interface UseAssetCatalogArgs {
  /** Venue to resolve; omit to use the globally-selected venue (My Artifacts). */
  venueId?: string;
  /** Fetch the asset list for a ready venue. MUST be a stable reference
   *  (wrap in useCallback) or the load effect will loop. A fetcher that reads
   *  the catalogue in pages may call `publish` with what it has so far, so the
   *  grid fills as pages land instead of after the last one. */
  fetchAssets: (
    venue: Venue,
    publish: (assets: DataAsset[]) => void,
  ) => Promise<DataAsset[]>;
  /** Seed the search box (e.g. from a `?search=` param). */
  initialSearch?: string;
  /** Extra tag/keyword AND-any filter (AssetList's FiltersSheet); [] = none. */
  selectedTags?: string[];
}

// The shared state machine behind both artifact lists (AssetList / MyAssetList),
// which were near-duplicates: one job-free fetch into `useLatestQuery`, client-
// side search + optional tag filter, pinned-first stable sort, and infinite
// scroll. The two list components now differ only in their fetcher, chrome, and
// toolbar; everything else lives here (W3 R-3).
export function useAssetCatalog({
  venueId,
  fetchAssets,
  initialSearch = "",
  selectedTags = EMPTY_TAGS,
}: UseAssetCatalogArgs) {
  const { data, loading, run, invalidate } = useLatestQuery<{
    venue: Venue;
    assets: DataAsset[];
    error: string | null;
  } | null>(null);

  const [searchInput, setSearchInput] = useState(initialSearch);

  const resolvedVenue = useResolvedVenueContext(venueId);
  const { descriptor: venueObj, venue } = resolvedVenue;
  const venueStatus = resolvedVenue.status ?? (venue ? "ready" : "absent");

  useEffect(() => {
    if (!venue || venueStatus !== "ready") {
      invalidate();
      return;
    }
    void run(async (publish) => {
      let assets = EMPTY_ASSETS;
      try {
        assets = await fetchAssets(venue, (partial) => {
          assets = partial;
          publish({ venue, assets, error: null });
        });
        return { venue, assets, error: null };
      } catch (cause) {
        return { venue, assets, error: errorMessage(cause) };
      }
    });
  }, [venue, venueStatus, fetchAssets, run, invalidate]);

  const current = data && data.venue === venue && venueStatus === "ready" ? data : null;
  const assets = current?.assets ?? EMPTY_ASSETS;
  const isLoading = venueStatus === "ready" && (loading || !current);
  const loadError = current?.error ?? null;

  const pinnedRecords = usePinnedAssets((s) => s.pinned);
  const pinnedIds = useMemo(() => {
    if (!venueObj?.venueId) return new Set<string>();
    const id = venueObj.venueId;
    return new Set(pinnedRecords.filter((p) => p.venueId === id).map((p) => p.assetId));
  }, [pinnedRecords, venueObj?.venueId]);

  const tagKey = JSON.stringify(selectedTags);
  const filteredAssets = useMemo(() => {
    const term = searchInput.trim().toLowerCase();
    const filtered = assets.filter((a) => {
      if (selectedTags.length > 0) {
        const keywords: string[] = Array.isArray(a.metadata?.keywords) ? a.metadata.keywords : [];
        if (!selectedTags.some((tag) => keywords.includes(tag))) return false;
      }
      if (!term) return true;
      return (
        (a.metadata?.name ?? "").toLowerCase().includes(term) ||
        (a.id ?? "").toLowerCase().includes(term)
      );
    });
    if (pinnedIds.size === 0) return filtered;
    // Stable sort: pinned assets surface first, unpinned keep their relative order.
    return [...filtered].sort((a, b) => Number(pinnedIds.has(b.id)) - Number(pinnedIds.has(a.id)));
  }, [assets, searchInput, selectedTags, pinnedIds]);

  // Infinite scroll over the filtered cards: growing the window is a
  // client-side slice, and search/filter always apply to the full list.
  const { visibleItems, hasMore, loadMore, sentinelRef } = useInfiniteWindow(
    filteredAssets,
    `${searchInput} ${tagKey}`,
    BATCH_SIZE,
  );

  return {
    assets,
    isLoading,
    loadError,
    resolvedVenue,
    venue,
    venueObj,
    venueStatus,
    searchInput,
    setSearchInput,
    filteredAssets,
    visibleItems,
    hasMore,
    loadMore,
    sentinelRef,
  };
}
