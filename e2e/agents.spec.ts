import { expect, problem, test, TEST_USER_DID, type MockAgent } from "./fixtures/mock-venue";

const TEST_LLM = { operation: "v/ops/llmagent/chat", llmOperation: "v/test/ops/llm" };

// One agent in each state the roster groups by.
const roster: MockAgent[] = [
  { agentId: "idle-scout", status: "SLEEPING", config: { ...TEST_LLM, systemPrompt: "Scouts quietly" } },
  { agentId: "busy-writer", status: "RUNNING", config: TEST_LLM },
  // Asleep, but a job is paused on the user: it leads the roster (covia#557).
  { agentId: "needs-answer", status: "SLEEPING", awaiting: { auth: 0, input: 1 }, config: TEST_LLM },
  {
    agentId: "on-hold",
    status: "SUSPENDED",
    suspension: { ts: Date.now() - 60_000, by: TEST_USER_DID, reason: "budget review 7f3a" },
    config: TEST_LLM,
  },
];

/** The roster's group headings, top to bottom, without their counts. */
async function groupOrder(page: import("@playwright/test").Page) {
  // Group headings carry a "· count"; the command palette's heading doesn't.
  // Compare their text content: CSS renders them in capitals.
  const headings = await page.getByRole("heading", { level: 2 }).filter({ hasText: "·" }).allTextContents();
  return headings.map((h) => h.replace(/\s*·.*$/s, "").trim());
}

test.describe("agents roster", () => {
  test("signed out, it asks you to sign in and offers no create", async ({ page, venue }) => {
    void venue;
    await page.goto("/agents");

    await expect(page.getByTestId("agent-roster-signed-out")).toBeVisible();
    await expect(page.getByTestId("roster-new-agent")).toBeDisabled();
  });

  test("groups agents by status, with agents waiting on you first", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster);
    await page.goto("/agents");

    await expect(page.getByTestId("agent-card")).toHaveCount(4);
    expect(await groupOrder(page)).toEqual(["Waiting on you", "Running", "Sleeping", "Suspended"]);
    await expect(page.getByTestId("roster-awaiting")).toHaveCount(1);
    await expect(
      page.getByTestId("agent-card").filter({ hasText: "needs-answer" }).getByTestId("roster-awaiting"),
    ).toBeVisible();

    const stats = page.getByTestId("agent-roster-stats");
    await expect(stats).toContainText("Agents4");
    await expect(stats).toContainText("Running1");
    await expect(stats).toContainText("Suspended1");
  });

  test("a suspended agent's card shows why it was suspended", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster.filter((a) => a.agentId === "on-hold"));
    await page.goto("/agents");

    await expect(page.getByTestId("roster-suspension")).toContainText("budget review 7f3a");
  });

  test("search matches an agent's instructions as well as its name", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster.filter((a) => a.status !== "RUNNING"));
    await page.goto("/agents");
    await expect(page.getByTestId("agent-card")).toHaveCount(3);

    await page.getByPlaceholder("Search agents by name, model or skill…").fill("quietly");
    await expect(page.getByTestId("agent-card")).toHaveCount(1);
    await expect(page.getByTestId("agent-card")).toContainText("idle-scout");

    await page.getByPlaceholder("Search agents by name, model or skill…").fill("zzz-nothing");
    await expect(page.getByTestId("agent-card")).toHaveCount(0);
    await expect(page.getByText(/No agents match/)).toBeVisible();
  });

  test("shows a venue failure to list agents", async ({ page, venue }) => {
    await venue.signIn();
    venue.on("GET", "/api/v1/agents", () => problem(500, "agent store unavailable 7f3a"));
    await page.goto("/agents");

    await expect(page.getByTestId("error-display")).toBeVisible();
    await page.getByTestId("error-detail-toggle").click();
    await expect(page.getByTestId("error-display")).toContainText("agent store unavailable 7f3a");
    // A failed read says nothing about whether the account has agents (#576).
    await expect(page.getByTestId("agent-roster-empty")).toHaveCount(0);
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("loading the roster and a profile creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster.filter((a) => a.status !== "RUNNING"));
    await page.goto("/agents");
    await expect(page.getByTestId("agent-card")).toHaveCount(3);
    await page.goto("/agents/agent/idle-scout");
    await expect(page.getByRole("tab", { name: "Conversations" })).toBeVisible();

    expect(venue.invocations()).toEqual([]);
  });

  // The card's menu is portalled, and its clicks once bubbled to the card,
  // which opened the profile mid-action.
  test("suspending from a card's menu suspends that agent and stays on the roster", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster.filter((a) => a.agentId === "idle-scout"));
    await page.goto("/agents");

    await page.getByRole("button", { name: "Agent actions" }).click();
    await page.getByRole("menuitem", { name: "Suspend" }).click();

    await expect.poll(() => venue.invocations().length).toBe(1);
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/agent/suspend",
      input: { agentId: "idle-scout" },
    });
    await expect(page).toHaveURL(/\/agents$/);
  });
});

test.describe("agent profile", () => {
  test("shows the agent's status, instructions and suspension", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents(roster.filter((a) => a.agentId === "on-hold"));
    await page.goto("/agents/agent/on-hold");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("budget review 7f3a").first()).toBeVisible();
    await expect(page.getByTestId("composer-input")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  });

  test("an agent the venue doesn't have shows as not found", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAgents([]);
    await page.goto("/agents/agent/no-such-agent");

    await expect(page.getByTestId("agent-detail-empty")).toBeVisible();
  });
});

test.describe("create agent page", () => {
  test("signed out, every way to make an agent is locked", async ({ page, venue }) => {
    void venue;
    await page.goto("/agents/create");

    for (const name of ["Sign in to port", "Sign in to connect", "Sign in to create", "Sign in to clone"]) {
      await expect(page.getByRole("button", { name })).toBeDisabled();
    }
  });
});
