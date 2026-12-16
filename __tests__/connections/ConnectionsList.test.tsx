import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { useConnectionCount } from "@/hooks/use-connection-count";
import { ConnectionsList } from "@/components/ConnectionsList";
import { CONNECTIONS, connectionSecrets } from "@/config/connections";
import { VERIFY_FIXTURES } from "./connection-fixtures";

let mockAuthenticated = true;
jest.mock("@/hooks/use-auth", () => ({
  ...require("@test/use-auth").authMock,
  useIsAuthenticated: () => mockAuthenticated,
}));

const mockRevalidate = jest.fn();
let mockVenue: any;
jest.mock("@/hooks/use-authenticated-venue", () => ({
  ...require("@test/use-authenticated-venue").venueMock,
  useAuthenticatedVenue: () => mockVenue,
  revalidateVenueOnFailure: (...args: unknown[]) => mockRevalidate(...args),
}));

jest.mock("@/lib/notify", () => require("@test/notify").notifyMock);
import { notifyMock } from "@test/notify";
const mockNotifyError = notifyMock.notifyError;
const mockNotifySuccess = notifyMock.notifySuccess;

function makeVenue(secretNames: string[]) {
  const names = new Set(secretNames);
  return {
    baseUrl: "https://venue.example",
    secrets: {
      list: jest.fn(async () => [...names]),
      set: jest.fn(async (name: string) => { names.add(name); }),
      delete: jest.fn(async (name: string) => { names.delete(name); }),
    },
    operations: {
      run: jest.fn(),
    },
  };
}

// This was the slowest suite by far (45 s on CI) for two reasons, both fixed
// here: every action waited out userEvent's default inter-action delay, and
// typing a field a key at a time re-rendered the 15-card catalogue per
// character. No test here is about timing or per-keystroke behaviour.
type User = ReturnType<typeof userEvent.setup>;
const setupUser = (): User => userEvent.setup({ delay: null });

// jsdom lays out nothing (every element reports a 0,0,0,0 rect), so
// userEvent's coordinate-based hit-testing is unreliable across the 15
// near-identical, stacked "Connect" buttons the unfiltered catalogue
// renders. Searching down to the one target service first — same as a real
// user would to find it — sidesteps the ambiguity entirely.
async function openConnectDialog(user: User, serviceName: string) {
  await enter(user, screen.getByPlaceholderText(/Search services, or paste a token/), serviceName);
  await user.click(await screen.findByText("Connect"));
}

