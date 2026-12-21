import { AssetViewer } from "@/components/AssetViewer";
import { routeParam } from "@/lib/route-params";

interface Props {
  params: Promise<{ assetHex: string }>;
}

export default async function Page({ params }: Props) {
  const { assetHex } = await params;
  return <AssetViewer assetId={routeParam(assetHex)} />;
}
