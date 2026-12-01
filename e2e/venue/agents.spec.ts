import { expect, createAgent, jobOps, test, type TestUser } from "../fixtures/real-venue";

// Agents run on the venue's test LLM (TEST_AGENT_CONFIG), which answers each
// turn with the user's last message: no model credentials, a known reply.

const marker = () => `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Every message the venue holds across the agent's sessions, as JSON text. */
async function sessionText(user: TestUser, agentId: string): Promise<string> {
  const page = await user.api.agents.listSessions(agentId);
  return JSON.stringify(page.items);
}

async function agentStatus(user: TestUser, agentId: string) {
  return (await user.api.agents.info(agentId)).status;
}

test.describe("real venue: agents roster", () => {
  test("signed out, the roster asks you to sign in and can't create", async ({ page }) => {
    await page.goto("/agents");

    await expect(page.getByTestId("agent-roster-signed-out")).toBeVisible();
    await expect(page.getByTestId("roster-new-agent")).toBeDisabled();
  });

  test("lists the user's agents from the venue, and search narrows them", async ({ page, signIn, user }) => {
    await createAgent(user, "alpha-scout", { systemPrompt: "Scouts the alpha quadrant" });
    await createAgent(user, "beta-writer", { systemPrompt: "Writes beta release notes" });
    await signIn();
    await page.goto("/agents");

    const cards = page.getByTestId("agent-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.filter({ hasText: "alpha-scout" })).toContainText("Scouts the alpha quadrant");
    await expect(page.getByTestId("agent-roster-stats")).toContainText("2");

    await page.getByPlaceholder("Search agents by name, model or skill…").fill("beta");
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("beta-writer");
  });

  test("a card opens the agent's profile", async ({ page, signIn, user }) => {
    await createAgent(user, "profile-target", { systemPrompt: "Profile target brief" });
    await signIn();
    await page.goto("/agents");

    await page.getByTestId("agent-card").filter({ hasText: "profile-target" }).getByTestId("roster-open").click();

    await expect(page).toHaveURL(/\/agents\/agent\/profile-target$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Conversations" })).toBeVisible();
  });

  test("an agent the user doesn't have shows as not found", async ({ page, signIn }) => {
    await signIn();
    await page.goto("/agents/agent/no-such-agent");

    await expect(page.getByTestId("agent-detail-empty")).toBeVisible();
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing agents creates no jobs on the venue", async ({ page, signIn, user }) => {
    await createAgent(user, "quiet-agent");
    // Creating the agent was itself a job (agent:create); only what the
    // browsing adds counts.
    const before = await jobOps(user);
    await signIn();

    await page.goto("/agents");
    await expect(page.getByTestId("agent-card")).toHaveCount(1);
    await page.goto("/agents/agent/quiet-agent");
    for (const tab of ["Timeline", "Context", "Settings", "Conversations"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    }
    await page.goto("/agents/create");
    await expect(page.getByTestId("custom-agent-trigger")).toBeVisible();

    expect(await jobOps(user)).toEqual(before);
  });
});

test.describe("real venue: creating and talking to agents", () => {
  test("the create form makes the agent on the venue and opens its chat", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/agents/create");

    await page.getByTestId("custom-agent-trigger").click();
    await page.getByTestId("agent-name").fill("E2E Helper");
    await page.getByTestId("agent-system-prompt").fill("Helps the end-to-end tests");
    await page.getByTestId("agent-provider-select").click();
    await page.getByRole("option", { name: "Custom operation…" }).click();
    await page.getByTestId("custom-provider-operation").fill("v/test/ops/llm");
    await page.getByTestId("create-agent").click();

    await expect(page).toHaveURL(/\/agents\/chat\?agentId=e2e-helper$/);
    const info = await user.api.agents.info("e2e-helper");
    expect(info.config).toMatchObject({
      operation: "v/ops/llmagent/chat",
      llmOperation: "v/test/ops/llm",
      systemPrompt: "Helps the end-to-end tests",
      acceptTasks: true,
    });
  });

  test("a message in the chat page reaches the agent and its reply shows", async ({ page, signIn, user }) => {
    await createAgent(user, "chatty");
    await signIn();
    const text = marker();
    await page.goto("/agents/chat?agentId=chatty");

    const composer = page.getByTestId("clean-composer-input");
    await composer.fill(text);
    await composer.press("Enter");

    // The test LLM replies with the message, so a reply exists once the
    // transcript offers to copy one.
    await expect(page.getByRole("button", { name: "Copy reply" })).toHaveCount(1);
    await expect(page.getByTestId("agent-transcript")).toContainText(text);
    await expect.poll(() => sessionText(user, "chatty")).toContain(text);
  });

  test("the profile's Conversations tab sends and shows the reply", async ({ page, signIn, user }) => {
    await createAgent(user, "profile-chat");
    await signIn();
    const text = marker();
    await page.goto("/agents/agent/profile-chat");

    await page.getByTestId("composer-input").fill(text);
    await page.getByTestId("composer-send").click();

    await expect(page.getByRole("button", { name: "Copy reply" })).toHaveCount(1);
    await expect(page.getByTestId("agent-transcript")).toContainText(text);
    // The first message started a session, which the venue now lists.
    await expect.poll(async () => (await user.api.agents.listSessions("profile-chat")).items.length).toBe(1);
    await expect(page.getByTestId("new-session")).toBeEnabled();
  });
});

test.describe("real venue: agent lifecycle", () => {
  test("suspending with a reason stops sends; resuming restores them", async ({ page, signIn, user }) => {
    await createAgent(user, "pausable");
    await signIn();
    await page.goto("/agents/agent/pausable");

    await page.getByTestId("suspend-agent-trigger").click();
    await page.getByTestId("suspend-agent-reason").fill("e2e maintenance window");
    await page.getByTestId("suspend-agent-confirm").click();

    await expect.poll(() => agentStatus(user, "pausable")).toBe("SUSPENDED");
    await expect(page.getByText("e2e maintenance window").first()).toBeVisible();
    await expect(page.getByTestId("composer-input")).toBeDisabled();

    await page.getByRole("button", { name: "Resume" }).click();
    await expect.poll(() => agentStatus(user, "pausable")).not.toBe("SUSPENDED");
    await expect(page.getByTestId("composer-input")).toBeEnabled();
  });

  test("suspend and resume from the roster card", async ({ page, signIn, user }) => {
    await createAgent(user, "card-pausable");
    await signIn();
    await page.goto("/agents");
    const card = page.getByTestId("agent-card").filter({ hasText: "card-pausable" });

    await card.getByRole("button", { name: "Agent actions" }).click();
    await page.getByRole("menuitem", { name: "Suspend" }).click();
    await expect.poll(() => agentStatus(user, "card-pausable")).toBe("SUSPENDED");
    // The action stays on the roster (the menu once also opened the profile),
    // and the card moves to the Suspended group.
    await expect(page).toHaveURL(/\/agents$/);
    await expect(page.getByRole("heading", { name: /Suspended/ })).toBeVisible();

    await card.getByRole("button", { name: "Agent actions" }).click();
    await page.getByRole("menuitem", { name: "Resume" }).click();
    await expect.poll(() => agentStatus(user, "card-pausable")).not.toBe("SUSPENDED");
  });

  test("terminate keeps the record; remove permanently deletes it", async ({ page, signIn, user }) => {
    await createAgent(user, "short-lived");
    await createAgent(user, "gone-for-good");
    await signIn();
    await page.goto("/agents");
    const cards = page.getByTestId("agent-card");

    await cards.filter({ hasText: "short-lived" }).getByTestId("delete-agent-trigger").click();
    await page.getByTestId("delete-agent-terminate").click();
    await expect.poll(() => agentStatus(user, "short-lived")).toBe("TERMINATED");
    await expect(page.getByRole("heading", { name: /Terminated/ })).toBeVisible();

    await cards.filter({ hasText: "gone-for-good" }).getByTestId("delete-agent-trigger").click();
    await page.getByTestId("delete-agent-remove-step").click();
    await page.getByTestId("delete-agent-confirm-remove").click();
    await expect
      .poll(async () => (await user.api.agents.list(true)).agents.map((a) => a.agentId))
      .not.toContain("gone-for-good");
    await expect(cards.filter({ hasText: "gone-for-good" })).toHaveCount(0);
  });
});
