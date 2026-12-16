"use client";

import type { ComponentProps, ReactNode } from "react";
import { ContentLayout } from "@/components/admin-panel/content-layout";
import { TopBar } from "@/components/admin-panel/TopBar";
import { VenueResolutionState } from "@/components/VenueResolutionState";
import type { ResolvedVenueContext } from "@/hooks/use-resolved-venue";

interface VenuePageProps {
  resolution: ResolvedVenueContext;
  venueId?: string;
  subject: string;
  icon: ComponentProps<typeof VenueResolutionState>["icon"];
  assetOrJobName?: string;
  children: ReactNode;
}

// Keep route-specific navigation available even when the venue can't connect.
// The caller supplies its existing resolution so we never connect twice.
export function VenuePage({ resolution, venueId, subject, icon, assetOrJobName, children }: VenuePageProps) {
  const { venue, descriptor, status = venue ? "ready" : "absent", error } = resolution;
  const ready = status === "ready" && !!venue;
  return (
    <ContentLayout>
      <TopBar
        venueId={venueId}
        venueName={descriptor?.metadata.name ?? venue?.metadata?.name}
        assetOrJobName={ready ? assetOrJobName : undefined}
      />
      {ready ? children : (
        <VenueResolutionState status={status} error={error} icon={icon} subject={subject} venueId={venueId} />
      )}
    </ContentLayout>
  );
}
