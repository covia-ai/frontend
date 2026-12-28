import { create } from "zustand";
import { sameCoviaId } from "@/lib/covia-ids";

// Chats that have been dispatched but not yet answered, so any screen showing
// a transcript can echo the user's own message and a "thinking" indicator
// while the agent works.
//
// This lives outside the components because a send and its transcript are not
// always the same screen: the home prompt fires a chat and immediately routes
// to the agent explorer, and a user can navigate away from a transcript and
// back mid-send. Component-local state loses the message in both cases.
//
// Deliberately not persisted. The venue keeps its own record of a chat still
// waiting for a reply (the session's `pending` envelopes), and the transcript
// shows those, so a reload loses nothing: it only drops this page's wait.
export type PendingChat = {
  // Stable identity: the session id is filled in later, so callers need
  // something that survives that update to clear the right record.
  id: number;
  scope: number;
  agentId: string;
  // Null until the venue mints one server-side, which it only does once the
  // send lands. A null-session chat is echoed on whichever session of that
  // agent is in view, since the one it belongs to does not exist yet.
  sessionId: string | null;
  text: string;
  // How many turns the target session held when this was sent (0 for a session
  // that does not exist yet). The venue's record of this message can only land
  // after them, so an identical earlier turn — "yes", "continue" — is never
  // mistaken for it.
  turnsAtSend: number;
  // The chat's job on the venue, once the venue has it. A venue's pending
  // envelope for this chat carries the same id.
  jobId?: string;
  // The user stopped waiting: the chat no longer holds the composer or shows
  // the thinking indicator, but its job runs on and the reply still lands in
  // the session.
  stoppedWaiting?: boolean;
  // The user asked the venue to stop this conversation's turn: if the chat's
  // job then ends cancelled, that is the stop, not a failure.
  stopRequested?: boolean;
};

type PendingChatsStore = {
  pendingChats: PendingChat[];
  // Returns the stored record; pass it back to attach/clear so a slow send
  // settling after later ones cannot disturb them.
  startPendingChat: (chat: Omit<PendingChat, "id">) => PendingChat;
  attachSessionId: (chat: PendingChat, sessionId: string) => void;
  attachJobId: (chat: PendingChat, jobId: string) => void;
  stopWaiting: (chat: PendingChat) => void;
  // Every chat in the conversation, since any of them may be the one the
  // running turn is answering.
  setStopRequested: (
    conversation: Pick<PendingChat, "scope" | "agentId"> & { sessionId: string },
    requested: boolean,
  ) => void;
  clearPendingChat: (chat: PendingChat) => void;
};

let nextPendingChatId = 1;

export const usePendingChats = create<PendingChatsStore>((set) => ({
  pendingChats: [],

  startPendingChat: (chat) => {
    const record = { ...chat, id: nextPendingChatId++ };
    set((state) => ({ pendingChats: [...state.pendingChats, record] }));
    return record;
  },

  attachSessionId: (chat, sessionId) =>
    set((state) => ({
      pendingChats: state.pendingChats.map((c) =>
        c.id === chat.id ? { ...c, sessionId } : c
      ),
    })),

  attachJobId: (chat, jobId) =>
    set((state) => ({
      pendingChats: state.pendingChats.map((c) =>
        c.id === chat.id ? { ...c, jobId } : c
      ),
    })),

  stopWaiting: (chat) =>
    set((state) => ({
      pendingChats: state.pendingChats.map((c) =>
        c.id === chat.id ? { ...c, stoppedWaiting: true } : c
      ),
    })),

  setStopRequested: ({ scope, agentId, sessionId }, requested) =>
    set((state) => ({
      pendingChats: state.pendingChats.map((c) =>
        c.scope === scope && c.agentId === agentId && sameCoviaId(c.sessionId, sessionId)
          ? { ...c, stopRequested: requested }
          : c
      ),
    })),

  clearPendingChat: (chat) =>
    set((state) => ({
      pendingChats: state.pendingChats.filter((c) => c.id !== chat.id),
    })),
}));

// The chats being waited for on a given transcript, oldest first: same agent,
// either bound to the session in view or not yet bound to any, and still
// waited for. Several at once when follow-ups were sent mid-reply (#541).
export function findWaitingChats(
  pendingChats: PendingChat[],
  agentId: string | null,
  sessionId: string | null
): PendingChat[] {
  if (!agentId) return [];
  return pendingChats.filter(
    (c) =>
      c.agentId === agentId &&
      !c.stoppedWaiting &&
      (c.sessionId === null || sameCoviaId(c.sessionId, sessionId))
  );
}

// The first of them: the chat being waited for longest.
export function findPendingChat(
  pendingChats: PendingChat[],
  agentId: string | null,
  sessionId: string | null
): PendingChat | null {
  return findWaitingChats(pendingChats, agentId, sessionId)[0] ?? null;
}

// The session a chat has been given so far, read at call time.
export function pendingChatSessionId(chat: PendingChat): string | null {
  return usePendingChats.getState().pendingChats.find((c) => c.id === chat.id)?.sessionId
    ?? chat.sessionId;
}

// Whether the user has stopped waiting for this chat, read at call time: a
// send's callbacks outlive the render they were created in.
export function hasStoppedWaiting(chat: PendingChat): boolean {
  return usePendingChats.getState().pendingChats.some(
    (c) => c.id === chat.id && c.stoppedWaiting === true
  );
}

// Whether the user has asked to stop this chat's turn, read at call time.
export function hasStopRequested(chat: PendingChat): boolean {
  return usePendingChats.getState().pendingChats.some(
    (c) => c.id === chat.id && c.stopRequested === true
  );
}
