"use client";

import { useRef } from "react";
import Link from "next/link";
import { AgentStatus } from "@covia/covia-sdk";
import { ArrowUpRight, Bot, Cpu, Loader2, MessageSquarePlus, RotateCcw, Send, Square } from "lucide-react";

import { AgentConversation } from "@/components/AgentConversation";
import { AgentIdenticon } from "@/components/agent-roster/AgentIdenticon";
import { SessionModelPicker } from "@/components/agent-explorer/SessionModelPicker";
import { SuspensionNotice } from "@/components/agent-explorer/SuspensionNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { agentDisplay, humanizeAgentId } from "@/lib/agent-display";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentExplorer } from "@/hooks/use-agent-explorer";
import { useCurrentAuth } from "@/hooks/use-auth";
import { useAuthenticatedVenue } from "@/hooks/use-authenticated-venue";
import { useTranscriptScroll } from "@/hooks/use-transcript-scroll";
import { defaultSessionTitle, formatSessionLabel } from "@/lib/agent-sessions";
import { agentSendingPlaceholder, stopControlHint } from "@/lib/agent-chat";
import { readSuspension } from "@/lib/agent-suspension";
import { cn, SUGGESTION_PLACEHOLDER_CLASS } from "@/lib/utils";

type AgentChatProps = {
  initialAgentId?: string;
};

const NEW_SESSION_VALUE = "__new__";

