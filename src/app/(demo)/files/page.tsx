"use client";

import { useSearchParams } from "next/navigation";
import { SectionPage } from "@/components/SectionPage";
import { FilesExplorer } from "@/components/FilesExplorer";

export default function FilesPage() {
  // ?drive=&path= deep-link here — read once at mount, see
  // use-files-explorer's initialDrive/initialPath handling.
  const params = useSearchParams();
  const initialDrive = params.get("drive") ?? undefined;
  const initialPath = params.get("path") ?? undefined;

  return (
    <SectionPage text="Browse your" highlight="Files">
      <FilesExplorer initialDrive={initialDrive} initialPath={initialPath} />
    </SectionPage>
  );
}
