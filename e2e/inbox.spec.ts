import type { Page } from "@playwright/test";
import { expect, hitlRequest, operationMeta, problem, test } from "./fixtures/mock-venue";

// Request ids as the venue keys them in h/.
const DEPLOY = "0xab00000000000000000000000000d001";
const NOTES = "0xab00000000000000000000000000d002";
const REGION = "0xab00000000000000000000000000d003";
const OLD = "0xab00000000000000000000000000d004";

const approve = hitlRequest(DEPLOY, "Approve the deploy 7f3a", [
  { id: "ok", type: "approval", prompt: "Ship it?", required: true },
], { description: "Ships v2 to prod", agent: "release-bot" });

const form = hitlRequest(NOTES, "Release notes review", [
  { id: "ok", type: "approval", prompt: "Publish them?", required: true },
  { id: "notes", type: "text", prompt: "Anything to add?" },
  { id: "tags", type: "checkboxes", prompt: "Tag it", options: [{ id: "web", label: "Web" }, { id: "api", label: "API" }] },
], { created: Date.now() - 120_000 });

const choice = hitlRequest(REGION, "Pick a region", [
  { id: "env", type: "choice", prompt: "Where?", options: [{ id: "eu", label: "EU" }, { id: "us", label: "US" }] },
], { created: Date.now() - 180_000, agent: "infra-bot" });

const answered = hitlRequest(OLD, "Old question", [
  { id: "ok", type: "approval", prompt: "Was it fine?" },
], { status: "answered", created: Date.now() - 86_400_000, response: { outcome: "answer", answers: { ok: true } } });

/** The inbox and the catalog entry the page answers through. */
function inbox(...requests: Record<string, unknown>[]) {
  return {
    h: Object.fromEntries(requests.map((r) => [r.id as string, r])),
    "v/ops/hitl/respond": operationMeta("HITL Respond", "hitl:respond"),
  };
}

const cards = (page: Page) => page.getByTestId("hitl-request");
const card = (page: Page, title: string) => cards(page).filter({ hasText: title });
/** What the page sent to hitl:respond. */
const responses = (venue: { invocations(): { body: unknown }[] }) =>
  venue.invocations().map((r) => r.body as { operation: string; input: Record<string, unknown> });

test.describe("inbox", () => {
  test("signed out, asks you to sign in", async ({ page, venue }) => {
    void venue;
    await page.goto("/inbox");

    await expect(page.getByText("Sign in to view requests awaiting your decision.")).toBeVisible();
  });

  test("with nothing in it, says nothing is waiting", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/inbox");

    await expect(page.getByText("Nothing waiting on you")).toBeVisible();
  });

  test("lists requests newest first, with an answered one's decision", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(answered, choice, form, approve));
    await page.goto("/inbox");

    await expect(cards(page)).toHaveCount(4);
    await expect(cards(page).first()).toContainText("Approve the deploy 7f3a");
    await expect(cards(page).last()).toContainText("Old question");
    await expect(card(page, "Old question").getByTestId("hitl-result-answer")).toBeVisible();
    await expect(page.getByText("Showing 4 of 4")).toBeVisible();
  });

  test("the top bar counts open requests and links to the inbox", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve, choice, answered));
    await page.goto("/operations");

    const indicator = page.getByTestId("hitl-topbar-indicator");
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("2");
    await indicator.click();
    await expect(page).toHaveURL(/\/inbox$/);
  });

  test("search narrows the requests", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve, form, choice));
    await page.goto("/inbox");
    await expect(cards(page)).toHaveCount(3);

    await page.getByRole("textbox", { name: "Search Inbox requests" }).fill("region");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toContainText("Pick a region");
  });

  test("an agent link shows only that agent's open requests, until dismissed", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve, form, choice));
    await page.goto("/inbox?agent=release-bot");

    await expect(page.getByTestId("hitl-agent-filter")).toContainText("release-bot");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toContainText("Approve the deploy 7f3a");

    await page.getByRole("button", { name: "Show requests from every agent" }).click();
    await expect(cards(page)).toHaveCount(3);
  });

  test("a failed read shows the error, not an empty inbox", async ({ page, venue }) => {
    await venue.signIn();
    venue.on("GET", "/api/v1/values/read", () => problem(403, "inbox not readable 7f3a"));
    await page.goto("/inbox");

    await expect(page.getByTestId("hitl-error")).toContainText("inbox not readable 7f3a");
    await expect(page.getByText("Nothing waiting on you")).toHaveCount(0);
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("loading the inbox and its count creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve, form, answered));
    await page.goto("/inbox");
    await expect(cards(page)).toHaveCount(3);
    await page.getByTestId("hitl-refresh").click();
    await expect(cards(page)).toHaveCount(3);
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("2");

    expect(venue.invocations()).toEqual([]);
  });
});

