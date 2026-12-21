
"use client";

import { useSearchParams } from "next/navigation";
import { SectionPage } from "@/components/SectionPage";
import { WorkspaceExplorer } from "@/components/WorkspaceExplorer";

export default function WorkspacePage() {
  // ?path= deep-links here (e.g. from the Context page's tier cards) —
  // read once at mount, see use-workspace-explorer's startPath handling.
  const initialPath = useSearchParams().get("path") ?? undefined;

  return (
    <SectionPage text="Manage your" highlight="Workspace">
      <WorkspaceExplorer initialPath={initialPath}/>
    </SectionPage>
  );
}
