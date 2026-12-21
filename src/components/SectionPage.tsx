import type { ReactNode } from "react";
import { ContentLayout } from "@/components/admin-panel/content-layout";
import { PageHeading } from "@/components/PageHeading";

interface SectionPageProps {
  text: string;
  highlight: string;
  intro?: ReactNode;
  children: ReactNode;
}

export function SectionPage({ text, highlight, intro, children }: SectionPageProps) {
  return (
    <ContentLayout>
      <div className="py-4">
        <PageHeading className={intro ? "mb-2" : "mb-4"} size="sm" align="left" text={text} highlight={highlight} />
        {intro}
        {children}
      </div>
    </ContentLayout>
  );
}
