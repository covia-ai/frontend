import type { Page } from "@playwright/test";
import { expect, problem, test, type JobRecord } from "./fixtures/mock-venue";

// Job records as the venue's job index holds them (shape from a 0.13 venue).
// Ids start "0xab" so they can't collide with jobs the mock's invoke creates.
let seq = 0;
function job(status: JobRecord["status"], name: string, op: string, extra: Partial<JobRecord> = {}): JobRecord {
  seq += 1;
  const created = Date.now() - (100 - seq) * 60_000;
  return {
    id: "0xab" + seq.toString(16).padStart(30, "0"),
    status,
    name,
    op,
    adapter: op.split("/")[2],
    input: {},
    created,
    updated: created + 1_500,
    ...extra,
  };
}

const echo = (extra: Partial<JobRecord> = {}) =>
  job("COMPLETE", "Echo Operation", "v/test/ops/echo", { input: { a: 1 }, output: { a: 1 }, ...extra });
const failed = (extra: Partial<JobRecord> = {}) =>
  job("FAILED", "Fail Operation", "v/test/ops/error", { error: "adapter exploded 7f3a", ...extra });

/** A stat tile's value, by its label. */
const tile = (page: Page, label: string) => page.getByTestId("stat-tile").filter({ hasText: label });

/** A job's actions menu button. Rows render twice (desktop table, mobile
 *  cards), one of them hidden, so take the visible one. */
const actions = (page: Page, id: string) => page.getByTestId(`job-actions-${id}`).filter({ visible: true });

/** The history table's job rows. */
const rows = (page: Page) => page.getByRole("button", { name: /^Open job / });