// Fills a field in one paste, as tokens are entered in real use (the search
// field's placeholder says as much).
async function enter(user: User, field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

describe("ConnectionsList", () => {
  beforeEach(() => {
    mockAuthenticated = true;
    mockRevalidate.mockClear();
    mockNotifyError.mockClear();
    mockNotifySuccess.mockClear();
    mockVenue = makeVenue([]);
  });

  it("shows a sign-in gate instead of the catalogue when signed out", () => {
    mockAuthenticated = false;
    render(<ConnectionsList />);
    expect(screen.getByText(/Sign in to connect services/)).toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();
  });

  it("surfaces an already-connected service in its own section, ahead of the catalogue", async () => {
    mockVenue = makeVenue(["GITHUB_TOKEN"]);
    render(<ConnectionsList />);

    expect(await screen.findByText("Connected · 1")).toBeInTheDocument();
    // GitHub's card shows the Connected badge; Notion (uncatalogued here) does not.
    const githubHeading = screen.getByText("GitHub");
    const githubCard = githubHeading.closest("div.rounded-xl") as HTMLElement;
    expect(githubCard).not.toBeNull();
    expect(within(githubCard).getByText("Connected")).toBeInTheDocument();
  });

  it("shows the read's error and Try again, not every service as not connected, when listing fails", async () => {
    const user = setupUser();
    mockVenue.secrets.list.mockRejectedValueOnce(new Error("Secret store unavailable"));
    render(<ConnectionsList />);

    expect(await screen.findByTestId("connections-load-error")).toBeInTheDocument();
    expect(screen.queryByText("Not connected")).not.toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(mockVenue.secrets.list).toHaveBeenCalledTimes(2);
  });

  it("filters the catalogue by search text", async () => {
    const user = setupUser();
    render(<ConnectionsList />);
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

    await enter(user, screen.getByPlaceholderText(/Search services, or paste a token/), "notion");

    expect(await screen.findByText("1 result")).toBeInTheDocument();
    expect(screen.getByText("Notion")).toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();
  });

  it("auto-detects a service from a pasted token prefix and opens the add dialog on Enter", async () => {
    const user = setupUser();
    render(<ConnectionsList />);
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

    const search = screen.getByPlaceholderText(/Search services, or paste a token/);
    await enter(user, search, "ghp_abcdef123456");

    expect(await screen.findByText(/Looks like/)).toBeInTheDocument();

    await user.keyboard("{Enter}");

    expect(await screen.findByText("Connect GitHub")).toBeInTheDocument();
    // The detected token rides straight into the dialog's input.
    expect(screen.getByPlaceholderText(/github_pat_/)).toHaveValue("ghp_abcdef123456");
  });

  it("verifies the token before saving, then reports success and marks the service connected", async () => {
    const user = setupUser();
    // The http op returns body as a JSON *string* — mirror that so this guards
    // the parse in runVerify (an object here would hide a real 200 regression).
    mockVenue.operations.run.mockResolvedValue({
      status: 200,
      body: '{"login":"octocat"}',
    });
    render(<ConnectionsList />);
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

    await openConnectDialog(user, "github");
    expect(await screen.findByText("Connect GitHub")).toBeInTheDocument();

    await enter(user, screen.getByPlaceholderText(/github_pat_/), "github_pat_abc");
    await user.click(screen.getByRole("button", { name: /Test & connect/ }));

    expect(await screen.findByText("Connected as @octocat")).toBeInTheDocument();
    expect(mockVenue.secrets.set).toHaveBeenCalledWith("GITHUB_TOKEN", "github_pat_abc");
    expect(mockVenue.secrets.delete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(mockNotifySuccess).toHaveBeenCalledWith(
      "GitHub connected",
      expect.objectContaining({ description: expect.stringContaining("github") }),
    );
    await waitFor(() =>
      expect(screen.getAllByText("Connected").length).toBeGreaterThan(0),
    );
  });

  it("deletes the unverifiable token and reports the failure, without marking the service connected", async () => {
    const user = setupUser();
    mockVenue.operations.run.mockResolvedValue({
      status: 401,
      body: '{"message":"Bad credentials"}',
    });
    render(<ConnectionsList />);
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

    await openConnectDialog(user, "github");
    await screen.findByText("Connect GitHub");
    await enter(user, screen.getByPlaceholderText(/github_pat_/), "bad-token");
    await user.click(screen.getByRole("button", { name: /Test & connect/ }));

    expect(
      await screen.findByText(/GitHub rejected the token \(401\): Bad credentials/),
    ).toBeInTheDocument();
    expect(mockVenue.secrets.set).toHaveBeenCalledWith("GITHUB_TOKEN", "bad-token");
    expect(mockVenue.secrets.delete).toHaveBeenCalledWith("GITHUB_TOKEN");
    expect(screen.queryByText("Connected · 1")).not.toBeInTheDocument();
  });

  it("stores the token directly for a service with no live verify, and confirms without testing", async () => {
    const user = setupUser();
    render(<ConnectionsList />);
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

    // Jira has no `verify` in the manifest.
    await openConnectDialog(user, "jira");
    await screen.findByText("Connect Jira");

    await enter(user, screen.getByPlaceholderText(/Basic/), "Basic dGVzdA==");
    await user.click(screen.getByRole("button", { name: "Connect" }));

    expect(await screen.findByText("Saved. Validates on first use.")).toBeInTheDocument();
    expect(mockVenue.operations.run).not.toHaveBeenCalled();
  });

  it("disconnects a connected service after confirming, and clears its Connected state", async () => {
    const user = setupUser();
    mockVenue = makeVenue(["GITHUB_TOKEN"]);
    function SidebarCount() {
      return <output data-testid="badge">{useConnectionCount()}</output>;
    }
    render(<><SidebarCount /><ConnectionsList /></>);
    await screen.findByText("Connected · 1");
    expect(screen.getByTestId("badge")).toHaveTextContent("1");
    expect(mockVenue.secrets.list).toHaveBeenCalledTimes(1);

    // The disconnect trigger is the icon-only trash button on the connected card.
    const githubCard = screen.getByText("GitHub").closest("div.rounded-xl") as HTMLElement;
    await user.click(within(githubCard).getByRole("button", { name: "Disconnect GitHub" }));

    await user.click(await screen.findByRole("button", { name: "Disconnect" }));

    expect(mockVenue.secrets.delete).toHaveBeenCalledWith("GITHUB_TOKEN");
    expect(mockNotifySuccess).toHaveBeenCalledWith("GitHub disconnected");
    await waitFor(() => expect(screen.getByTestId("badge")).toHaveTextContent("0"));
    expect(mockVenue.secrets.list).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByText("Connected · 1")).not.toBeInTheDocument());
  });

  it("drops a pasted credential when changing accounts at the same venue", async () => {
    const user = setupUser();
    const { rerender } = render(<ConnectionsList />);
    const search = screen.getByPlaceholderText(/Search services, or paste a token/);
    await enter(user, search, "github_pat_fixture");
    expect(search).toHaveValue("github_pat_fixture");
    mockVenue = makeVenue([]);
    rerender(<ConnectionsList />);
    expect(screen.getByPlaceholderText(/Search services, or paste a token/)).toHaveValue("");
    await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());
  });

  // Connections and health checks belong to a venue: after a switch, nothing
  // the previous venue said may show under the new one's name, even while the
  // new venue's list is still loading.
  it("shows nothing from the previous venue after a venue switch", async () => {
    const user = setupUser();
    mockVenue = { ...makeVenue(["GITHUB_TOKEN"]), venueId: "did:key:venue-a" };
    mockVenue.operations.run.mockResolvedValue({ status: 401, body: '{"message":"Bad credentials"}' });
    const { rerender } = render(<ConnectionsList />);
    await screen.findByText("Connected · 1");
    const findGithubCard = () => screen.getByText("GitHub").closest("div.rounded-xl") as HTMLElement;
    await user.click(within(findGithubCard()).getByRole("button", { name: "Test GitHub connection" }));
    await waitFor(() => expect(within(findGithubCard()).getByText("Needs attention")).toBeInTheDocument());

    // Venue B holds the same secret name but hasn't answered yet.
    let answerB: (names: string[]) => void = () => {};
    mockVenue = { ...makeVenue([]), venueId: "did:key:venue-b" };
    mockVenue.secrets.list.mockReturnValue(new Promise<string[]>((resolve) => { answerB = resolve; }));
    rerender(<ConnectionsList />);
    expect(screen.queryByText("Connected · 1")).not.toBeInTheDocument();

    answerB(["GITHUB_TOKEN"]);
    await screen.findByText("Connected · 1");
    // B's GitHub card is connected, but A's failed check is not B's.
    expect(within(findGithubCard()).queryByText("Needs attention")).not.toBeInTheDocument();
    expect(within(findGithubCard()).queryByText(/Checked/)).not.toBeInTheDocument();
  });

  describe("per-service health check (frontend#290)", () => {
    it("tests a connected service on demand and reports when it last checked out", async () => {
      const user = setupUser();
      mockVenue = makeVenue(["GITHUB_TOKEN"]);
      mockVenue.operations.run.mockResolvedValue({ status: 200, body: '{"login":"octocat"}' });
      render(<ConnectionsList />);
      await screen.findByText("Connected · 1");

      // Card is a fresh component instance each render (React remounts it on
      // every state change), so a node captured before the click detaches
      // from the live tree once state updates — re-find the card after
      // acting on it rather than reusing a pre-click reference.
      const findGithubCard = () => screen.getByText("GitHub").closest("div.rounded-xl") as HTMLElement;
      expect(within(findGithubCard()).queryByText(/Checked/)).not.toBeInTheDocument();

      await user.click(within(findGithubCard()).getByRole("button", { name: "Test GitHub connection" }));

      expect(mockVenue.operations.run).toHaveBeenCalled();
      await waitFor(() => expect(within(findGithubCard()).getByText(/Checked/)).toBeInTheDocument());
      // Still reports Connected — a successful test doesn't change the badge.
      expect(within(findGithubCard()).getByText("Connected")).toBeInTheDocument();
    });

    it("flips to Needs attention with the reason when the token no longer verifies, and Fix reopens the add dialog", async () => {
      const user = setupUser();
      mockVenue = makeVenue(["GITHUB_TOKEN"]);
      mockVenue.operations.run.mockResolvedValue({
        status: 401,
        body: '{"message":"Bad credentials"}',
      });
      render(<ConnectionsList />);
      await screen.findByText("Connected · 1");

      const findGithubCard = () => screen.getByText("GitHub").closest("div.rounded-xl") as HTMLElement;
      await user.click(within(findGithubCard()).getByRole("button", { name: "Test GitHub connection" }));

      await waitFor(() => expect(within(findGithubCard()).getByText("Needs attention")).toBeInTheDocument());

      await user.click(within(findGithubCard()).getByRole("button", { name: "Fix" }));
      expect(await screen.findByText("Connect GitHub")).toBeInTheDocument();
    });

    it("never runs a health check on page load — on-demand only", async () => {
      mockVenue = makeVenue(["GITHUB_TOKEN"]);
      render(<ConnectionsList />);
      await screen.findByText("Connected · 1");
      expect(mockVenue.operations.run).not.toHaveBeenCalled();
    });

    it("does not remount an unrelated card when another card's health state changes (frontend#344)", async () => {
      const user = setupUser();
      mockVenue = makeVenue(["GITHUB_TOKEN", "NOTION_TOKEN"]);
      mockVenue.operations.run.mockResolvedValue({ status: 200, body: '{"login":"octocat"}' });
      render(<ConnectionsList />);
      await screen.findByText("Connected · 2");

      // A remount replaces the DOM node — capture Notion's card node before
      // touching GitHub's, and assert it's the exact same node afterward.
      const notionCardBefore = screen.getByText("Notion").closest("div.rounded-xl");

      const githubCard = screen.getByText("GitHub").closest("div.rounded-xl") as HTMLElement;
      await user.click(within(githubCard).getByRole("button", { name: "Test GitHub connection" }));
      await waitFor(() => expect(within(githubCard).getByText(/Checked/)).toBeInTheDocument());

      const notionCardAfter = screen.getByText("Notion").closest("div.rounded-xl");
      expect(notionCardAfter).toBe(notionCardBefore);
    });
  });

  // End-to-end connect flow for every connector: open the dialog, paste a
  // token, hit Test & connect, and assert what the user sees — driven from the
  // real catalogue and the shared fixtures, so a new connector is covered the
  // moment it is added.
  describe("connect flow per connector", () => {
    const verifiable = CONNECTIONS.filter((s) => s.verify);

    it.each(verifiable.map((s) => [s.id, s] as const))(
      "%s: a valid token verifies and marks the service connected",
      async (_id, service) => {
        const user = setupUser();
        const fx = VERIFY_FIXTURES[service.id];
        mockVenue.operations.run.mockResolvedValue({ status: 200, body: fx.success });
        render(<ConnectionsList />);
        await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

        await openConnectDialog(user, service.name);
        const dialog = await screen.findByRole("dialog");
        await within(dialog).findByText(`Connect ${service.name}`);
        // Fill every collected value (one for single-secret, N for multi-value).
        for (const f of connectionSecrets(service)) {
          await enter(user, screen.getByPlaceholderText(f.placeholder ?? service.placeholder), `val-${f.name}`);
        }
        await user.click(screen.getByRole("button", { name: /Test & connect/ }));

        // Scoped to the dialog: a generic "Connected" also appears on the card
        // badge once the service is marked connected.
        expect(await within(dialog).findByText(fx.connected)).toBeInTheDocument();
        expect(mockVenue.secrets.set).toHaveBeenCalledWith(service.secretName, `val-${service.secretName}`);
        expect(mockVenue.secrets.delete).not.toHaveBeenCalled();
      },
    );

    it.each(verifiable.map((s) => [s.id, s] as const))(
      "%s: a bad token is rejected and the stored secret is removed",
      async (_id, service) => {
        const user = setupUser();
        const fx = VERIFY_FIXTURES[service.id];
        mockVenue.operations.run.mockResolvedValue({ status: 401, body: fx.failure });
        render(<ConnectionsList />);
        await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

        await openConnectDialog(user, service.name);
        await screen.findByText(`Connect ${service.name}`);
        for (const f of connectionSecrets(service)) {
          await enter(user, screen.getByPlaceholderText(f.placeholder ?? service.placeholder), `val-${f.name}`);
        }
        await user.click(screen.getByRole("button", { name: /Test & connect/ }));

        expect(
          await screen.findByText(new RegExp(`${service.name} rejected the token`)),
        ).toBeInTheDocument();
        expect(mockVenue.secrets.delete).toHaveBeenCalledWith(service.secretName);
      },
    );

    it("jira has no generic verify — it saves and validates on first use", async () => {
      const user = setupUser();
      render(<ConnectionsList />);
      await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

      await openConnectDialog(user, "Jira");
      const dialog = await screen.findByRole("dialog");
      await enter(user, screen.getByPlaceholderText("Basic …"), "Basic abc123");
      await user.click(within(dialog).getByRole("button", { name: "Connect" }));

      expect(await screen.findByText(/Saved\. Validates on first use\./)).toBeInTheDocument();
      expect(mockVenue.secrets.set).toHaveBeenCalledWith("ATLASSIAN_AUTH", "Basic abc123");
      expect(mockVenue.operations.run).not.toHaveBeenCalled();
    });

    it("telegram on a venue without URL-secret support keeps the token and says so", async () => {
      const user = setupUser();
      // The venue can't resolve {s/NAME} yet, so http/get fails building the URI.
      mockVenue.operations.run.mockRejectedValue(
        new Error(
          "HTTP 500: Bad URI syntax: https://api.telegram.org/bot{s/TELEGRAM_BOT_TOKEN}/getMe",
        ),
      );
      render(<ConnectionsList />);
      await waitFor(() => expect(mockVenue.secrets.list).toHaveBeenCalled());

      await openConnectDialog(user, "Telegram");
      await screen.findByText("Connect Telegram");
      await enter(user, screen.getByPlaceholderText("123456789:AA…"), "123:AA-bot");
      await user.click(screen.getByRole("button", { name: /Test & connect/ }));

      expect(await screen.findByText(/verifies once your venue supports URL secrets/)).toBeInTheDocument();
      // The token is kept — this is a venue-capability gap, not a bad token.
      expect(mockVenue.secrets.set).toHaveBeenCalledWith("TELEGRAM_BOT_TOKEN", "123:AA-bot");
      expect(mockVenue.secrets.delete).not.toHaveBeenCalled();
    });
  });
});
