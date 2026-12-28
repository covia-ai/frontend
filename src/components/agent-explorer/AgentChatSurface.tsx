"use client";

import { useRef, useState } from "react";
import { Check, MessageSquare, Pencil, Plus, Send, Square, X } from "lucide-react";
import { AgentStatus } from "@covia/covia-sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AgentConversation } from "@/components/AgentConversation";
import { SessionModelPicker } from "@/components/agent-explorer/SessionModelPicker";
import { useAuthenticatedVenue } from "@/hooks/use-authenticated-venue";
import { useTranscriptScroll } from "@/hooks/use-transcript-scroll";
import type { AgentExplorerController } from "@/hooks/use-agent-explorer";
import type { Session } from "@/config/types";
import { defaultSessionTitle, formatSessionLabel } from "@/lib/agent-sessions";
import { agentSendingPlaceholder, stopControlHint } from "@/lib/agent-chat";
import { agentDisplay } from "@/lib/agent-display";
import { cn, SUGGESTION_PLACEHOLDER_CLASS } from "@/lib/utils";

/**
 * The chat surface for the selected agent — session picker/rename, the
 * transcript, and the composer — the agent profile's "Conversations" tab.
 */
export function AgentChatSurface({ controller }: { controller: AgentExplorerController }) {
  const {
    selectedAgentId,
    selectedAgentDetail,
    sessions,
    hasChatSession,
    selectedSessionId,
    currentSession,
    messageText,
    setMessageText,
    pendingEchoes,
    sending,
    liveReply,
    activity,
    canSend,
    failedSend,
    retrySend,
    editFailedSend,
    renameSession,
    sessionModel,
    setSessionModel,
    startNewChat,
    selectSession,
    send,
    stopsTurn,
    stopping,
    stop,
  } = controller;
  const venue = useAuthenticatedVenue();

  const transcriptRef = useRef<HTMLDivElement | null>(null);
  // The rename editor belongs to the session it was opened on, so a session
  // switch (or a rename left open when one happens) closes it without the
  // previous session's draft leaking into the newly selected one.
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const renaming = renamingSessionId !== null && renamingSessionId === selectedSessionId;
  const stopRenaming = () => setRenamingSessionId(null);
  const [nameDraft, setNameDraft] = useState("");

  // Venue-persisted title (if set) beats the auto-derived first-message title,
  // which beats the raw timestamp/id/turns label — see the session helpers.
  const displayTitle = (session: Session): string =>
    session.title ?? defaultSessionTitle(session) ?? formatSessionLabel(session);

  const saveName = () => {
    if (selectedAgentId && selectedSessionId) {
      renameSession(selectedAgentId, selectedSessionId, nameDraft);
    }
    stopRenaming();
  };

  useTranscriptScroll(
    transcriptRef,
    `${currentSession?.conversation.length ?? 0}:${sending}:${failedSend !== null}`,
    liveReply,
  );

  if (!selectedAgentDetail) return null;

  return (
    <>
      <div className="px-6 py-3 border-b border-border flex items-center gap-2 bg-muted/30">
        <MessageSquare size={16} className="text-muted-foreground" />
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Session
        </span>
        {renaming ? (
          <div className="flex-1 max-w-md flex flex-row gap-1">
            <Input
              data-testid="session-name-input"
              autoFocus
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") saveName();
                if (event.key === "Escape") stopRenaming();
              }}
              placeholder="Name this session…"
              className="h-8 text-sm"
            />
            <Button
              aria-label="Save session name"
              variant="outline"
              size="sm"
              className="h-8 px-2"
              onClick={saveName}
            >
              <Check size={14} />
            </Button>
            <Button
              aria-label="Cancel rename"
              variant="outline"
              size="sm"
              className="h-8 px-2"
              onClick={stopRenaming}
            >
              <X size={14} />
            </Button>
          </div>
        ) : (
          <>
            <div className="max-w-md">
              <Select
                value={selectedSessionId ?? "__new__"}
                onValueChange={(value) => {
                  if (value === "__new__") startNewChat();
                  else selectSession(value);
                }}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue placeholder="New session (no session yet)">
                    {selectedSessionId
                      ? displayTitle(
                          currentSession ?? {
                            sessionId: selectedSessionId,
                            conversation: [],
                          },
                        )
                      : sessions.length === 0
                        ? "No sessions yet — send a message to start one"
                        : "New session"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__new__">+ New session</SelectItem>
                  {sessions.map((session) => (
                    <SelectItem key={session.sessionId} value={session.sessionId}>
                      {displayTitle(session)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedSessionId && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    data-testid="rename-session"
                    aria-label="Name this session"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => {
                      setNameDraft(currentSession?.title ?? "");
                      setRenamingSessionId(selectedSessionId);
                    }}
                  >
                    <Pencil size={14} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Name this session</TooltipContent>
              </Tooltip>
            )}
            <div className="ml-auto flex items-center gap-2">
              <SessionModelPicker
                venue={venue}
                agentConfig={selectedAgentDetail.config}
                value={sessionModel}
                onChange={setSessionModel}
              />
              <Button
                data-testid="new-session"
                variant="outline"
                size="sm"
                onClick={startNewChat}
                disabled={!hasChatSession}
              >
                <Plus size={14} className="mr-1" /> New session
              </Button>
            </div>
          </>
        )}
      </div>

      <AgentConversation
        agentId={selectedAgentDetail.agentId}
        selectedSessionId={selectedSessionId}
        session={currentSession}
        pendingEchoes={pendingEchoes}
        waiting={sending}
        liveReply={liveReply}
        failedSend={failedSend}
        onRetry={canSend ? retrySend : undefined}
        onEditFailed={editFailedSend}
        transcriptRef={transcriptRef}
        agentBrief={agentDisplay(selectedAgentDetail.config).brief}
        onStarter={setMessageText}
      />

      <div className="px-6 py-3 border-t border-border bg-muted/20 flex flex-col gap-2">
        <div className="flex flex-row gap-2">
          <Input
            data-testid="composer-input"
            placeholder={
              sending
                ? agentSendingPlaceholder(activity, liveReply !== null)
                : canSend
                  ? `Message ${selectedAgentDetail.agentId}…`
                  : `${selectedAgentDetail.status} — cannot send`
            }
            value={messageText}
            onChange={(event) => setMessageText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
            // disabled:opacity-100: the placeholder carries the reason it's
            // disabled (e.g. "SUSPENDED — cannot send") — Input's default
            // disabled:opacity-50 would fade that out further on top of the
            // already-dim SUGGESTION_PLACEHOLDER_CLASS right when it matters.
            className={cn("text-sm disabled:opacity-100", SUGGESTION_PLACEHOLDER_CLASS)}
            // Open while a reply is awaited: a follow-up is queued behind it,
            // in the order typed (#541).
            disabled={!canSend}
          />
          {sending && !messageText.trim() ? (
            // Stops the agent's turn; on venues before covia 0.13, only this
            // page's wait for it.
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  data-testid="composer-stop"
                  aria-label={stopsTurn ? "Stop the reply" : "Stop waiting for the reply"}
                  size="sm"
                  variant="secondary"
                  onClick={stop}
                  disabled={stopping}
                >
                  <Square size={12} className="fill-current" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{stopControlHint(stopsTurn)}</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  data-testid="composer-send"
                  aria-label="Send message"
                  size="sm"
                  onClick={send}
                  disabled={!canSend || !messageText.trim()}
                >
                  <Send size={14} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Send message</TooltipContent>
            </Tooltip>
          )}
        </div>
        {!canSend && selectedAgentDetail.status === AgentStatus.SUSPENDED && (
          <p className="text-xs text-muted-foreground">Resume the agent to send messages.</p>
        )}
      </div>
    </>
  );
}