export function AgentChat({ initialAgentId }: AgentChatProps) {
  const controller = useAgentExplorer(initialAgentId);
  const venue = useAuthenticatedVenue();
  const ownDid = useCurrentAuth()?.did ?? null;
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const {
    isAuthenticated,
    agentList,
    selectedAgentId,
    setSelectedAgentId,
    selectedAgentDetail,
    loading,
    detailLoading,
    detailError,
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
    resume,
    sessionModel,
    setSessionModel,
    startNewChat,
    selectSession,
    send,
    stopsTurn,
    stopping,
    stop,
  } = controller;

  useTranscriptScroll(
    transcriptRef,
    `${currentSession?.conversation.length ?? 0}:${sending}:${failedSend !== null}`,
    liveReply,
  );

  const sessionLabel = (session: (typeof sessions)[number]) =>
    session.title ?? defaultSessionTitle(session) ?? formatSessionLabel(session);

  if (loading || detailLoading) {
    return (
      <div className="flex min-h-[calc(100vh-9rem)] items-center justify-center" role="status">
        <Loader2 className="animate-spin text-primary" size={24} />
        <span className="sr-only">Loading chat</span>
      </div>
    );
  }

  if (!selectedAgentDetail || !selectedAgentId) {
    // Signed out there is no account for "No agents yet" to be about — the
    // venue may well have agents we simply cannot see (as AgentRoster, #423).
    if (!isAuthenticated && !detailError) {
      return (
        <div className="flex min-h-[calc(100vh-9rem)] flex-col items-center justify-center px-6 text-center">
          <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border bg-card">
            <Bot size={22} className="text-muted-foreground" />
          </div>
          <h1 className="text-xl font-semibold">Sign in to chat</h1>
          <p
            data-testid="agent-chat-signed-out"
            className="mt-2 max-w-md text-sm text-muted-foreground"
          >
            Agents belong to an account, so there is nothing to chat with while
            you are signed out.
          </p>
        </div>
      );
    }
    return (
      <div className="flex min-h-[calc(100vh-9rem)] flex-col items-center justify-center px-6 text-center">
        <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border bg-card">
          <Bot size={22} className="text-muted-foreground" />
        </div>
        <h1 className="text-xl font-semibold">
          {detailError ? "Unable to open this agent" : "No agents yet"}
        </h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          {detailError
            ? "The selected agent could not be loaded from this venue."
            : "Create an agent to start a conversation."}
        </p>
        <Button asChild className="mt-5">
          <Link href="/agents/create">Create an agent</Link>
        </Button>
      </div>
    );
  }

  const isSuspended = selectedAgentDetail.status === AgentStatus.SUSPENDED;
  const suspension = isSuspended ? readSuspension(selectedAgentDetail) : undefined;
  const display = agentDisplay(selectedAgentDetail.config);
  const agentName = humanizeAgentId(selectedAgentId);

  return (
    <div className="mx-auto flex h-[calc(100vh-8rem)] min-h-[36rem] w-full max-w-6xl flex-col overflow-hidden rounded-xl border bg-background shadow-sm">
      <header className="flex min-h-14 flex-wrap items-center gap-2 border-b px-3 py-2 sm:px-5">
        <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
          <SelectTrigger
            aria-label="Agent"
            className="h-10 w-auto gap-2 border-0 bg-transparent px-1.5 shadow-none"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <AgentIdenticon agentId={selectedAgentId} className="size-8" />
              <span className="truncate text-sm font-semibold">{agentName}</span>
            </div>
          </SelectTrigger>
          <SelectContent>
            {agentList.map((agent) => (
              <SelectItem key={agent.agentId} value={agent.agentId}>
                <span className="flex items-center gap-2">
                  <AgentIdenticon agentId={agent.agentId} className="size-5" />
                  {humanizeAgentId(agent.agentId)}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <StatusBadge status={selectedAgentDetail.status} kind="agent" as="pill" />
        <SessionModelPicker
          venue={venue}
          agentConfig={selectedAgentDetail.config}
          value={sessionModel}
          onChange={setSessionModel}
          className="hidden sm:flex"
          fallback={
            <span className="hidden items-center gap-1 rounded-md border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline-flex">
              <Cpu size={11} /> {display.model || display.providerLabel}
            </span>
          }
        />

        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <Button asChild variant="ghost" size="sm" className="gap-1 text-muted-foreground">
            <Link href={`/agents/agent/${encodeURIComponent(selectedAgentId)}`}>
              Profile <ArrowUpRight size={13} />
            </Link>
          </Button>
          <Select
            value={selectedSessionId ?? NEW_SESSION_VALUE}
            onValueChange={(value) =>
              value === NEW_SESSION_VALUE ? startNewChat() : selectSession(value)
            }
          >
            <SelectTrigger
              data-testid="clean-session-picker"
              className="h-9 max-w-[13rem] border-0 bg-transparent shadow-none sm:max-w-[18rem]"
            >
              <SelectValue placeholder="New chat" />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value={NEW_SESSION_VALUE}>New chat</SelectItem>
              {sessions.map((session) => (
                <SelectItem key={session.sessionId} value={session.sessionId}>
                  {sessionLabel(session)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            data-testid="clean-new-session"
            variant="ghost"
            size="icon"
            aria-label="New chat"
            onClick={startNewChat}
            disabled={!hasChatSession}
          >
            <MessageSquarePlus size={17} />
          </Button>
        </div>
      </header>

      {isSuspended && (
        <div className="flex flex-wrap items-center justify-center gap-3 border-b bg-muted/40 px-4 py-2 text-sm">
          {suspension ? (
            <SuspensionNotice suspension={suspension} self={ownDid} className="text-sm" />
          ) : (
            <span className="text-muted-foreground">This agent is suspended.</span>
          )}
          <Button variant="outline" size="sm" className="h-7 gap-1.5" onClick={resume}>
            <RotateCcw size={13} /> Resume
          </Button>
        </div>
      )}

      <AgentConversation
        agentId={selectedAgentId}
        selectedSessionId={selectedSessionId}
        session={currentSession}
        pendingEchoes={pendingEchoes}
        waiting={sending}
        liveReply={liveReply}
        failedSend={failedSend}
        onRetry={canSend ? retrySend : undefined}
        onEditFailed={editFailedSend}
        transcriptRef={transcriptRef}
        agentBrief={display.brief}
        onStarter={setMessageText}
      />

      <footer className="bg-gradient-to-t from-background via-background to-transparent px-3 pb-4 pt-2 sm:px-6 sm:pb-6">
        <div className="mx-auto max-w-3xl rounded-3xl border bg-card p-2 pl-4 shadow-sm transition-shadow focus-within:shadow-md">
          <Textarea
            data-testid="clean-composer-input"
            aria-label={`Message ${selectedAgentId}`}
            placeholder={
              sending
                ? agentSendingPlaceholder(activity, liveReply !== null)
                : canSend
                  ? `Message ${selectedAgentId}…`
                  : "This agent cannot receive messages"
            }
            value={messageText}
            onChange={(event) => setMessageText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
            // Open while a reply is awaited: a follow-up is queued behind it,
            // in the order typed (#541).
            disabled={!canSend}
            rows={1}
            className={cn(
              "max-h-40 min-h-10 resize-none border-0 bg-transparent px-0 py-2 text-[15px] leading-6 shadow-none focus-visible:ring-0 dark:bg-transparent disabled:opacity-100 md:text-[15px]",
              SUGGESTION_PLACEHOLDER_CLASS,
            )}
          />
          <div className="flex items-center justify-end">
            {sending && !messageText.trim() ? (
              // Stops the agent's turn; on venues before covia 0.13, only
              // this page's wait for it.
              <Button
                data-testid="clean-composer-stop"
                size="icon"
                variant="secondary"
                className="size-9 rounded-full"
                aria-label={stopsTurn ? "Stop the reply" : "Stop waiting for the reply"}
                title={stopControlHint(stopsTurn)}
                onClick={stop}
                disabled={stopping}
              >
                <Square size={14} className="fill-current" />
              </Button>
            ) : (
              <Button
                data-testid="clean-composer-send"
                size="icon"
                className="size-9 rounded-full"
                aria-label="Send message"
                onClick={send}
                disabled={!canSend || !messageText.trim()}
              >
                <Send size={16} />
              </Button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
