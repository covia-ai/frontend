import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

jest.mock("@/components/admin-panel/TopBar", () => ({
  TopBar: () => <div data-testid="top-bar" />,
}));
jest.mock("@/components/AddNewAgent", () => ({
  AddNewAgent: ({ trigger }: { trigger: React.ReactNode }) => <>{trigger}</>,
}));
jest.mock("@/components/agent-roster/AgentRosterCard", () => ({
  AgentRosterCard: ({ agent }: any) => <div data-testid="agent-card">{agent.agentId}</div>,
}));
jest.mock("@/hooks/use-live-stream-slots", () => ({
  useLiveStreamSlots: () => new Set<string>(),
}));

const venue = { venueId: "venue-1", metadata: { name: "Test Venue" } };

let authenticated = true;
jest.mock("@/hooks/use-resolved-venue", () => ({
  useResolvedVenueContext: () => ({
    descriptor: venue,
    venue,
    status: "ready",
    isAuthenticated: authenticated,
  }),
}));

let roster: any[] = [];
let rosterError: string | null = null;
jest.mock("@/hooks/use-agent-roster", () => ({
  useAgentRoster: () => ({
    roster,
    counts: {
      total: roster.length,
      running: 0,
      sleeping: 0,
      suspended: 0,
    },
    loading: false,
    error: rosterError,
    refresh: jest.fn(),
  }),
}));

import { AgentRoster } from "@/components/AgentRoster";

beforeEach(() => {
  authenticated = true;
  roster = [];
  rosterError = null;
});

describe("AgentRoster when signed out (#423)", () => {
  it("says there is nothing to show rather than claiming the account is empty", () => {
    authenticated = false;
    render(<AgentRoster />);

    expect(screen.getByTestId("agent-roster-signed-out")).toBeInTheDocument();
    expect(screen.queryByText(/No agents yet/i)).not.toBeInTheDocument();
  });

  it("gates creation before the click, since an agent belongs to an account", () => {
    authenticated = false;
    render(<AgentRoster />);

    const button = screen.getByTestId("roster-new-agent");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(/Sign in to create/i);
  });
});

describe("AgentRoster when signed in", () => {
  it("keeps the invitation to create a first agent when the account really is empty", () => {
    render(<AgentRoster />);

    expect(screen.getByText(/No agents yet/i)).toBeInTheDocument();
    expect(screen.queryByTestId("agent-roster-signed-out")).not.toBeInTheDocument();
    expect(screen.getByTestId("roster-new-agent")).toBeEnabled();
  });

  it("shows neither empty state once there are agents", () => {
    roster = [{ agentId: "alpha", status: "SLEEPING" }];
    render(<AgentRoster />);

    expect(screen.getByTestId("agent-card")).toBeInTheDocument();
    expect(screen.queryByText(/No agents yet/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("agent-roster-signed-out")).not.toBeInTheDocument();
  });
});

describe("AgentRoster when the venue rejected the account (#220)", () => {
  it("locks creation instead of offering a button the venue will refuse", () => {
    const { useAuthStore } = jest.requireActual("@/hooks/use-auth");
    const { reportVenueAuthHealth, useVenueAuthHealth } = jest.requireActual("@/hooks/use-venue-auth-health");
    const account = { type: "keypair", did: "did:key:z6MkUser", privateKeyHex: "00".repeat(32) };
    useAuthStore.setState({ authMap: { "venue-1": account } });
    reportVenueAuthHealth("venue-1", account, { state: "rejected", detail: "403", status: 403 });

    render(<AgentRoster />);

    const button = screen.getByTestId("roster-new-agent");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Account not admitted");

    useAuthStore.setState({ authMap: {} });
    useVenueAuthHealth.setState({ byVenue: {} });
  });
});

describe("AgentRoster waiting on a person (#364)", () => {
  it("leads with a Waiting on you group, whatever the agent's lifecycle status", () => {
    roster = [
      { agentId: "alpha", status: "RUNNING" },
      { agentId: "blocked", status: "SLEEPING", awaiting: { input: 1, auth: 0 } },
    ];
    render(<AgentRoster />);

    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent ?? "");
    expect(headings[0]).toMatch(/Waiting on you/);
    expect(headings[1]).toMatch(/Running/);
    // The blocked agent isn't listed twice, and isn't under Sleeping.
    expect(screen.getAllByTestId("agent-card").map((c) => c.textContent)).toEqual(["blocked", "alpha"]);
    expect(headings.some((h) => /Sleeping/.test(h))).toBe(false);
  });

  it("shows no such group when nothing is waiting, or the venue doesn't say", () => {
    roster = [
      { agentId: "alpha", status: "SLEEPING", awaiting: { input: 0, auth: 0 } },
      { agentId: "beta", status: "SLEEPING" },
    ];
    render(<AgentRoster />);
    expect(screen.queryByText(/Waiting on you/)).not.toBeInTheDocument();
  });
});

describe("AgentRoster when listing agents failed (#576)", () => {
  it("shows the error without claiming the account has no agents", () => {
    rosterError = "agent store unavailable";
    render(<AgentRoster />);

    expect(screen.getByTestId("error-display")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-roster-empty")).not.toBeInTheDocument();
  });

  it("still explains the signed-out state, which holds whatever the read said", () => {
    authenticated = false;
    rosterError = "Unauthorized";
    render(<AgentRoster />);

    expect(screen.getByTestId("agent-roster-signed-out")).toBeInTheDocument();
  });
});
