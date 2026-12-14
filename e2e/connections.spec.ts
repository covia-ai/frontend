import type { Page } from "@playwright/test";
import { expect, problem, test } from "./fixtures/mock-venue";

// A distinctive token, so finding it anywhere it shouldn't be can't be chance.
const TOKEN = "github_pat_e2e_never_shown_3d9b";

const search = (page: Page) => page.getByPlaceholder("Search services, or paste a token to auto-detect…");
const card = (page: Page, name: string) =>
  page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) }).last();
const stats = (page: Page) => page.getByTestId("connections-stats");

/** GitHub's check (GET /user through v/ops/http/get) answers as GitHub would. */
function githubAnswers(venue: Parameters<Parameters<typeof test>[2]>[0]["venue"], status: number, body: unknown) {
  venue.onInvoke((op) =>
    op === "v/ops/http/get" ? { status: "COMPLETE", output: { status, body: JSON.stringify(body) } } : { status: "COMPLETE", output: {} },
  );
}

test.describe("connections", () => {
  test("signed out, asks to sign in and reads nothing", async ({ page, venue }) => {
    await page.goto("/connections");

    await expect(page.getByText("Sign in to connect services.", { exact: false })).toBeVisible();
    expect(venue.requests.filter((r) => r.path === "/api/v1/secrets")).toEqual([]);
  });

  test("shows the catalogue by category, and the user's connected services", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: TOKEN, OTHER_SECRET: "x" });
    await page.goto("/connections");

    await expect(card(page, "GitHub")).toContainText("Connected");
    await expect(card(page, "Notion")).toContainText("Not connected");
    await expect(stats(page)).toContainText(/Connected\s*1/);
    await expect(page.locator("body")).not.toContainText(TOKEN);
    expect(venue.invocations()).toEqual([]);
  });

  test("search narrows the catalogue by name or category", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/connections");

    await search(page).fill("linear");
    await expect(page.getByText("1 result", { exact: false })).toBeVisible();
    await expect(card(page, "Linear")).toBeVisible();
    await expect(card(page, "GitHub")).toHaveCount(0);
  });

  test("a pasted token is recognised, and connecting checks it before saving", async ({ page, venue }) => {
    await venue.signIn();
    githubAnswers(venue, 200, { login: "octo-e2e" });
    await page.goto("/connections");

    await search(page).fill(TOKEN);
    await expect(page.getByText("Looks like")).toContainText("GitHub");
    await search(page).press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Connect GitHub");
    await dialog.getByRole("button", { name: "Test & connect" }).click();

    await expect(dialog).toContainText("Connected as @octo-e2e");
    expect(venue.secrets.get("GITHUB_TOKEN")).toBe(TOKEN);
    // The check sends the secret by reference, never the value.
    const check = venue.invocations().map((r) => r.body as { operation: string; input: Record<string, unknown> }).find((b) => b.operation === "v/ops/http/get");
    expect(check?.input).toMatchObject({ url: "https://api.github.com/user", bearerSecret: "s/GITHUB_TOKEN" });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(card(page, "GitHub")).toContainText("Connected");
    await expect(page.locator("body")).not.toContainText(TOKEN);
  });

  test("a rejected token says why and is not kept", async ({ page, venue }) => {
    await venue.signIn();
    githubAnswers(venue, 401, { message: "Bad credentials" });
    await page.goto("/connections");

    await card(page, "GitHub").getByRole("button", { name: "Connect" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input").first().fill(TOKEN);
    await dialog.getByRole("button", { name: "Test & connect" }).click();

    await expect(dialog).toContainText("GitHub rejected the token (401): Bad credentials");
    expect(venue.secrets.has("GITHUB_TOKEN")).toBe(false);
  });

  test("testing a connected service flags one that needs attention", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: TOKEN });
    githubAnswers(venue, 401, { message: "Bad credentials" });
    await page.goto("/connections");

    await page.getByRole("button", { name: "Test GitHub connection" }).click();
    await expect(card(page, "GitHub")).toContainText("Needs attention");
    await expect(card(page, "GitHub").getByRole("button", { name: "Fix" })).toBeVisible();
  });

  test("disconnecting asks first, then removes the secret", async ({ page, venue }) => {
    await venue.signIn();
    venue.setSecrets({ GITHUB_TOKEN: TOKEN });
    await page.goto("/connections");

    await page.getByRole("button", { name: "Disconnect GitHub" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    expect(venue.secrets.has("GITHUB_TOKEN")).toBe(true);

    await page.getByRole("button", { name: "Disconnect GitHub" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
    await expect(card(page, "GitHub")).toContainText("Not connected");
    expect(venue.secrets.has("GITHUB_TOKEN")).toBe(false);
  });

  test("a failed read shows the error, not every service as not connected, and Try again reloads", async ({ page, venue }) => {
    await venue.signIn();
    let fail = true;
    venue.on("GET", "/api/v1/secrets", () => (fail ? problem(500, "Secret store unavailable") : { total: 1, items: ["GITHUB_TOKEN"] }));
    await page.goto("/connections");

    await expect(page.getByTestId("connections-load-error")).toContainText("Server error");
    await expect(page.getByText("Not connected")).toHaveCount(0);
    await expect(stats(page)).toHaveCount(0);

    fail = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(card(page, "GitHub")).toContainText("Connected");
  });
});
