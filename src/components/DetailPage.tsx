"use client";

import { useEffect, useEffectEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Activity, FileKey, Workflow } from "lucide-react";
import { VenuePage } from "@/components/VenuePage";
import type { ResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { notifyWarning } from "@/lib/notify";

const sections = {
  Asset: { icon: FileKey, title: "Public Artifacts", href: "/publicartifacts" },
  Operation: { icon: Workflow, title: "Operations", href: "/operations" },
  Job: { icon: Activity, title: "Jobs", href: "/jobs" },
};

interface DetailPageProps {
  resolution: ResolvedVenueContext;
  venueId?: string;
  resource: keyof typeof sections;
  name?: string;
  missingId?: string;
  children: ReactNode;
}

// A public URL follows the selected venue. Only a confirmed miss sends it
// back to its list. A venue-scoped URL keeps the missing record in place.
export function DetailPage({ resolution, venueId, resource, name, missingId, children }: DetailPageProps) {
  const router = useRouter();
  const section = sections[resource];
  const selectedId = resolution.descriptor?.venueId;
  const redirect = useEffectEvent((id: string) => {
    const venueName = resolution.venue?.metadata?.name ?? "the selected venue";
    notifyWarning(`${resource} not found on this venue`, {
      description: `"${id}" isn't on ${venueName}. Showing ${section.title} instead.`,
    });
    router.replace(section.href);
  });
  useEffect(() => {
    if (!venueId && missingId !== undefined) redirect(missingId);
  }, [venueId, missingId, selectedId]);

  return (
    <VenuePage
      resolution={resolution}
      venueId={venueId ?? selectedId}
      icon={section.icon}
      subject={`${resource}s`}
      assetOrJobName={name}
    >
      {children}
    </VenuePage>
  );
}
