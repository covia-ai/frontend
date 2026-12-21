"use client";

import type { ReactNode } from "react";
import { Cpu } from "lucide-react";
import type { Venue } from "@covia/covia-sdk";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useModelOptions } from "@/hooks/use-model-options";
import { useVenueRead } from "@/hooks/use-venue-read";
import { providerSelectionForOperation } from "@/lib/agent-config";
import { agentDisplay } from "@/lib/agent-display";
import { getVenueStatus } from "@/lib/venue-registry";
import { cn } from "@/lib/utils";

const AGENT_MODEL = "__agent__";

type SessionModelPickerProps = {
  venue: Venue | null;
  /** The agent's config: its provider says which models to offer, and its
   *  model is what the chat uses when none is picked. */
  agentConfig: Record<string, unknown> | undefined;
  /** The chat's own model, or null when it uses the agent's. */
  value: string | null;
  onChange: (model: string | null) => void;
  /** Shown in place of the picker where a chat cannot have its own model. */
  fallback?: ReactNode;
  className?: string;
};

/**
 * The model for one chat (covia 0.13 session settings): the session keeps it
 * while the agent's other chats keep the agent's model. The provider stays
 * the agent's, so only that provider's models are offered. Venues without
 * session settings, and agents on the venue default or a custom provider (no
 * model list to offer), get `fallback` instead.
 */
export function SessionModelPicker({
  venue,
  agentConfig,
  value,
  onChange,
  fallback = null,
  className,
}: SessionModelPickerProps) {
  const { data: supported } = useVenueRead<boolean>({
    venue,
    initial: false,
    notify: false,
    failureTitle: "Unable to read the venue's version",
    load: async (target) => (await getVenueStatus(target))?.venueVersion !== undefined,
  });
  const { providerId } = providerSelectionForOperation(agentConfig?.llmOperation);
  const options = useModelOptions(venue, providerId);
  const display = agentDisplay(agentConfig);
  const agentModel = display.model || display.providerLabel;

  const offered = [...options.current, ...options.previous];
  if (!venue || !supported || offered.length === 0) return <>{fallback}</>;
  // A model set elsewhere (another client, or since retired) is still shown.
  const current = value && !offered.includes(value) ? [value, ...options.current] : options.current;

  return (
    <Select
      value={value ?? AGENT_MODEL}
      onValueChange={(next) => onChange(next === AGENT_MODEL ? null : next)}
    >
      <SelectTrigger
        data-testid="session-model-picker"
        aria-label="Model for this chat"
        className={cn("h-8 w-auto max-w-[16rem] gap-1.5 text-xs", className)}
      >
        <Cpu size={12} className="shrink-0 text-muted-foreground" />
        <SelectValue>{value ?? agentModel}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={AGENT_MODEL} data-testid="session-model-agent">
          Agent&apos;s model ({agentModel})
        </SelectItem>
        <SelectGroup>
          <SelectLabel>Models</SelectLabel>
          {current.map((model) => (
            <SelectItem key={model} value={model}>
              {model}
            </SelectItem>
          ))}
        </SelectGroup>
        {options.previous.length > 0 && (
          <SelectGroup>
            <SelectLabel>Previous</SelectLabel>
            {options.previous.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  );
}
