"use client";

import { readAssetPages } from "@/lib/asset-catalog";
import { DataAsset, type Venue } from "@covia/covia-sdk";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { AssetCard } from "./AssetCard";
import { CatalogGrid, CatalogSearch } from "@/components/Catalog";
import { useAssetCatalog } from "@/hooks/use-asset-catalog";
import { CARD_GRID_CLASS } from "@/lib/grid";
import { FileStack } from "lucide-react";
import { ListToolbar } from "./ListToolbar";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { VenueResolutionState } from "@/components/VenueResolutionState";

async function fetchMine(venue: Venue) {
  const items = await readAssetPages((options) => venue.assets.listMine(options));
  return items.map((item) => new DataAsset(
    // A bare hash resolves under the venue DID, not the owner's DID.
    item.ref ?? item.id,
    venue,
    item.metadata ?? { name: item.name, description: item.description, type: item.type },
  ));
}

export function MyAssetList() {
  const {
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
    page,
  } = useAssetCatalog({ fetchAssets: fetchMine });

  if (venueStatus !== "ready") {
    return <VenueResolutionState status={venueStatus} error={resolvedVenue.error} icon={FileStack} subject="Your artifacts" venueId={venueObj?.venueId} />;
  }

  return (
    <div className="flex flex-col items-center justify-center">
      <ListToolbar
        actions={
          <CatalogSearch value={searchInput} onChange={setSearchInput} />
        }
        summary={!isLoading && `Showing ${page.visibleItems.length} of ${filteredAssets.length}`}
      />

      {loadError && <ErrorDisplay error={loadError} className="mb-4 w-full" />}

      {isLoading ? (
        <div className="flex flex-row items-center justify-center w-full h-100">
          <Spinner variant="ellipsis" className="text-primary" size={64} />
        </div>
      ) : page.visibleItems.length === 0 ? (
        // A failed read has shown its error above: it says nothing about
        // whether the user has any assets.
        loadError && assets.length === 0 ? null : (
          <p className="text-sm text-muted-foreground py-8 text-center">
            {assets.length === 0 ? "You haven't created or pinned any assets yet." : "No artifacts match this search."}
          </p>
        )
      ) : (
        <CatalogGrid page={page} className={CARD_GRID_CLASS} moreLabel="Load more assets">
          {page.visibleItems.map((asset) => (
            <AssetCard key={asset.id} asset={asset} type="assets" compact={true} venue={venue} />
          ))}
        </CatalogGrid>
      )}
    </div>
  );
}
