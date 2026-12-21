import { JobPage } from "@/components/jobs/JobPage";
import { routeParam } from "@/lib/route-params";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return <JobPage jobId={routeParam(id)} />;
}
