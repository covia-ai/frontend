import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/mock-venue";

// The user's lattice, as the values API serves it. Writes from the page
// (covia:write / covia:delete) land in it, so re-reads see them.
const lattice = {
  w: {
    settings: { theme: "dark-7f3a", panels: 2 },
    greeting: "hello-7f3a",
  },
  v: { info: { name: "Mock Venue" } },
};

const namespaces = (page: Page) => page.getByRole("navigation", { name: "Workspace namespaces" });
const browser = (page: Page) => page.getByTestId("workspace-browser-pane");
const entry = (page: Page, key: string) => page.getByTestId("workspace-entry").filter({ hasText: key });
const valuePane = (page: Page) => page.getByTestId("workspace-content-pane");

/** Open a namespace from the left pane, by its key (e.g. "w"). */
async function openNamespace(page: Page, key: string) {
  await namespaces(page).getByRole("button").filter({ hasText: new RegExp(`${key}$`) }).click();
}

test.describe("workspace browsing", () => {
  test("lists the user's keys in a namespace and shows a value", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace");

    await openNamespace(page, "w");
    await expect(page.getByTestId("workspace-entry")).toHaveCount(2);
    await entry(page, "settings").click();

    await expect(valuePane(page)).toContainText("w/settings");
    await expect(valuePane(page)).toContainText("dark-7f3a");
  });

  test("a ?path= deep link opens that namespace", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace?path=w");

    await expect(entry(page, "greeting")).toBeVisible();
    await expect(page.getByTestId("workspace-namespace-description")).toContainText("Workspace");
  });

  test("an empty namespace says so", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace");

    await openNamespace(page, "o");
    await expect(valuePane(page).getByText("This namespace is empty")).toBeVisible();
  });

  test("the venue namespace is shared and read-only", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace");

    await openNamespace(page, "v");
    await expect(page.getByTestId("workspace-shared-venue-banner")).toBeVisible();
    await expect(browser(page).getByRole("button", { name: /New Key/ })).toHaveCount(0);
    await entry(page, "info").click();
    await expect(valuePane(page).getByLabel("Read-only")).toBeVisible();
    await expect(valuePane(page).getByRole("button", { name: "Delete" })).toHaveCount(0);
  });

  test("signed out, workspace data is read-only", async ({ page, venue }) => {
    venue.setValues(lattice);
    await page.goto("/workspace?path=w");

    await expect(entry(page, "greeting")).toBeVisible();
    await expect(browser(page).getByRole("button", { name: /New Key/ })).toHaveCount(0);
    await entry(page, "greeting").click();
    await expect(valuePane(page).getByLabel("Read-only")).toBeVisible();
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing namespaces and values creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace");

    for (const key of ["w", "v", "o", "w"]) await openNamespace(page, key);
    await entry(page, "settings").click();
    await expect(valuePane(page)).toContainText("dark-7f3a");
    await entry(page, "greeting").click();
    await expect(valuePane(page).getByRole("textbox")).toHaveValue("hello-7f3a");

    expect(venue.invocations()).toEqual([]);
  });
});

test.describe("workspace editing", () => {
  test("creating a key writes it to the venue and lists it", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace?path=w");

    await browser(page).getByRole("button", { name: /New Key/ }).click();
    await browser(page).getByPlaceholder("Key path").fill("limits");
    await browser(page).getByPlaceholder("Value (text or JSON)").fill('{"max": 5}');
    await browser(page).getByRole("button", { name: "Create", exact: true }).click();

    await expect.poll(() => venue.invocations().length).toBe(1);
    // JSON input reaches the venue as JSON, not as a string.
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/covia/write",
      input: { path: "w/limits", value: { max: 5 } },
    });
    await expect(entry(page, "limits")).toBeVisible();
  });

  test("editing a text value saves it when the field loses focus", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace?path=w");

    await entry(page, "greeting").click();
    const field = valuePane(page).getByRole("textbox");
    await expect(field).toHaveValue("hello-7f3a");
    await field.fill("goodbye-7f3a");
    await field.blur();

    await expect.poll(() => venue.invocations().length).toBe(1);
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/covia/write",
      input: { path: "w/greeting", value: "goodbye-7f3a" },
    });
  });

  test("deleting a key asks first, then deletes it on the venue", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues(lattice);
    await page.goto("/workspace?path=w");

    await entry(page, "greeting").click();
    await valuePane(page).getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText('Delete "w/greeting"?');
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect.poll(() => venue.invocations().length).toBe(1);
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/covia/delete",
      input: { path: "w/greeting" },
    });
    await expect(entry(page, "greeting")).toHaveCount(0);
    await expect(entry(page, "settings")).toBeVisible();
  });
});
