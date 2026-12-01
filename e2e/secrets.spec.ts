import type { Page } from "@playwright/test";
import { expect, problem, test } from "./fixtures/mock-venue";

// A distinctive value, so finding it anywhere it shouldn't be can't be chance.
const VALUE = "sk-e2e-never-shown-7f3a9c";

const rows = (page: Page) => page.getByTestId("secret-row");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const nameField = (page: Page) => page.getByPlaceholder("Secret name");
const valueField = (page: Page) => page.getByPlaceholder("Secret value");
const addButton = (page: Page) => page.getByRole("button", { name: "Add", exact: true });

/** Every localStorage value joined, to check a secret never lands there (the notification log persists). */
const storedText = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join("\n"));

test.describe("secrets list", () => {
  test("signed out, asks you to sign in and shows no list", async ({ page, venue }) => {
    void venue;
    await page.goto("/secrets");

    await expect(page.getByText("Authentication required")).toBeVisible();
    await expect(nameField(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);
  });

  test("with no secrets, says so", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/secrets");

    await expect(page.getByText("No secrets stored")).toBeVisible();
  });

  test("lists names grouped by what they're for, never their values", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: VALUE, OPENAI_API_KEY: VALUE, MY_WEBHOOK: VALUE });
    await page.goto("/secrets");

    await expect(rows(page)).toHaveCount(3);
    const groups = await page.getByRole("columnheader").filter({ hasText: /Connections|LLM providers|Other/ }).allTextContents();
    expect(groups.map((g) => g.split("·")[0].trim())).toEqual(["Connections", "LLM providers", "Other"]);
    await expect(row(page, "GITHUB_TOKEN")).toContainText("GitHub connection");
    await expect(row(page, "OPENAI_API_KEY")).toContainText("••••••••");
    await expect(page.locator("body")).not.toContainText(VALUE);
  });

  test("search narrows the names, and says when nothing matches", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: VALUE, OPENAI_API_KEY: VALUE, MY_WEBHOOK: VALUE });
    await page.goto("/secrets");
    await expect(rows(page)).toHaveCount(3);

    await page.getByRole("textbox", { name: "Search secrets" }).fill("hook");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("MY_WEBHOOK");

    await page.getByRole("textbox", { name: "Search secrets" }).fill("zzz");
    await expect(page.getByText(/No secrets match/)).toBeVisible();
  });

  test("a failed read shows the error instead of an empty list, and Try again reloads", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ MY_WEBHOOK: VALUE });
    let fail = true;
    venue.on("GET", "/api/v1/secrets", () =>
      fail ? problem(500, "secret store unavailable 7f3a") : { total: 1, items: ["MY_WEBHOOK"] },
    );
    await page.goto("/secrets");

    const error = page.getByTestId("secrets-load-error");
    await expect(error).toBeVisible();
    await expect(page.getByText("No secrets stored")).toHaveCount(0);
    fail = false;
    await error.getByTestId("list-load-retry").click();
    await expect(row(page, "MY_WEBHOOK")).toBeVisible();
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("loading and searching secrets creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: VALUE, MY_WEBHOOK: VALUE });
    await page.goto("/secrets");
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole("textbox", { name: "Search secrets" }).fill("git");
    await expect(rows(page)).toHaveCount(1);

    expect(venue.invocations()).toEqual([]);
  });
});

test.describe("adding and deleting secrets", () => {
  test("Add needs both a name and a value, and the value field is masked", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/secrets");

    await expect(valueField(page)).toHaveAttribute("type", "password");
    await expect(addButton(page)).toBeDisabled();
    await nameField(page).fill("MY_WEBHOOK");
    await expect(addButton(page)).toBeDisabled();
    await valueField(page).fill(VALUE);
    await expect(addButton(page)).toBeEnabled();
  });

  test("adding stores it on the venue, lists the name, and shows the value nowhere", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/secrets");

    await nameField(page).fill("MY_WEBHOOK");
    await valueField(page).fill(VALUE);
    await addButton(page).click();

    await expect(row(page, "MY_WEBHOOK")).toBeVisible();
    expect(venue.invocations()[0].body).toMatchObject({
      operation: "v/ops/secret/set",
      input: { name: "MY_WEBHOOK", value: VALUE },
    });
    expect(venue.secrets.get("MY_WEBHOOK")).toBe(VALUE);
    // The form clears, and the value is in neither the page nor browser storage.
    await expect(nameField(page)).toHaveValue("");
    await expect(valueField(page)).toHaveValue("");
    await expect(page.locator("body")).not.toContainText(VALUE);
    expect(await storedText(page)).not.toContain(VALUE);
  });

  test("a suggested LLM key name fills the name field", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/secrets");

    await page.getByTestId("key-name-suggestions").click();
    await page.getByRole("menuitem", { name: "OPENAI_API_KEY" }).click();
    await expect(nameField(page)).toHaveValue("OPENAI_API_KEY");
  });

  test("deleting asks first, then removes it from the venue", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ MY_WEBHOOK: VALUE, KEEP_ME: VALUE });
    await page.goto("/secrets");

    await row(page, "MY_WEBHOOK").getByRole("button", { name: "Delete MY_WEBHOOK" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText('Delete secret "MY_WEBHOOK"?');
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(row(page, "MY_WEBHOOK")).toHaveCount(0);
    expect([...venue.secrets.keys()]).toEqual(["KEEP_ME"]);
    await expect(row(page, "KEEP_ME")).toBeVisible();
  });

  test("a failed delete says so and keeps the secret listed", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ MY_WEBHOOK: VALUE });
    venue.on("DELETE", /^\/api\/v1\/secrets\//, () => problem(500, "vault locked 7f3a"));
    await page.goto("/secrets");

    await row(page, "MY_WEBHOOK").getByRole("button", { name: "Delete MY_WEBHOOK" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

    await expect(page.getByText("Unable to delete secret").first()).toBeVisible();
    await expect(row(page, "MY_WEBHOOK")).toBeVisible();
    await expect(row(page, "MY_WEBHOOK").getByRole("button", { name: "Delete MY_WEBHOOK" })).toBeEnabled();
  });
});
