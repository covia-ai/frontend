import type { Page } from "@playwright/test";
import { expect, jobIds, jobOps, test, type TestUser } from "../fixtures/real-venue";

// Jobs are made through the SDK, outside the UI, from the venue's test
// operations: echo (completes), error (fails), never (stays PENDING until
// cancelled) and delay (completes after a pause).

const bare = (id: string) => id.replace(/^0x/, "");

async function status(user: TestUser, id: string) {
  return (await user.api.jobs.get(id)).metadata.status;
}

/** Start a job without waiting for it, returning its id. */
async function start(user: TestUser, op: string, input: Record<string, unknown> = {}) {
  return (await user.api.operations.invoke(op, input)).id;
}

/** Run a job to its end, whatever that is. */
async function runToEnd(user: TestUser, op: string, input: Record<string, unknown> = {}) {
  await user.api.operations.run(op, input).catch(() => undefined);
}

const tile = (page: Page, label: string) => page.getByTestId("stat-tile").filter({ hasText: label });
const rows = (page: Page) => page.getByRole("button", { name: /^Open job / });

test.describe("real venue: jobs history", () => {
  test("lists the user's jobs with the venue's statuses and counts them", async ({ page, signIn, user }) => {
    await runToEnd(user, "v/test/ops/echo", { n: 1 });
    await runToEnd(user, "v/test/ops/echo", { n: 2 });
    await runToEnd(user, "v/test/ops/error");
    await signIn();
    await page.goto("/jobs");

    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).filter({ hasText: "Fail Operation" }).getByText("FAILED")).toBeVisible();
    await expect(rows(page).filter({ hasText: "Echo Operation" })).toHaveCount(2);
    await expect(tile(page, "Total Jobs")).toContainText("3");
    await expect(tile(page, "Success Rate")).toContainText("67%");
    await expect(tile(page, "Failures")).toContainText("1");
  });

  test("a running job's row turns COMPLETE without a reload", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/jobs");
    await expect(page.getByRole("cell", { name: "No jobs found" })).toBeVisible();

    const id = await start(user, "v/test/ops/delay", { operation: "v/test/ops/echo", delay: 4_000, input: {} });
    await page.reload();
    const row = rows(page).filter({ hasText: bare(id).slice(-4) });
    await expect(row.getByText(/PENDING|STARTED/)).toBeVisible();

    await expect(row.getByText("COMPLETE")).toBeVisible({ timeout: 20_000 });
    expect(await status(user, id)).toBe("COMPLETE");
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing jobs creates no jobs on the venue", async ({ page, signIn, user }) => {
    await runToEnd(user, "v/test/ops/echo");
    const before = await jobOps(user);
    const [id] = await jobIds(user);
    await signIn();

    await page.goto("/jobs");
    await rows(page).click();
    await expect(page.getByText("Job detail")).toBeVisible();
    await page.goto(`/job/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Echo Operation" })).toBeVisible();
    await page.goto("/jobs?tab=scheduled");
    await expect(page.getByTestId("jobs-tab-scheduled")).toHaveAttribute("aria-selected", "true");

    expect(await jobOps(user)).toEqual(before);
  });
});

test.describe("real venue: job actions", () => {
  test("cancelling a running job from its row cancels it on the venue", async ({ page, signIn, user }) => {
    const id = await start(user, "v/test/ops/never");
    await signIn();
    await page.goto("/jobs");

    await page.getByTestId(`job-actions-${id}`).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: "Cancel job" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel job" }).click();

    await expect.poll(() => status(user, id)).toBe("CANCELLED");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(rows(page).getByText("CANCELLED")).toBeVisible();
  });

  test("re-run starts a new job with the same input", async ({ page, signIn, user }) => {
    await runToEnd(user, "v/test/ops/echo", { greeting: "again" });
    const [first] = await jobIds(user);
    await signIn();
    await page.goto("/jobs");

    await page.getByTestId(`job-actions-0x${bare(first)}`).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: "Re-run" }).click();

    await expect.poll(async () => (await jobIds(user)).length).toBe(2);
    const second = (await jobIds(user)).find((id) => bare(id) !== bare(first))!;
    const rerun = (await user.api.jobs.get(second)).metadata;
    expect(rerun).toMatchObject({ op: "v/test/ops/echo", input: { greeting: "again" } });
    await expect(rows(page)).toHaveCount(2);
  });

  test("a failed job's page shows the venue's error", async ({ page, signIn, user }) => {
    await runToEnd(user, "v/test/ops/error");
    const [id] = await jobIds(user);
    const { error } = (await user.api.jobs.get(id)).metadata;
    await signIn();
    await page.goto(`/job/${id}`);

    await expect(page.getByRole("heading", { level: 1, name: "Fail Operation" })).toBeVisible();
    const display = page.getByTestId("error-display");
    await display.getByTestId("error-detail-toggle").click();
    await expect(display).toContainText(String(error));
  });

  test("deleting a job from its page removes it from the venue", async ({ page, signIn, user }) => {
    await runToEnd(user, "v/test/ops/echo", { keep: false });
    const [id] = await jobIds(user);
    await signIn();
    await page.goto(`/job/${id}`);

    await page.getByRole("button", { name: "delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => jobIds(user)).toEqual([]);
    await expect(page).toHaveURL(/\/jobs$/);
  });
});

test.describe("real venue: scheduled jobs", () => {
  async function schedule(user: TestUser, description: string) {
    await user.api.operations.run("v/ops/scheduler/schedule", {
      operation: "v/test/ops/echo",
      input: { from: "schedule" },
      time: Date.now() + 3_600_000,
      description,
    });
  }

  async function scheduleCount(user: TestUser) {
    const headers: Record<string, string> = {};
    await user.api.auth.apply(headers, user.api.venueId);
    const response = await fetch(`${user.api.baseUrl}/api/v1/schedules`, { headers });
    return ((await response.json()) as { events: unknown[] }).events.length;
  }

  test("the Scheduled tab lists a pending event, and cancelling removes it", async ({ page, signIn, user }) => {
    await schedule(user, "e2e nightly digest");
    expect(await scheduleCount(user)).toBe(1);
    await signIn();
    await page.goto("/jobs?tab=scheduled");

    await expect(page.getByTestId("schedule-description")).toContainText("e2e nightly digest");
    await page.getByRole("button", { name: "cancel" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => scheduleCount(user)).toBe(0);
    await expect(page.getByTestId("schedule-description")).toHaveCount(0);
  });
});
