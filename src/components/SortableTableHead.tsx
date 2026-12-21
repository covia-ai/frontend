"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { TableHead } from "@/components/ui/table";

interface SortableTableHeadProps {
  children: string;
  direction?: "asc" | "desc";
  onSort: () => void;
  className?: string;
}

export function SortableTableHead({ children, direction, onSort, className }: SortableTableHeadProps) {
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead
      scope="col"
      className={cn("text-inherit", className)}
      aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
    >
      <button
        type="button"
        onClick={onSort}
        className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
      >
        {children}
        <Icon size={14} aria-hidden="true" />
      </button>
    </TableHead>
  );
}
