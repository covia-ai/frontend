import type { Page } from "@playwright/test";
import { expect, jobIds, jobOps, test } from "../fixtures/real-venue";

// A distinctive value, so finding it anywhere it shouldn't be can't be chance.
const VALUE = "sk-e2e-never-shown-4b81d2";

const rows = (page: Page) => page.getByTestId("secret-row");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });

const storedText = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join("\n"));

test.describe("real venue: secrets", () => {
  test("lists the user's secret names from the venue, grouped", async ({ page, signIn, user }) => {
    await user.api.secrets.set("GITHUB_TOKEN", VALUE);
    await user.api.secrets.set("MY_WEBHOOK", VALUE);
    await signIn();
    await page.goto("/secrets");

    await expect(rows(page)).toHaveCount(2);
    await expect(row(page, "GITHUB_TOKEN")).toContainText("GitHub connection");
    await expect(page.locator("body")).not.toContainText(VALUE);
  });

  test("a secret added in the UI is stored on the venue, and its value is shown nowhere", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/secrets");

    await page.getByPlaceholder("Secret name").fill("MY_WEBHOOK");
    await page.getByPlaceholder("Secret value").fill(VALUE);
    await page.getByRole("button", { name: "Add", exact: true }).click();

    await expect(row(page, "MY_WEBHOOK")).toBeVisible();
    expect(await user.api.secrets.list()).toEqual(["MY_WEBHOOK"]);
    await expect(page.locator("body")).not.toContainText(VALUE);
    expect(await storedText(page)).not.toContain(VALUE);

    // Storing it was a job, which the venue keeps with the value redacted;
    // its pages must not show the value either.
    const [id] = await jobIds(user);
    const job = (await user.api.jobs.get(id)).metadata;
    expect(job).toMatchObject({ op: "v/ops/secret/set", status: "COMPLETE" });
    expect(JSON.stringify(job)).not.toContain(VALUE);
    await page.goto(`/job/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(VALUE);
  });

  test("a secret deleted in the UI is gone from the venue", async ({ page, signIn, user }) => {
    await user.api.secrets.set("MY_WEBHOOK", VALUE);
    await user.api.secrets.set("KEEP_ME", VALUE);
    await signIn();
    await page.goto("/secrets");

    await row(page, "MY_WEBHOOK").getByRole("button", { name: "Delete MY_WEBHOOK" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

    await expect(row(page, "MY_WEBHOOK")).toHaveCount(0);
    await expect.poll(() => user.api.secrets.list()).toEqual(["KEEP_ME"]);
  });

  test("signed out, no secrets are listed", async ({ page }) => {
    await page.goto("/secrets");

    await expect(page.getByText("Authentication required")).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing secrets creates no jobs on the venue", async ({ page, signIn, user }) => {
    await user.api.secrets.set("MY_WEBHOOK", VALUE);
    const before = await jobOps(user);
    await signIn();

    await page.goto("/secrets");
    await expect(row(page, "MY_WEBHOOK")).toBeVisible();
    await page.getByRole("textbox", { name: "Search secrets" }).fill("web");
    await expect(rows(page)).toHaveCount(1);

    expect(await jobOps(user)).toEqual(before);
  });
});
