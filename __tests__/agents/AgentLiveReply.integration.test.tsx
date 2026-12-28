import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { JobFailedError, RunStatus, UnsupportedVenueFeatureError } from "@covia/covia-sdk";
import { usePendingChats } from "@/hooks/use-pending-chats";

// A reply as it is written, and stopping it (covia 0.13), through the real
// controller, live-event hook and chat surface against a scripted venue.
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/components/admin-panel/TopBar", () => ({ TopBar: () => null }));
jest.mock("@/components/SchedulePickerDialog", () => ({ SchedulePickerDialog: () => null }));
jest.mock("@/lib/notify", () => require("@test/notify").notifyMock);

let mockVenue: any;
jest.mock("@/hooks/use-authenticated-venue", () => ({
  ...require("@test/use-authenticated-venue").venueMock,
  useAuthenticatedVenue: () => mockVenue,
}));

import { AgentProfile } from "@/components/AgentProfile";
import { notifyError } from "@/lib/notify";
import { warmMarkdownPipeline } from "@test/lazy-boundaries";

beforeAll(warmMarkdownPipeline);

const turn = { sessionId: "ab12", run: 1, cycle: 1 };

/** A venue with one agent and one session, whose event stream and chat job
 *  the test drives. */
function scriptVenue({ venueVersion }: { venueVersion?: number }) {
  const queue: object[] = [{ type: "status", status: "RUNNING" }];
  let wake = () => {};
  const settle: { reject: (e: unknown) => void; resolve: (v: unknown) => void }[] = [];
  let conversation: object[] = [];
  mockVenue = {
    venueId: "venue-1",
    baseUrl: "https://venue.example",
    lastKnownStatus: { status: "OK", venueVersion },
    agents: {
      list: jest.fn().mockResolvedValue({ agents: [] }),
      info: jest.fn().mockResolvedValue({ agentId: "agent-1", status: "RUNNING", tasks: 0 }),
      listSessions: jest.fn(async () => ({
        items: [{ id: "ab12", metadata: { created: 1 }, pending: [], conversation }],
        total: 1, offset: 0, limit: 50,
      })),
      cancelTurn: jest.fn().mockResolvedValue({ cancelled: true }),
      events: async function* () {
        for (;;) {
          while (queue.length) yield queue.shift();
          await new Promise<void>((resolve) => { wake = resolve; });
        }
      },
    },
    agent: jest.fn().mockReturnValue({ chatSession: (sessionId?: string) => ({ sessionId }) }),
    workspace: { read: jest.fn().mockResolvedValue({ value: [] }) },
    operations: {
      invoke: jest.fn(async () => ({
        id: `0xjob${settle.length}`,
        result: () => new Promise((resolve, reject) => settle.push({ resolve, reject })),
      })),
    },
    jobs: { get: jest.fn().mockResolvedValue({ metadata: { sessionId: "ab12" } }) },
  };
  return {
    emit: (...events: object[]) => act(async () => { queue.push(...events); wake(); }),
    record: (next: object[]) => { conversation = next; },
    cancelJob: (index = 0) =>
      act(async () => settle[index].reject(new JobFailedError({ id: "0xjob", status: RunStatus.CANCELLED, error: "Stopped" }))),
  };
}

async function openAndSend(text: string) {
  await act(async () => { render(<AgentProfile agentId="agent-1" />); });
  await send(text);
  await screen.findByTestId("agent-thinking");
}
async function send(text: string) {
  fireEvent.change(await screen.findByTestId("composer-input"), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByTestId("composer-send")); });
}
const stop = () => act(async () => { fireEvent.click(screen.getByTestId("composer-stop")); });
const transcript = () => within(screen.getByTestId("agent-transcript"));

beforeEach(() => jest.clearAllMocks());
afterEach(() => act(() => usePendingChats.setState({ pendingChats: [] })));

