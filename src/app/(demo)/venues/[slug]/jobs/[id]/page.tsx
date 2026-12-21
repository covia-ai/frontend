import { JobPage } from "@/components/jobs/JobPage";
import { routeParam } from "@/lib/route-params";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; slug: string }>;
}) {
  const { id, slug } = await params;

  return <JobPage jobId={routeParam(id)} venueId={routeParam(slug)} />;
}
