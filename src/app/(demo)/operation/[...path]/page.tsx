import { OperationViewer } from "@/components/OperationViewer";
import { routeParam } from "@/lib/route-params";

interface Props {
  params: Promise<{ path: string[] }>;
}

export default async function Page({ params }: Props) {
  const { path } = await params;
  return <OperationViewer assetId={path.map(routeParam).join("/")} />;
}
