"use client";

import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useInfiniteWindow } from "@/hooks/use-pagination";

export function CatalogSearch({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative w-full sm:w-64">
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label="Search catalog"
        placeholder="Type keyword to search…"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pl-8"
      />
    </div>
  );
}

interface CatalogGridProps {
  page: ReturnType<typeof useInfiniteWindow>;
  className: string;
  moreLabel: string;
  pendingLabel?: string;
  children: ReactNode;
}

// A page may still be receiving results after the visible window catches up.
export function CatalogGrid({ page, className, moreLabel, pendingLabel, children }: CatalogGridProps) {
  const { visibleItems, hasMore, loadMore, sentinelRef } = page;
  const status = pendingLabel ?? (visibleItems.length ? "End of results" : null);
  return (
    <>
      <div className={className}>{children}</div>
      <div className="flex w-full items-center justify-center py-6">
        {hasMore ? (
          <Button variant="ghost" size="sm" className="gap-2 text-muted-foreground" onClick={loadMore}>
            {moreLabel}
          </Button>
        ) : status && (
          <span className="text-xs text-muted-foreground">{status}</span>
        )}
        <div ref={sentinelRef} className="h-px w-px" aria-hidden />
      </div>
    </>
  );
}
