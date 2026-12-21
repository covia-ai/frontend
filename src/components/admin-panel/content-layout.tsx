import type { ComponentProps, ReactNode } from "react";
import { TopBar } from "@/components/admin-panel/TopBar";
import { cn } from "@/lib/utils";

type ContentLayoutProps = ComponentProps<typeof TopBar> & {
  children: ReactNode;
  className?: string;
};

export function ContentLayout({ children, className, ...navigation }: ContentLayoutProps) {
  return (
    // Intentionally not using Tailwind's `container` utility here — it caps
    // max-width per breakpoint (1536px at 2xl), which would undo the grid
    // layouts' xl:/2xl: column scaling on large and ultrawide screens.
    <div className={cn("bg-background text-foreground pb-8 px-4 sm:px-8", className)}>
      <TopBar {...navigation} />
      {children}
    </div>
  );
}
