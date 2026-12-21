"use client";

import { SectionPage } from "@/components/SectionPage";
import { ConnectionsList } from "@/components/ConnectionsList";

export default function ConnectionsPage() {
  return (
    <SectionPage
      text="Your"
      highlight="connections"
      intro={
        <p className="mb-6 max-w-2xl text-sm text-muted-foreground">
          Link the services your agents can use. You supply the token; it is stored
          encrypted on your venue and referenced only by name — no OAuth broker, no
          data routed through Covia.
        </p>
      }
    >
      <ConnectionsList />
    </SectionPage>
  );
}
