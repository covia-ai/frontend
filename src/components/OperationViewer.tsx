"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AssetHeader } from "@/components/AssetHeader";
import { AssetLoadState } from "@/components/AssetLoadState";
import type { Asset, Venue } from "@covia/covia-sdk";
import { DetailPage } from "@/components/DetailPage";
import { venueScope } from "@/lib/venue-scope";
import { readyVenue } from "@/components/VenuePage";
import { MetadataViewer } from "@/components/MetadataViewer";
import { OperationCodeSnippets } from "@/components/OperationCodeSnippets";
import { OperationInputForm } from "@/components/OperationInputForm";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperationAsset } from "@/hooks/use-operation-asset";
import { useOperationInput } from "@/hooks/use-operation-input";
import { useResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { useMcpExposure } from "@/hooks/use-mcp-exposure";
import {
  validateOperationInput,
  type OperationInputSchema,
} from "@/lib/operation-input";
import { gtmEvent } from "@/lib/utils";
import { useJobExecution } from "@/hooks/use-job-execution";
import { OperationRunResult } from "@/components/execution/OperationRunResult";
import { TypeTile } from "@/components/TypeTile";
import { adapterLook, adapterOfMetadata, OperationSignature } from "@/components/operation-display";
import { McpGlyph } from "@/components/adapter-glyphs";
import { jobPath } from "@/lib/routes";

const DiagramViewer = dynamic(
  () =>
    import("@/components/DiagramViewer").then(
      (module) => module.DiagramViewer,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-100 animate-pulse rounded-xl bg-muted" />
    ),
  },
);

// Run-in-place: the last job this page kicked off (streamed inline below the
// form, with a link out to the full job), the validation message and the
// confirmation step.
type RunState = {
  jobId: string | null;
  invocationError: string;
  confirmationRequired: boolean;
};
const IDLE_RUN: RunState = { jobId: null, invocationError: "", confirmationRequired: false };

type OperationViewerProps = {
  assetId: string;
  venueId?: string;
};

export function OperationViewer({ assetId, venueId }: OperationViewerProps) {
  const resolution = useResolvedVenueContext(venueId);
  const venue = readyVenue(resolution);
  const { asset, errorMessage, notFound, loading } = useOperationAsset(venue, assetId);

  return (
    <DetailPage
      resource="Operation"
      resolution={resolution}
      venueId={venueId}
      name={asset?.metadata?.name}
      missingId={notFound ? assetId : undefined}
    >
      <div className="flex flex-col w-full items-center justify-center">
        <AssetLoadState
          loading={loading}
          error={errorMessage}
          notFound={notFound}
          notFoundMessage={`The asset ID "${assetId}" does not exist on this venue.`}
        />
        {asset && <AssetHeader asset={asset} />}
        {asset && venue && (
          asset.metadata?.operation ? (
            <OperationDetails
              key={`${venueScope(venue)}/${assetId}`}
              venue={venue}
              asset={asset}
              assetId={assetId}
              isAuthenticated={resolution.isAuthenticated}
            />
          ) : (
            <>
              <MetadataViewer key={venueScope(venue)} asset={asset} venue={venue} isAuthenticated={resolution.isAuthenticated} />
              <div className="text-center p-4">
                <p className="text-destructive">
                  This asset is not an operation and cannot be executed.
                </p>
              </div>
            </>
          )
        )}
      </div>
    </DetailPage>
  );
}