test.describe("answering requests", () => {
  test("approves a single yes/no request from its card", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve));
    await page.goto("/inbox");
    await expect(page.getByTestId("hitl-topbar-count")).toHaveText("1");

    await card(page, "Approve the deploy").getByTestId("hitl-quick-answer").filter({ hasText: "Approve" }).click();

    await expect.poll(() => responses(venue).length).toBe(1);
    expect(responses(venue)[0]).toMatchObject({
      operation: "v/ops/hitl/respond",
      input: { id: DEPLOY, outcome: "answer", answers: { ok: true } },
    });
    // The answered card stays in view, showing the decision, and the top bar
    // stops counting it without waiting for its poll.
    await expect(card(page, "Approve the deploy").getByTestId("hitl-result")).toBeVisible();
    await expect(page.getByTestId("hitl-topbar-indicator")).toHaveCount(0);
  });

  test("picks an option of a single choice request from its card", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(choice));
    await page.goto("/inbox");

    await card(page, "Pick a region").getByTestId("hitl-quick-answer").filter({ hasText: "EU" }).click();

    await expect.poll(() => responses(venue).length).toBe(1);
    expect(responses(venue)[0].input).toMatchObject({ id: REGION, outcome: "answer", answers: { env: "eu" } });
  });

  test("rejects a request from its card", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve));
    await page.goto("/inbox");

    await card(page, "Approve the deploy").getByTestId("hitl-reject").click();

    await expect.poll(() => responses(venue).length).toBe(1);
    expect(responses(venue)[0].input).toMatchObject({ id: DEPLOY, outcome: "reject" });
    await expect(card(page, "Approve the deploy").getByTestId("hitl-result")).toContainText("Rejected");
  });

  test("answers several asks through the form, with a comment", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(form));
    await page.goto("/inbox");

    const request = card(page, "Release notes review");
    await request.getByTestId("hitl-respond-toggle").click();
    await request.getByTestId("hitl-ask-option").filter({ hasText: "Yes" }).click();
    await request.getByPlaceholder("Your answer…").fill("ship the changelog too");
    await request.getByTestId("hitl-ask-option").filter({ hasText: "API" }).click();
    await request.getByPlaceholder(/the reason the requester sees/).fill("thanks 7f3a");
    await request.getByTestId("hitl-submit").click();

    await expect.poll(() => responses(venue).length).toBe(1);
    expect(responses(venue)[0].input).toEqual({
      id: NOTES,
      outcome: "answer",
      answers: { ok: true, notes: "ship the changelog too", tags: ["api"] },
      comment: "thanks 7f3a",
    });
    await expect(request.getByTestId("hitl-result")).toContainText("thanks 7f3a");
  });

  test("won't send an answer that leaves a required ask unanswered", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(form));
    await page.goto("/inbox");

    const request = card(page, "Release notes review");
    await request.getByTestId("hitl-respond-toggle").click();
    await request.getByPlaceholder("Your answer…").fill("no approval given");
    await request.getByTestId("hitl-submit").click();

    await expect(page.getByText("Some required asks are unanswered").first()).toBeVisible();
    expect(responses(venue)).toEqual([]);
  });

  test("a deep link opens that request's form", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve, form));
    await page.goto(`/inbox?requestId=${NOTES}`);

    await expect(card(page, "Release notes review").getByTestId("hitl-submit")).toBeVisible();
    await expect(card(page, "Approve the deploy").getByTestId("hitl-submit")).toHaveCount(0);
  });

  test("a venue refusal is shown and the request stays open", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(inbox(approve));
    venue.on("POST", "/api/v1/invoke", () => problem(400, "request already resolved 7f3a"));
    await page.goto("/inbox");

    await card(page, "Approve the deploy").getByTestId("hitl-quick-answer").filter({ hasText: "Approve" }).click();

    await expect(page.getByText(/request already resolved 7f3a/).first()).toBeVisible();
    await expect(card(page, "Approve the deploy").getByTestId("hitl-quick-answer").first()).toBeEnabled();
  });
});
