export interface AgentDetail {
   agentId: string;
   status: string;
   tasks?: number;
   timelineLength?: number;
   config?: Record<string, any>;
   // The principal whose authority the agent acts with (covia 0.11).
   controller?: string;
   error?: string;
   state?: Record<string, any>;
   timeline?: any[];
   [key: string]: any;
}

export interface AgentListItem {
   agentId: string;
   // Absent when the entry came from the lean GET /api/v1/agents shape
   // (bare ids) rather than the enriched agent:list op.
   status?: string;
   tasks?: number;
}

export interface SessionMessage {
   role: string;
   content?: any;
   ts?: number;
   source?: string;
   /** The job that delivered this turn (chat/request intake), when the venue
    *  recorded it — links the conversation back to the calling job. */
   jobId?: string;
   /** True on a reply that broke off part-way: its turn was stopped, or its
    *  model call failed (covia 0.13). */
   interrupted?: boolean;
}

export interface Session {
   sessionId: string;
   created?: number;
   parties?: string[];
   turns?: number;
   pending?: any[];
   wakeTime?: number;
   conversation: SessionMessage[];
   /** Free-form human-facing title, venue-persisted (AGENT_SESSIONS.md §4.3). */
   title?: string;
   /** This session's own model, when it overrides the agent's (covia 0.13). */
   model?: string;
}
