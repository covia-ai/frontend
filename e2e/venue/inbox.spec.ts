import type { Page } from "@playwright/test";
import { expect, jobOps, test, type TestUser } from "../fixtures/real-venue";

// Requests come from two places: the user asking themselves through
// hitl:request (its Job waits in INPUT_REQUIRED until answered), and an agent
// on the venue's test transition v/test/ops/askhuman, which asks its owner
// "What next?" on its first task and finishes that task with the answer. No
// model key is needed for either.

const cards = (page: Page) => page.getByTestId("hitl-request");
const card = (page: Page, title: string) => cards(page).filter({ hasText: title });

/** Raise a request to the user themselves; returns the requester's Job id. */
async function ask(user: TestUser, title: string, asks: Record<string, unknown>[]) {
  return (await user.api.operations.invoke("v/ops/hitl/request", { title, asks })).id;
}

/** The user's inbox records, as the venue holds them. */
async function inbox(user: TestUser): Promise<Record<string, { status: string; title: string }>> {
  const read = await user.api.workspace.read("h");
  return (read.exists ? read.value : {}) as Record<string, { status: string; title: string }>;
}

async function openCount(user: TestUser) {
  return Object.values(await inbox(user)).filter((r) => r.status === "open").length;
}

async function jobStatus(user: TestUser, id: string) {
  return (await user.api.jobs.get(id)).metadata;
}

test.describe("real venue: inbox", () => {
  test("an agent's question reaches the roster and the inbox, and the answer finishes its task", async ({ page, signIn, user }) => {
    await user.api.agents.create({
      agentId: "asker",
      config: {
        operation: "v/test/ops/askhuman",
        acceptTasks: true,
        // Just enough authority to ask its owner.
        caps: [{ with: `${user.did}/v/ops/hitl/request`, can: "invoke" }],
      },
    });
    const task = await user.api.agents.request("asker", { task: "decide" }, false);
    await expect.poll(() => openCount(user)).toBe(1);
    await signIn();

    // The roster leads with the agent, waiting on its owner.
    await page.goto("/agents");
    const agentCard = page.getByTestId("agent-card").filter({ hasText: "asker" });
    await expect(agentCard.getByTestId("roster-awaiting")).toBeVisible();
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("1");

    // Its Respond link opens the inbox narrowed to that agent's requests.
    await agentCard.getByTestId("roster-awaiting").click();
    await expect(page).toHaveURL(/\/inbox\?agent=asker$/);
    await expect(page.getByTestId("hitl-agent-filter")).toContainText("asker");
    await expect(cards(page)).toHaveCount(1);
    const request = card(page, "Need a decision");
    // A typed answer is given through the form.
    await request.getByTestId("hitl-respond-toggle").click();
    await request.getByPlaceholder("Your answer…").fill("ship-it-e2e");
    await request.getByTestId("hitl-submit").click();

    // The agent's task completes with the answer, and nothing waits any more.
    await expect.poll(async () => (await jobStatus(user, task.id)).status).toBe("COMPLETE");
    expect(JSON.stringify((await jobStatus(user, task.id)).output)).toContain("ship-it-e2e");
    await expect(request.getByTestId("hitl-result")).toContainText("ship-it-e2e");
    await expect(page.getByTestId("hitl-topbar-indicator")).toHaveCount(0);
    await expect.poll(async () => (await user.api.agents.info("asker")).awaiting).toMatchObject({ input: 0 });
  });

  test("approving from the card completes the requester's job with the answer", async ({ page, signIn, user }) => {
    const job = await ask(user, "Approve the deploy", [
      { id: "ok", type: "approval", prompt: "Ship it?", required: true },
    ]);
    await expect.poll(() => openCount(user)).toBe(1);
    await signIn();
    await page.goto("/inbox");

    await card(page, "Approve the deploy").getByTestId("hitl-quick-answer").filter({ hasText: "Approve" }).click();

    await expect.poll(async () => (await jobStatus(user, job)).status).toBe("COMPLETE");
    expect((await jobStatus(user, job)).output).toMatchObject({ outcome: "answer", answers: { ok: true } });
    await expect.poll(async () => Object.values(await inbox(user))[0].status).toBe("answered");
  });

  test("rejecting with a comment fails the requester's job with that reason", async ({ page, signIn, user }) => {
    const job = await ask(user, "Release notes review", [
      { id: "ok", type: "approval", prompt: "Publish them?", required: true },
      { id: "notes", type: "text", prompt: "Anything to add?" },
    ]);
    await expect.poll(() => openCount(user)).toBe(1);
    await signIn();
    await page.goto("/inbox");

    const request = card(page, "Release notes review");
    await request.getByTestId("hitl-respond-toggle").click();
    await request.getByPlaceholder(/the reason the requester sees/).fill("not this week e2e");
    await request.getByTestId("hitl-reject").click();

    await expect.poll(async () => (await jobStatus(user, job)).status).toBe("FAILED");
    expect(String((await jobStatus(user, job)).error)).toContain("not this week e2e");
    await expect.poll(async () => Object.values(await inbox(user))[0].status).toBe("rejected");
    await expect(request.getByTestId("hitl-result")).toContainText("Rejected");
  });

  test("answers several asks through the form, as the venue then records them", async ({ page, signIn, user }) => {
    const job = await ask(user, "Pick the rollout", [
      { id: "env", type: "choice", prompt: "Where?", options: [{ id: "eu", label: "EU" }, { id: "us", label: "US" }] },
      { id: "tags", type: "checkboxes", prompt: "Tag it", options: [{ id: "web", label: "Web" }, { id: "api", label: "API" }] },
    ]);
    await expect.poll(() => openCount(user)).toBe(1);
    await signIn();
    await page.goto("/inbox");

    const request = card(page, "Pick the rollout");
    await request.getByTestId("hitl-respond-toggle").click();
    await request.getByTestId("hitl-ask-option").filter({ hasText: "US" }).click();
    await request.getByTestId("hitl-ask-option").filter({ hasText: "Web" }).click();
    await request.getByTestId("hitl-ask-option").filter({ hasText: "API" }).click();
    await request.getByTestId("hitl-submit").click();

    await expect.poll(async () => (await jobStatus(user, job)).status).toBe("COMPLETE");
    expect((await jobStatus(user, job)).output).toMatchObject({ answers: { env: "us", tags: ["web", "api"] } });
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing the inbox creates no jobs on the venue", async ({ page, signIn, user }) => {
    await ask(user, "Approve the deploy", [{ id: "ok", type: "approval", prompt: "Ship it?" }]);
    await expect.poll(() => openCount(user)).toBe(1);
    const before = await jobOps(user);
    await signIn();

    await page.goto("/inbox");
    await expect(cards(page)).toHaveCount(1);
    await page.getByTestId("hitl-refresh").click();
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("1");
    await page.goto("/operations");
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("1");

    expect(await jobOps(user)).toEqual(before);
  });
});
