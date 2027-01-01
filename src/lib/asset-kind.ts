import type { AssetListItem } from "@covia/covia-sdk";
import { Waypoints } from "lucide-react";
import { isAgentTemplateMetadata } from "@/lib/agent-templates";
import { conceptLook } from "@/lib/concept-icons";
import type { TypeLook } from "@/lib/file-type-look";

export type AssetKind = "operation" | "agent-template" | "skill" | "artifact" | "reference";

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  operation: "Operation",
  "agent-template": "Agent Template",
  skill: "Skill",
  artifact: "Content Artifact",
  reference: "Reference",
};

// One TypeTile look per asset kind, reusing the canonical concept glyphs so an
// asset's kind wears the SAME mark on its catalogue card and in its detail
// header (W3). A reference has no concept of its own (it's a bare pointer), so
// it gets a neutral link glyph. Label always comes from ASSET_KIND_LABELS.
const REFERENCE_TILE = "bg-muted text-muted-foreground";
export function assetKindLook(kind: AssetKind): TypeLook {
  const base: TypeLook =
    kind === "operation" ? conceptLook("operation")
    : kind === "agent-template" ? conceptLook("agent")
    : kind === "skill" ? conceptLook("skill")
    : kind === "artifact" ? conceptLook("asset")
    : { Icon: Waypoints, tile: REFERENCE_TILE, label: ASSET_KIND_LABELS.reference };
  return { ...base, label: ASSET_KIND_LABELS[kind] };
}

// Root CLAUDE.md's asset taxonomy (operation / artifact / reference), plus two
// kinds this app renders distinctly: agent templates (v/agents/templates/*,
// see AgentTemplate in use-agent-templates.ts) and skills (assets with a
// `skill` facet, e.g. v/skills/*). Mirrors
// the field checks MetadataViewer already made per-kind, so the badge
// AssetHeader shows always agrees with what MetadataViewer actually renders
// for the same asset.
export function getAssetKind(metadata: any): AssetKind {
  const operation = metadata?.operation;
  const hasOperationSchema =
    operation != null &&
    typeof operation === "object" &&
    (typeof operation.adapter === "string" ||
      Boolean(operation.input?.properties && Object.keys(operation.input.properties).length > 0) ||
      Boolean(operation.output?.properties && Object.keys(operation.output.properties).length > 0) ||
      (Array.isArray(operation.steps) && operation.steps.length > 0));
  if (hasOperationSchema) return "operation";

  // Canonical templates have an `agent.config` facet; legacy workspace
  // templates expose their config fields at the top level.
  if (isAgentTemplateMetadata(metadata)) return "agent-template";

  // The `skill` facet marks a skill, distinct from an agent template's own
  // `skills` list (the templates that *use* skills). Every field in it is
  // optional: `skill: {}` is a skill that is pure instructions (covia
  // venue/docs/SKILLS.md §3.1).
  const skill = metadata?.skill;
  if (skill != null && typeof skill === "object" && !Array.isArray(skill)) return "skill";

  if (metadata?.content !== undefined) return "artifact";

  return "reference";
}

// Only named, hash-addressed data belongs in artifact search. Older venues
// ignore the server's kind filter, and templates and skills have their own views.
export function isCatalogArtifact(entry: AssetListItem): boolean {
  if (entry.metadata?.name == null) return false;
  const kind = getAssetKind(entry.metadata);
  return kind === "artifact" || kind === "reference";
}
