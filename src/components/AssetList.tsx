"use client";

import { VenuePage } from "@/components/VenuePage";
import { useRouter } from "next/navigation";
import { useSearchParams, usePathname } from 'next/navigation';
import { useMemo, useState } from "react";

import { DataAsset, type AssetListItem, type Venue } from "@covia/covia-sdk";
import { readAssetPages } from "@/lib/asset-catalog";
import { isCatalogArtifact } from "@/lib/asset-kind";
import { Spinner } from '@/components/ui/shadcn-io/spinner';
import { AssetCard } from "./AssetCard";
import { CatalogGrid, CatalogSearch } from "@/components/Catalog";
import { useAssetCatalog } from "@/hooks/use-asset-catalog";
import { CARD_GRID_CLASS } from "@/lib/grid";
import { FileKey } from "lucide-react";
import { CreateAssetComponent } from "./CreateAssetComponent";
import { FiltersSheet } from "./FiltersSheet";
import { ListToolbar } from "./ListToolbar";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { useWriteAccess } from "@/hooks/use-write-access";


interface AssetListProps {
  venueId?: string;
}

async function fetchCatalog(venue: Venue, publish: (assets: DataAsset[]) => void) {
  const artifacts = (items: AssetListItem[]) => items.filter(isCatalogArtifact)
    .map((entry) => new DataAsset(entry.id, venue, entry.metadata));
  const items = await readAssetPages(
    (options) => venue.listAssets({ ...options, kind: "data" }),
    (partial) => publish(artifacts(partial)),
  );
  return artifacts(items);
}

export function AssetList({ venueId }: AssetListProps = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const {
    assets,
    isLoading,
    loadError,
    resolvedVenue,
    venue,
    searchInput,
    setSearchInput,
    filteredAssets,
    page,
  } = useAssetCatalog({
    venueId,
    fetchAssets: fetchCatalog,
    initialSearch: searchParams.get("search") ?? "",
    selectedTags,
  });
  const write = useWriteAccess({ venueId: venue?.venueId, signedIn: resolvedVenue.isAuthenticated, anonymous: true });

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (!value) router.replace(pathname);
  };

  const keywordOptions = useMemo(() => {
    const all = assets.flatMap((a) => (Array.isArray(a.metadata?.keywords) ? a.metadata.keywords : []));
    return [...new Set(all)].sort();
  }, [assets]);
  const tagOptions = useMemo(
    () => keywordOptions.map((k) => ({ value: k, label: k, groupTag: "Keyword" })),
    [keywordOptions],
  );

  return (
    <VenuePage resolution={resolvedVenue} venueId={venueId} icon={FileKey} subject="Assets">
      <div className="flex flex-col items-center justify-center">
        <ListToolbar
          className="mt-4"
          actions={
            <>
              <CatalogSearch value={searchInput} onChange={handleSearchChange} />
              {write.canWrite && (
                <span title={write.anonymousNote} className="inline-flex">
                  <CreateAssetComponent venue={venue} />
                </span>
              )}
              <FiltersSheet
                title="Filter Assets"
                description="Narrow down assets by tag."
                groups={tagOptions.length > 0 ? [{ label: "Tags", options: tagOptions, selected: selectedTags, onChange: setSelectedTags }] : []}
              />
            </>
          }
          summary={!isLoading && `Showing ${page.visibleItems.length} of ${filteredAssets.length}`}
        />

        {loadError && <ErrorDisplay error={loadError} className="mb-4 w-full" />}

        {/* Spinner only until the first page lands. A multi-page catalogue
            then fills in as the rest arrive; the summary above stays hidden
            until the read settles, because a running total is not the total. */}
        {isLoading && assets.length === 0 ? (
          <div className="flex flex-row items-center justify-center w-full h-100">
            <Spinner variant="ellipsis" className="text-primary" size={64}/>
          </div>
        ) : (
          <CatalogGrid
            page={page}
            className={CARD_GRID_CLASS}
            moreLabel="Load more assets"
            pendingLabel={isLoading ? "Loading more assets…" : undefined}
          >
            {page.visibleItems.map((asset) =>
              <AssetCard key={asset.id} asset={asset} type="assets" compact venue={venue} scoped={!!venueId} />
            )}
          </CatalogGrid>
        )}
      </div>
    </VenuePage>
  );
}
