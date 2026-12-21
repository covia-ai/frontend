import { notFound } from "next/navigation";
import { SectionPage } from "@/components/SectionPage";
import { demoBySlug } from "@/lib/demos";

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const demo = demoBySlug(slug);
  if (!demo) notFound();

  return (
    <SectionPage
      text={demo.title.text}
      highlight={demo.title.highlight}
      intro={<p className="mb-6 text-sm text-muted-foreground">{demo.blurb}</p>}
    >
      <demo.Component />
    </SectionPage>
  );
}