describe("a reply being written", () => {
  it("shows the text so far in place of the thinking line, then the recorded reply once", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    await openAndSend("hi");
    await venue.emit({ type: "cycle:start", ...turn }, { type: "inference:progress", ...turn, content: "Hello" });
    expect(await screen.findByTestId("live-reply")).toHaveTextContent("Hello");
    expect(screen.queryByTestId("agent-thinking")).not.toBeInTheDocument();

    await venue.emit({ type: "inference:progress", ...turn, content: "Hello there" });
    await waitFor(() => expect(screen.getByTestId("live-reply")).toHaveTextContent(/^Hello there$/));

    venue.record([{ role: "user", content: "hi" }, { role: "assistant", content: "Hello there" }]);
    await venue.emit({ type: "cycle:end", ...turn, ms: 5 });
    await waitFor(() => expect(screen.queryByTestId("live-reply")).not.toBeInTheDocument());
    expect(transcript().getAllByText("Hello there")).toHaveLength(1);
  });

  it("is not shown in a conversation it does not belong to", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    await openAndSend("hi");
    await venue.emit({ type: "inference:progress", ...turn, sessionId: "ffff", content: "elsewhere" });
    expect(screen.queryByTestId("live-reply")).not.toBeInTheDocument();
    expect(screen.getByTestId("agent-thinking")).toBeInTheDocument();
  });

  // After a reload nothing on the page is waiting, but the turn still runs.
  it("is shown and can be stopped on a page that did not send the message", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    await act(async () => { render(<AgentProfile agentId="agent-1" />); });
    await venue.emit({ type: "inference:progress", ...turn, content: "part-way" });
    expect(await screen.findByTestId("live-reply")).toHaveTextContent("part-way");
    await stop();
    expect(mockVenue.agents.cancelTurn).toHaveBeenCalledWith("agent-1", "ab12");
  });

  it("marks a recorded reply that broke off as incomplete", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    venue.record([
      { role: "assistant", content: "whole" },
      { role: "assistant", content: "half of", interrupted: true },
    ]);
    await act(async () => { render(<AgentProfile agentId="agent-1" />); });
    expect(await screen.findAllByTestId("interrupted-reply")).toHaveLength(1);
  });
});

describe("stopping a turn", () => {
  it("cancels the turn, reports no failure, and offers a retry only the user can make", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    await openAndSend("hi");
    await stop();
    expect(mockVenue.agents.cancelTurn).toHaveBeenCalledWith("agent-1", "ab12");
    await venue.cancelJob();

    expect(await screen.findByTestId("stopped-send")).toBeInTheDocument();
    expect(screen.queryByTestId("failed-send-reason")).not.toBeInTheDocument();
    expect(notifyError).not.toHaveBeenCalled();
    expect(mockVenue.operations.invoke).toHaveBeenCalledTimes(1);

    await act(async () => { fireEvent.click(screen.getByTestId("failed-send-retry")); });
    expect(mockVenue.operations.invoke).toHaveBeenCalledTimes(2);
  });

  it("goes on waiting for a follow-up queued behind the stopped turn", async () => {
    const venue = scriptVenue({ venueVersion: 5 });
    await openAndSend("first");
    await send("second");
    await stop();
    await venue.cancelJob(0);
    expect(screen.getByTestId("agent-thinking")).toBeInTheDocument();
    expect(usePendingChats.getState().pendingChats.map((chat) => chat.text)).toEqual(["second"]);
    expect(screen.queryByTestId("stopped-send")).not.toBeInTheDocument();
  });

  it("takes `cancelled: false` as already finished, and stops waiting", async () => {
    scriptVenue({ venueVersion: 5 });
    mockVenue.agents.cancelTurn.mockResolvedValue({ cancelled: false });
    await openAndSend("hi");
    await stop();
    await waitFor(() => expect(screen.queryByTestId("agent-thinking")).not.toBeInTheDocument());
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("keeps waiting, and says so, when the stop itself fails", async () => {
    scriptVenue({ venueVersion: 5 });
    mockVenue.agents.cancelTurn.mockRejectedValue(new Error("denied"));
    await openAndSend("hi");
    await stop();
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("agent-thinking")).toBeInTheDocument();
    expect(screen.getByTestId("composer-stop")).toBeEnabled();
  });

  it("only stops waiting on a venue before 0.13, never calling the operation", async () => {
    const venue = scriptVenue({});
    await openAndSend("hi");
    await venue.emit({ type: "cycle:start", ...turn });
    await stop();
    await waitFor(() => expect(screen.queryByTestId("agent-thinking")).not.toBeInTheDocument());
    expect(mockVenue.agents.cancelTurn).not.toHaveBeenCalled();
    expect(screen.queryByTestId("composer-stop")).not.toBeInTheDocument();
  });

  it("falls back to stopping the wait when the venue turns out to lack the operation", async () => {
    scriptVenue({ venueVersion: 5 });
    mockVenue.agents.cancelTurn.mockRejectedValue(new UnsupportedVenueFeatureError("agent cancel-turn"));
    await openAndSend("hi");
    await stop();
    await waitFor(() => expect(screen.queryByTestId("agent-thinking")).not.toBeInTheDocument());
    expect(notifyError).not.toHaveBeenCalled();
  });
});
