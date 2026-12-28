import { DEFAULT_AGENT_ID } from "@/config/agents";

/** A display name as an agent id: lowercase, hyphen-separated, `[a-z0-9-]` only. */
export const slugifyAgentId = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

/** The workspace prompt bar owns this id, so no user-made agent may take it. */
export const isReservedAgentId = (agentId: string): boolean =>
  agentId === DEFAULT_AGENT_ID;

/** Whether the venue takes this id for a new agent (covia 0.13, covia#810).
 *  Agents that already have another id keep working, so check only new ones. */
export const isValidAgentId = (agentId: string): boolean => /^[A-Za-z0-9._-]+$/.test(agentId);

/** Why a new agent can't have this id, for the user, or null when it can. */
export function agentIdProblem(agentId: string): string | null {
  if (!agentId) return "Enter an ID for the agent.";
  if (isReservedAgentId(agentId)) return `"${DEFAULT_AGENT_ID}" is reserved. Choose another ID.`;
  if (!isValidAgentId(agentId)) {
    return "Use only the letters a-z and A-Z, digits, dots, hyphens and underscores.";
  }
  return null;
}

/** The id a fork is offered: the source's with "-fork", made valid where the
 *  source has an older id that a new agent could not be given. */
export function defaultForkId(sourceAgentId: string): string {
  const base = isValidAgentId(sourceAgentId)
    ? sourceAgentId
    : sourceAgentId.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
  return `${base}-fork`;
}
