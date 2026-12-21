"use client";

import { useEffect } from "react";
import { assetHash, didUrl, Namespace, type Asset, type Venue } from "@covia/covia-sdk";
import { useLatestQuery } from "@/hooks/use-latest-query";
import { errorMessage, isNotFoundError } from "@/lib/errors";

// GET /api/v1/assets/<id> only resolves the fully DID-qualified form — a
// bare hash or a bare "a/<hash>" both 404 on live venues, even though a
// content hash is otherwise a complete, venue-independent identity
// (frontend#341). Routes hand this hook the bare hash (see AssetHeader's
// generated links), so qualify it with this venue's own DID before asking.
// Anything already DID-qualified, or not a hash at all (a mutable w/…, o/…
// lattice path), passes through unchanged.
function qualifyAssetId(venue: Venue, assetId: string): string {
  if (assetId.startsWith("did:")) return assetId;
  const hash = assetHash(assetId);
  return hash ? didUrl(venue.venueId, Namespace.ASSET, hash) : assetId;
}

export function useAssetDetails(
  venue: Venue | null | undefined,
  assetId: string,
) {
  const { data, run, invalidate } = useLatestQuery<{
    venue: Venue;
    assetId: string;
    asset: Asset | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!venue || !assetId) {
      invalidate();
      return;
    }
    void run(async () => {
      try {
        const asset = await venue.getAsset(qualifyAssetId(venue, assetId));
        return { venue, assetId, asset, error: null };
      } catch (cause) {
        return { venue, assetId, asset: null, error: errorMessage(cause) };
      }
    });
  }, [assetId, invalidate, run, venue]);

  const current = data && data.venue === venue && data.assetId === assetId ? data : null;
  const error = current?.error ?? null;
  const notFound = isNotFoundError(error);
  return {
    asset: current?.asset ?? null,
    loading: !!venue && !!assetId && !current,
    error: notFound ? null : error,
    notFound,
  };
}
