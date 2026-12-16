"use client";

import { useEffect, useEffectEvent } from "react";
import { useResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { useAssetDetails } from "@/hooks/use-asset-details";
import { MetadataViewer } from "./MetadataViewer";
import { AssetHeader } from "./AssetHeader";
import { AssetLoadState } from "./AssetLoadState";
import { FileKey } from "lucide-react";
import { venueScope } from "@/lib/venue-scope";
import { VenuePage } from "@/components/VenuePage";

interface AssetViewerProps {
  assetId: string;
  venueId: string;
  // Fires once when the asset turns out not to exist on the resolved venue —
  // e.g. PublicArtifactViewer redirects back to /publicartifacts, since a
  // venue-less asset page follows whichever venue is globally selected and
  // has no "correct" venue to fall back to.
  onNotFound?: () => void;
}

export function AssetViewer(props: AssetViewerProps) {
  const resolution = useResolvedVenueContext(props.venueId);
  const { isAuthenticated } = resolution;
  const venue = resolution.status && resolution.status !== "ready" ? undefined : resolution.venue;
  const { asset, loading, error, notFound } = useAssetDetails(venue, props.assetId);

  const reportNotFound = useEffectEvent(() => props.onNotFound?.());
  useEffect(() => {
    if (notFound) reportNotFound();
  }, [notFound]);

  return (
    <VenuePage
      resolution={resolution}
      venueId={props.venueId}
      subject="Assets"
      icon={FileKey}
      assetOrJobName={asset?.metadata?.name}
    >
      <AssetLoadState
        loading={loading}
        error={error}
        notFound={notFound}
        notFoundMessage={`The asset ID "${props.assetId}" does not exist on this venue.`}
      />
      {asset && (
        <div className="flex flex-col w-full items-center justify-center">
          <AssetHeader asset={asset} />
          <MetadataViewer key={venueScope(venue)} asset={asset} venue={venue} isAuthenticated={isAuthenticated} />
        </div>
      )}
    </VenuePage>
  );
}