// Mount one form per client and address. Late runs can only update the
// instance that started them, even when navigation reuses the route.
function OperationDetails({ asset, assetId, venue, isAuthenticated }: {
  asset: Asset;
  assetId: string;
  venue: Venue;
  isAuthenticated: boolean;
}) {
  const operation = asset.metadata.operation;
  const schema = useMemo(() => (operation?.input ?? {}) as OperationInputSchema, [operation]);
  const inputController = useOperationInput(venue.venueId, assetId, schema);
  const { execute: executeJob, running: loading } = useJobExecution(venue);

  const [run, setRun] = useState<RunState>(IDLE_RUN);
  const updateRun = (patch: Partial<RunState>) =>
    setRun((previous) => ({ ...previous, ...patch }));

  const adapter = adapterOfMetadata(operation);
  const { Icon: AdapterIcon, tile: adapterTile } = adapterLook(adapter);
  // The MCP tool serving this operation, when the venue names one (#361).
  const mcpTools = useMcpExposure(venue);
  const mcpTool = mcpTools.get(asset.id);

  const runOperation = async () => {
    updateRun({ confirmationRequired: false, jobId: null });
    await executeJob({
      action: () => asset.invoke(inputController.input),
      failureTitle: "Unable to run operation",
      onError: (message) => updateRun({ invocationError: message }),
      navigate: false,
      onSuccess: (id) => updateRun({ jobId: id }),
    });
  };

  const requestRun = () => {
    if (!run.confirmationRequired) {
      const validationError = validateOperationInput(
        inputController.input,
        schema,
      );
      if (validationError) {
        updateRun({ invocationError: validationError, confirmationRequired: true });
        return;
      }
    }

    // The asset id, not metadata.name: an operation's name is free text its
    // author chose, and must not travel to an analytics vendor.
    gtmEvent.buttonClick("Invoke Operation", asset.id || "unknown");
    void runOperation();
  };

  return (
    <>
      {/* Signature hero — the operation's shape (in → out) at a glance. */}
      <div className="mb-3 flex w-full flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <TypeTile Icon={AdapterIcon} tile={adapterTile} className="size-10" iconSize={20} />
          {adapter && (
            <span className="font-mono text-xs text-muted-foreground">{adapter} adapter</span>
          )}
          {mcpTool && (
            <Link
              href={`/venues/${encodeURIComponent(venue.venueId)}/mcp`}
              data-testid="operation-mcp"
              data-tool={mcpTool}
              title="Also served over this venue's MCP endpoint"
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-accent hover:text-foreground"
            >
              <McpGlyph size={12} /> MCP tool <span className="font-mono">{mcpTool}</span>
            </Link>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <OperationSignature operation={operation} max={8} />
        </div>
      </div>

      <Tabs defaultValue="run" className="w-full">
        <TabsList>
          <TabsTrigger value="run">Run</TabsTrigger>
          <TabsTrigger value="code" data-testid="operation-code-tab">Code</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
        <TabsContent value="run">
          {inputController.ready ? (
            <OperationInputForm
              schema={schema}
              outputSchema={operation?.output}
              controller={inputController}
              errorMessage={run.invocationError}
              loading={loading}
              confirmationRequired={run.confirmationRequired}
              isAuthenticated={isAuthenticated}
              onRun={requestRun}
              scheduleTarget={{ venue, operation: asset.id, input: inputController.input }}
            />
          ) : (
            <div className="my-2 h-32 w-full animate-pulse rounded-xl bg-muted" />
          )}
          {operation?.steps && (
            <DiagramViewer metadata={asset.metadata} />
          )}
          {run.jobId && (
            <div
              className="mt-4 rounded-xl border bg-card p-4"
              data-testid="operation-inline-result"
            >
              <OperationRunResult
                jobId={run.jobId}
                venue={venue}
                jobHref={jobPath(venue.venueId, run.jobId)}
              />
            </div>
          )}
        </TabsContent>
        <TabsContent value="code">
          <OperationCodeSnippets
            baseUrl={venue.baseUrl}
            assetId={asset.id}
            schema={schema}
            liveInput={inputController.input}
          />
        </TabsContent>
        <TabsContent value="details">
          <MetadataViewer asset={asset} venue={venue} isAuthenticated={isAuthenticated} bare />
        </TabsContent>
      </Tabs>
    </>
  );
}
