"use client";

import { useState } from "react";
import { GitFork, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { ThemedJsonEditor } from "@/components/ThemedJsonEditor";
import { agentIdProblem, defaultForkId } from "@/lib/agent-id";
import { SUGGESTION_PLACEHOLDER_CLASS } from "@/lib/utils";
import { TONE_STYLES } from "@/lib/status";

export type ForkAgentOptions = {
  agentId: string;
  includeTimeline: boolean;
  config?: Record<string, unknown>;
};

type ForkAgentDialogProps = {
  sourceAgentId: string;
  disabled?: boolean;
  forking: boolean;
  onFork: (
    options: ForkAgentOptions,
  ) => Promise<{ status: "created" | "failed"; agentId?: string }>;
};

// The buildable half of #171 (design question #171): clone-to-venue stays
// gated on the cross-venue auth decision and is out of scope here. This
// dialog only forks within the currently connected venue.
export function ForkAgentDialog({
  sourceAgentId,
  disabled,
  forking,
  onFork,
}: ForkAgentDialogProps) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-testid="fork-agent-trigger"
        >
          <GitFork size={14} className="mr-1" /> Fork
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Fork &quot;{sourceAgentId}&quot;</DialogTitle>
          <DialogDescription>
            Creates a new agent from this one&apos;s config and state.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every open starts from the source's
            defaults without an effect re-seeding the fields. */}
        <ForkAgentForm
          sourceAgentId={sourceAgentId}
          forking={forking}
          onFork={onFork}
          onForked={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

type ForkAgentFormProps = Omit<ForkAgentDialogProps, "disabled"> & {
  /** Called once the fork has been created, so the dialog can close. */
  onForked: () => void;
};

function ForkAgentForm({ sourceAgentId, forking, onFork, onForked }: ForkAgentFormProps) {
  const [agentId, setAgentId] = useState(() => defaultForkId(sourceAgentId));
  const [includeTimeline, setIncludeTimeline] = useState(false);
  const [configOverride, setConfigOverride] = useState<Record<string, unknown>>({});
  const [showConfigOverride, setShowConfigOverride] = useState(false);

  const trimmedAgentId = agentId.trim();
  const idProblem = agentIdProblem(trimmedAgentId);

  const handleFork = async () => {
    if (idProblem || forking) return;
    const result = await onFork({
      agentId: trimmedAgentId,
      includeTimeline,
      config: configOverride,
    });
    if (result.status === "created") onForked();
  };

  return (
    <>
      <div className="space-y-4 py-2">
        <div className="space-y-2">
          <Label htmlFor="fork-agent-id">New agent ID</Label>
          <Input
            id="fork-agent-id"
            data-testid="fork-agent-id"
            className={SUGGESTION_PLACEHOLDER_CLASS}
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            aria-invalid={idProblem !== null}
            aria-describedby={idProblem ? "fork-agent-id-problem" : undefined}
          />
          {idProblem && (
            <p
              id="fork-agent-id-problem"
              data-testid="agent-id-problem"
              className={`text-sm ${TONE_STYLES.attention.text}`}
            >
              {idProblem}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Checkbox
            id="fork-include-timeline"
            data-testid="fork-include-timeline"
            checked={includeTimeline}
            onCheckedChange={(checked) => setIncludeTimeline(checked === true)}
          />
          <Label htmlFor="fork-include-timeline" className="font-normal">
            Include timeline history
          </Label>
        </div>

        <div className="space-y-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto p-0 text-sm font-normal text-muted-foreground hover:bg-transparent"
            onClick={() => setShowConfigOverride((v) => !v)}
            data-testid="fork-config-override-toggle"
          >
            {showConfigOverride ? "Hide config overrides" : "Override config (optional)"}
          </Button>
          {showConfigOverride && (
            <div className="rounded-md border p-2" data-testid="fork-config-override-editor">
              <ThemedJsonEditor
                data={configOverride}
                rootName="config"
                editable
                onChange={(data) =>
                  setConfigOverride(
                    typeof data === "object" && data !== null
                      ? (data as Record<string, unknown>)
                      : {},
                  )
                }
              />
            </div>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button
          data-testid="fork-agent-submit"
          onClick={handleFork}
          disabled={forking || idProblem !== null}
        >
          {forking && <Loader2 size={14} className="mr-1 animate-spin" />}
          {forking ? "Forking…" : "Fork agent"}
        </Button>
      </DialogFooter>
    </>
  );
}
