"use client";

import { SectionPage } from "@/components/SectionPage";
import { MyAssetList } from "@/components/MyAssetList";
import { useIsAuthenticated } from "@/hooks/use-auth";

export default function MyArtifactsPage() {
  const isAuthenticated = useIsAuthenticated();

  return (
    <SectionPage text="Your own" highlight="Artifacts">
      {isAuthenticated ? (
        <MyAssetList />
      ) : (
        <p className="text-sm text-muted-foreground py-8 text-center">
          Sign in to view assets you&apos;ve created or pinned.
        </p>
      )}
    </SectionPage>
  );
}