test.describe("jobs history", () => {
  test("with no jobs, says so and counts zero", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/jobs");

    await expect(page.getByRole("cell", { name: "No jobs found" })).toBeVisible();
    await expect(tile(page, "Total Jobs")).toContainText("0");
    await expect(page.getByText("Showing 0 of 0")).toBeVisible();
  });

  test("lists the user's jobs, newest first, with their status", async ({ page, venue }) => {
    await venue.signIn();
    const oldest = echo();
    const middle = failed();
    const newest = job("COMPLETE", "JSON Assoc", "v/ops/json/assoc");
    venue.setJobs([oldest, middle, newest]);
    await page.goto("/jobs");

    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).nth(0)).toContainText("JSON Assoc");
    await expect(rows(page).nth(1)).toContainText("Fail Operation");
    await expect(rows(page).nth(1).getByText("FAILED")).toBeVisible();
    await expect(rows(page).nth(2)).toContainText("Echo Operation");
    await expect(page.getByText("Showing 3 of 3")).toBeVisible();
  });

  test("headline stats give the success rate and failure count", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs([echo(), echo(), failed()]);
    await page.goto("/jobs");

    await expect(tile(page, "Total Jobs")).toContainText("3");
    await expect(tile(page, "Success Rate")).toContainText("67%");
    await expect(tile(page, "Failures")).toContainText("1");
  });

  // CANCELLED is the user's own choice: neither a success nor a failure (#579).
  test("a cancelled job counts as neither a success nor a failure", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs([echo(), failed(), job("CANCELLED", "Never Operation", "v/test/ops/never")]);
    await page.goto("/jobs");

    await expect(tile(page, "Total Jobs")).toContainText("3");
    await expect(tile(page, "Failures")).toContainText("1");
    await expect(tile(page, "Success Rate")).toContainText("50%");
  });

  test("a status deep link shows only jobs in that status", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs([echo(), failed(), echo()]);
    await page.goto("/jobs?status=FAILED");

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Fail Operation");
  });

  test("search narrows the list to matching jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs([echo(), failed(), job("COMPLETE", "JSON Assoc", "v/ops/json/assoc")]);
    await page.goto("/jobs");
    await expect(rows(page)).toHaveCount(3);

    await page.getByTestId("filters-trigger").click();
    const sheet = page.getByTestId("filters-sheet");
    await sheet.getByPlaceholder("Search by id, operation, or name...").fill("assoc");
    await sheet.getByRole("button", { name: "Apply Filters" }).click();

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("JSON Assoc");
  });

  test("loads older jobs ten at a time", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs(Array.from({ length: 12 }, () => echo()));
    await page.goto("/jobs");

    // The first read is the newest ten.
    await expect(rows(page).first()).toBeVisible();
    const firstSlice = venue.requests.find((r) => r.path === "/api/v1/values/slice" && r.search.includes("path=j"));
    expect(new URLSearchParams(firstSlice?.search).get("limit")).toBe("10");

    // Scrolling to the end of the list loads the older jobs.
    await rows(page).last().scrollIntoViewIfNeeded();
    await expect(rows(page)).toHaveCount(12);
    await expect(page.getByText("Showing 12 of 12")).toBeVisible();
    await expect(page.getByText("End of jobs")).toBeVisible();
  });

  test("shows a venue failure to read the job history", async ({ page, venue }) => {
    await venue.signIn();
    venue.setJobs([echo()]);
    venue.on("GET", "/api/v1/values/slice", () => problem(500, "job index unavailable 7f3a"));
    await page.goto("/jobs");

    await expect(page.getByTestId("error-display")).toBeVisible();
    await page.getByTestId("error-detail-toggle").click();
    await expect(page.getByTestId("error-display")).toContainText("job index unavailable 7f3a");
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("loading the history, a job's detail and the schedule creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    const record = echo();
    venue.setJobs([record, failed()]);
    await page.goto("/jobs");
    await expect(rows(page)).toHaveCount(2);
    await rows(page).last().click();
    await expect(page.getByTestId("job-detail-drawer-body")).toBeVisible();
    await page.goto(`/job/${record.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Echo Operation" })).toBeVisible();
    await page.goto("/jobs?tab=scheduled");
    await expect(page.getByTestId("jobs-tab-scheduled")).toHaveAttribute("aria-selected", "true");

    expect(venue.invocations()).toEqual([]);
  });
});

test.describe("job detail", () => {
  test("a row opens the job in a drawer, with its output and a link to the full page", async ({ page, venue }) => {
    await venue.signIn();
    const record = echo({ output: { greeting: "mock-output-7f3a" } });
    venue.setJobs([record]);
    await page.goto("/jobs");

    await rows(page).click();
    const drawer = page.getByTestId("job-detail-drawer-body");
    await expect(drawer.getByText("mock-output-7f3a").first()).toBeVisible();

    await page.getByRole("link", { name: "Open full page" }).click();
    await expect(page).toHaveURL(new RegExp(`/job/${record.id}$`));
    await expect(page.getByText("mock-output-7f3a").first()).toBeVisible();
  });

  test("a failed job's page shows the venue's error", async ({ page, venue }) => {
    await venue.signIn();
    const record = failed();
    venue.setJobs([record]);
    await page.goto(`/job/${record.id}`);

    await expect(page.getByRole("heading", { level: 1, name: "Fail Operation" })).toBeVisible();
    await expect(page.getByText("FAILED").first()).toBeVisible();
    const error = page.getByTestId("error-display");
    await error.getByTestId("error-detail-toggle").click();
    await expect(error).toContainText("adapter exploded 7f3a");
  });

  test("a job the venue doesn't have sends you back to the jobs list", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto(`/job/0x${"de".repeat(16)}`);

    await expect(page).toHaveURL(/\/jobs$/);
  });
});

test.describe("job actions", () => {
  test("cancelling a running job asks first, then cancels it on the venue", async ({ page, venue }) => {
    await venue.signIn();
    const running = job("STARTED", "Never Operation", "v/test/ops/never");
    venue.setJobs([running]);
    await page.goto("/jobs");

    await actions(page, running.id).click();
    await page.getByRole("menuitem", { name: "Cancel job" }).click();
    await expect(page.getByRole("alertdialog", { name: "Cancel this job?" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel job" }).click();

    await expect
      .poll(() => venue.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/cancel")).map((r) => r.path))
      .toEqual([`/api/v1/jobs/${running.id}/cancel`]);
    // The menu has closed (#580), the venue's answer reaches the row once the
    // list refetches, and the page is still usable: a row opens its detail.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(rows(page).getByText("CANCELLED")).toBeVisible();
    await rows(page).click();
    await expect(page.getByTestId("job-detail-drawer-body")).toBeVisible();
  });

  test("a finished job offers no cancel", async ({ page, venue }) => {
    await venue.signIn();
    const done = echo();
    venue.setJobs([done]);
    await page.goto("/jobs");

    await actions(page, done.id).click();
    await expect(page.getByRole("menuitem", { name: "Re-run" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Cancel job" })).toHaveCount(0);
  });

  test("re-run invokes the same operation with the same input", async ({ page, venue }) => {
    await venue.signIn();
    const done = echo({ input: { greeting: "again-7f3a" } });
    venue.setJobs([done]);
    await page.goto("/jobs");

    await actions(page, done.id).click();
    await page.getByRole("menuitem", { name: "Re-run" }).click();

    await expect.poll(() => venue.invocations().length).toBe(1);
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/test/ops/echo",
      input: { greeting: "again-7f3a" },
    });
    // The new job joins the list.
    await expect(rows(page)).toHaveCount(2);
  });
});

test.describe("scheduled jobs", () => {
  const event = {
    handle: "0x000001a2304cd16a8b2594d6652452db",
    op: "v/test/ops/echo",
    time: Date.now() + 3_600_000,
    input: { s: 1 },
    description: "nightly digest 7f3a",
  };

  test("the Scheduled tab lists the user's pending events", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSchedules([event]);
    await page.goto("/jobs");

    await page.getByTestId("jobs-tab-scheduled").click();
    await expect(page.getByTestId("schedule-description")).toContainText("nightly digest 7f3a");
  });

  test("cancelling an event asks first, then cancels it by its handle", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSchedules([event]);
    await page.goto("/jobs?tab=scheduled");
    await expect(page.getByTestId("schedule-description")).toBeVisible();

    venue.setSchedules([]);
    await page.getByRole("button", { name: "cancel" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes" }).click();

    await expect.poll(() => venue.invocations().length).toBe(1);
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/scheduler/cancel",
      input: { handle: event.handle },
    });
    await expect(page.getByTestId("schedule-description")).toHaveCount(0);
  });
});
