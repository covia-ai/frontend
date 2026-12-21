import type { Venue } from "@covia/covia-sdk";

type PageOptions = { expand: "metadata"; offset: number; limit: number };

// Venues cap even an unbounded read at 1000. Advance by the actual number
// returned, before any local filtering, and guard against an incorrect total.
export async function readAssetPages<T>(
  read: (options: PageOptions) => Promise<{ items: T[]; total: number }>,
  publish?: (items: T[]) => void,
): Promise<T[]> {
  const entries: T[] = [];
  let total = Infinity;
  while (entries.length < total) {
    const page = await read({ expand: "metadata", offset: entries.length, limit: 1000 });
    if (!page.items.length) break;
    entries.push(...page.items);
    total = page.total;
    if (entries.length < total) publish?.([...entries]);
  }
  return entries;
}

export function listCatalogAssets(venue: Venue, kind?: "operation" | "data") {
  return readAssetPages((options) => venue.listAssets(kind ? { ...options, kind } : options));
}
