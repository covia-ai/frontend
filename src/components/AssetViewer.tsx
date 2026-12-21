"use client";

import { DetailPage } from "@/components/DetailPage";
import { useResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { useAssetDetails } from "@/hooks/use-asset-details";
import { MetadataViewer } from "./MetadataViewer";
import { AssetHeader } from "./AssetHeader";
import { AssetLoadState } from "./AssetLoadState";
import { venueScope } from "@/lib/venue-scope";
import { readyVenue } from "@/components/VenuePage";

interface AssetViewerProps {
  assetId: string;
  venueId?: string;
}

export function AssetViewer({ assetId, venueId }: AssetViewerProps) {
  const resolution = useResolvedVenueContext(venueId);
  const venue = readyVenue(resolution);
  const { asset, loading, error, notFound } = useAssetDetails(venue, assetId);

  return (
    <DetailPage
      resource="Asset"
      resolution={resolution}
      venueId={venueId}
      name={asset?.metadata?.name}
      missingId={notFound ? assetId : undefined}
    >
      <AssetLoadState
        loading={loading}
        error={error}
        notFound={notFound}
        notFoundMessage={`The asset ID "${assetId}" does not exist on this venue.`}
      />
      {asset && (
        <div className="flex flex-col w-full items-center justify-center">
          <AssetHeader asset={asset} />
          <MetadataViewer key={venueScope(venue)} asset={asset} venue={venue} isAuthenticated={resolution.isAuthenticated} />
        </div>
      )}
    </DetailPage>
  );
}
