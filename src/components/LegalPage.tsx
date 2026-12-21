import type { ReactNode } from "react";
import { SectionPage } from "@/components/SectionPage";
import { MarkdownBody } from "@/components/MarkdownBody";

interface LegalPageProps {
  /** PageHeading pieces: plain lead text and the highlighted tail. */
  text: string;
  highlight: string;
  /** The document body — a markdown string constant. */
  markdown: string;
  /** Extra content below the document, e.g. the cookie-preferences block. */
  children?: ReactNode;
}

// A server component: the document renders to HTML on the server, so these
// pages ship none of the Markdown pipeline (#473). Keep it free of client-only
// code; interactive extras go in `children` as their own client components.
export function LegalPage({ text, highlight, markdown, children }: LegalPageProps) {
  return (
    <SectionPage text={text} highlight={highlight}>
      <div className="max-w-3xl">
        <MarkdownBody className="text-sm leading-relaxed">{markdown}</MarkdownBody>
        {children}
      </div>
    </SectionPage>
  );
}
