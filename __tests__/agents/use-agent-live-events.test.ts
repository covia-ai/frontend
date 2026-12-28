import { act, renderHook, waitFor } from "@testing-library/react";
import { useAgentLiveEvents } from "@/hooks/use-agent-live-events";

function makeVenue(eventsImpl: (agentId: string, options: { signal?: AbortSignal }) => AsyncGenerator<any>) {
  return { agents: { events: jest.fn().mockImplementation(eventsImpl) } } as any;
}

describe("useAgentLiveEvents", () => {
  it("returns the idle default when there is no venue or agentId", () => {
    const { result } = renderHook(() => useAgentLiveEvents(null, null));
    expect(result.current).toEqual({ live: false, detailVersion: 0, activity: null, turn: null });
  });

  it("sets live on the first frame without bumping detailVersion", async () => {
    const venue = makeVenue(async function* () {
      yield { type: "status", status: "SLEEPING" };
      await new Promise(() => {}); // keep the stream open
    });

    const { result } = renderHook(() => useAgentLiveEvents(venue, "a1"));

    await waitFor(() => expect(result.current.live).toBe(true));
    expect(result.current.detailVersion).toBe(0);
  });

  it("bumps detailVersion on status/run:end/cycle:end frames after the first", async () => {
    let advance!: () => void;
    let gate = new Promise<void>((resolve) => {
      advance = resolve;
    });
    const venue = makeVenue(async function* () {
      yield { type: "status", status: "SLEEPING" };
      await gate;
      yield { type: "run:end", run: 1, status: "SLEEPING", cycles: 1 };
      gate = new Promise<void>((resolve) => {
        advance = resolve;
      });
      await gate;
      yield { type: "cycle:end", run: 1, cycle: 2, ms: 5 };
      await new Promise(() => {});
    });

    const { result } = renderHook(() => useAgentLiveEvents(venue, "a1"));
    await waitFor(() => expect(result.current.live).toBe(true));
    expect(result.current.detailVersion).toBe(0);

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.detailVersion).toBe(1));

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.detailVersion).toBe(2));
  });

  it("toggles activity for tool and inference frames, and clears it on run:end", async () => {
    let advance!: () => void;
    let gate = new Promise<void>((resolve) => {
      advance = resolve;
    });
    const next = () => {
      gate = new Promise<void>((resolve) => {
        advance = resolve;
      });
    };
    const venue = makeVenue(async function* () {
      yield { type: "status", status: "RUNNING" };
      await gate; next();
      yield { type: "inference:start", op: "chat", messages: [], tools: [], bytes: 0, budget: {} };
      await gate; next();
      yield { type: "inference:end", ms: 5 };
      await gate; next();
      yield { type: "tool:start", id: "t1", name: "web-search", detail: { input: {} } };
      await gate; next();
      yield { type: "tool:result", id: "t1", name: "web-search", ms: 5, detail: { result: {} } };
      await gate; next();
      yield { type: "run:end", run: 1, status: "RUNNING", cycles: 1 };
      await new Promise(() => {});
    });

    const { result } = renderHook(() => useAgentLiveEvents(venue, "a1"));
    await waitFor(() => expect(result.current.live).toBe(true));
    expect(result.current.activity).toBeNull();

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.activity).toEqual({ kind: "inference" }));

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.activity).toBeNull());

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.activity).toEqual({ kind: "tool", label: "web-search" }));

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.activity).toBeNull());

    await act(async () => {
      advance();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.detailVersion).toBeGreaterThan(0));
    expect(result.current.activity).toBeNull();
  });

  it("leaves live false when the stream throws (e.g. UnsupportedVenueFeatureError)", async () => {
    const venue = makeVenue(async function* () {
      throw new Error("not supported on this venue");
    });

    const { result } = renderHook(() => useAgentLiveEvents(venue, "a1"));

    await waitFor(() => expect(venue.agents.events).toHaveBeenCalled());
    expect(result.current.live).toBe(false);
  });

  it("aborts the previous stream's signal when the agent id changes", async () => {
    const signals: AbortSignal[] = [];
    const venue = makeVenue(async function* (_agentId: string, options: { signal?: AbortSignal }) {
      signals.push(options.signal!);
      yield { type: "status", status: "SLEEPING" };
      await new Promise(() => {});
    });

    const { rerender } = renderHook(
      ({ agentId }) => useAgentLiveEvents(venue, agentId),
      { initialProps: { agentId: "a1" } },
    );
    await waitFor(() => expect(signals).toHaveLength(1));

    rerender({ agentId: "a2" });
    await waitFor(() => expect(signals).toHaveLength(2));

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  // The result belongs to the subscription it came from: the moment the agent
  // changes it reads idle, before the new stream has delivered anything.
  it("reports idle for a newly selected agent until its own stream delivers", async () => {
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const venue = makeVenue(async function* (agentId: string) {
      if (agentId === "a2") await secondGate;
      yield { type: "status", status: "RUNNING" };
      await new Promise(() => {});
    });

    const { result, rerender } = renderHook(
      ({ agentId }) => useAgentLiveEvents(venue, agentId),
      { initialProps: { agentId: "a1" } },
    );
    await waitFor(() => expect(result.current.live).toBe(true));

    rerender({ agentId: "a2" });
    expect(result.current).toEqual({ live: false, detailVersion: 0, activity: null, turn: null });

    await act(async () => {
      releaseSecond();
    });
    await waitFor(() => expect(result.current.live).toBe(true));
  });

  // Replays `frames` on one stream and reports the hook's result after them.
  async function after(frames: object[]) {
    const venue = makeVenue(async function* () {
      yield* frames;
      await new Promise(() => {});
    });
    const { result } = renderHook(() => useAgentLiveEvents(venue, "a1"));
    await waitFor(() => expect(result.current.live).toBe(true));
    return result.current;
  }
  const status = { type: "status", status: "RUNNING" };
  const inTurn = { sessionId: "s1", run: 1, cycle: 1 };

  it("replaces the reply's text with each progress event, for the turn's own session", async () => {
    const { turn } = await after([
      status,
      { type: "cycle:start", ...inTurn },
      { type: "inference:start", ...inTurn },
      { type: "inference:progress", ...inTurn, content: "Hel" },
      { type: "inference:progress", ...inTurn },
      { type: "inference:progress", ...inTurn, content: "Hello" },
      { type: "inference:progress", ...inTurn, content: "a nested step", depth: 1 },
    ]);
    expect(turn).toEqual({ sessionId: "s1", text: "Hello", endedVersion: null });
  });

  it("finds its place in a turn that was already running when the stream opened", async () => {
    const { turn } = await after([status, { type: "inference:progress", ...inTurn, content: "part" }]);
    expect(turn).toEqual({ sessionId: "s1", text: "part", endedVersion: null });
  });

  it("marks the turn's end with the version its refresh will carry, and starts the next one empty", async () => {
    const frames = [
      status,
      { type: "inference:progress", ...inTurn, content: "part" },
      { type: "cycle:end", ...inTurn, ms: 5 },
    ];
    const ended = await after(frames);
    expect(ended.turn).toEqual({ sessionId: "s1", text: "part", endedVersion: 1 });
    expect(ended.detailVersion).toBe(1);
    const next = await after([...frames, { type: "cycle:start", ...inTurn, cycle: 2 }]);
    expect(next.turn).toEqual({ sessionId: "s1", text: null, endedVersion: null });
  });

  it("holds no text for a venue that sends no progress", async () => {
    const { turn } = await after([
      status,
      { type: "cycle:start", ...inTurn },
      { type: "inference:end", ...inTurn, ms: 5, content: "the whole reply" },
    ]);
    expect(turn?.text).toBeNull();
  });
});
