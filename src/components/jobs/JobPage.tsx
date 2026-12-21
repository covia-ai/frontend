"use client";

import { DetailPage } from "@/components/DetailPage";
import { ExecutionViewer } from "@/components/ExecutionViewer";
import { readyVenue } from "@/components/VenuePage";
import { useExecutionLifecycle } from "@/hooks/use-execution-lifecycle";
import { useResolvedVenueContext } from "@/hooks/use-resolved-venue";

export function JobPage({ jobId, venueId }: { jobId: string; venueId?: string }) {
  const resolution = useResolvedVenueContext(venueId);
  const execution = useExecutionLifecycle({ venue: readyVenue(resolution), jobId });

  return (
    <DetailPage
      resource="Job"
      resolution={resolution}
      venueId={venueId}
      name={execution.job?.name}
      missingId={execution.notFound ? jobId : undefined}
    >
      <ExecutionViewer jobId={jobId} execution={execution} />
    </DetailPage>
  );
}
