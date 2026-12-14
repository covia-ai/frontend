import type { Page } from "@playwright/test";
import { Ed25519Auth, Venue } from "@covia/covia-sdk";
import { expect, jobOps, SECOND_VENUE_URL, test, type TestUser } from "../fixtures/real-venue";

// Two venues (.github/e2e/start-venue.sh): "E2E Venue", the one the app lists by
// default, and "E2E Venue B" at SECOND_VENUE_URL, which a test adds by URL.
// Sign-in is per venue: the same device key signs in to each separately.

const VENUE_B = "E2E Venue B";
const selector = (page: Page) => page.getByRole("button", { name: "venue" }).first();
const venueCard = (page: Page, name: string) =>
  page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) }).last();

async function addVenueB(page: Page) {
  await page.goto("/venues");
  await page.getByTestId("connect-venue-trigger").click();
  await page.getByPlaceholder("Provide venue Url/DID").fill(SECOND_VENUE_URL);
  await page.getByRole("button", { name: "connect" }).click();
  await expect(venueCard(page, VENUE_B)).toBeVisible();
}

async function switchTo(page: Page, name: string) {
  await selector(page).click();
  await page.getByRole("menuitem").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(selector(page)).toContainText(name);
}

/** The test user on venue B, through the SDK. */
async function onB(user: TestUser) {
  return Venue.connect(SECOND_VENUE_URL, Ed25519Auth.fromHex(user.keyHex));
}

test.describe("real venue: venues", () => {
  test("lists the default venue, signed in", async ({ page, signIn, venueStatus }) => {
    await signIn();
    await page.goto("/venues");

    await expect(venueCard(page, venueStatus.name!)).toContainText("Signed in");
    await expect(venueCard(page, venueStatus.name!)).toContainText("http://127.0.0.1:8080");
    await expect(selector(page)).toContainText(venueStatus.name!);
  });

  test("a venue added by URL is listed, offered in the selector, and kept across a reload", async ({ page, signIn, venueStatus }) => {
    await signIn();
    await addVenueB(page);

    await expect(venueCard(page, VENUE_B)).toContainText("Public");
    await page.reload();
    await expect(venueCard(page, VENUE_B)).toBeVisible();
    await selector(page).click();
    await expect(page.getByRole("menuitem")).toHaveText([venueStatus.name!, VENUE_B]);
  });

  test("switching venues shows each venue's own data, and sign-in is per venue", async ({ page, signIn, user, venueStatus }) => {
    await user.api.secrets.set("ONLY_ON_A", "a-value");
    await signIn();
    await addVenueB(page);
    await page.goto("/secrets");
    await expect(page.getByTestId("secret-row").filter({ hasText: "ONLY_ON_A" })).toBeVisible();

    // On B the user isn't signed in yet: the same device key signs in there.
    await switchTo(page, VENUE_B);
    await expect(page.getByText("Authentication required")).toBeVisible();
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("menuitem", { name: /device key/i }).click();
    const welcome = page.getByRole("dialog", { name: "Welcome Back" });
    await expect(welcome).toContainText(user.did.slice(-4)); // the DID shows elided
    await welcome.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
    await expect(page.getByText("No secrets stored")).toBeVisible();
    await page.getByPlaceholder("Secret name").fill("ONLY_ON_B");
    await page.getByPlaceholder("Secret value").fill("b-value");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByTestId("secret-row").filter({ hasText: "ONLY_ON_B" })).toBeVisible();

    // Each venue kept what was stored on it, under the same DID.
    expect(await (await onB(user)).secrets.list()).toEqual(["ONLY_ON_B"]);
    expect(await user.api.secrets.list()).toEqual(["ONLY_ON_A"]);

    // Back on A: still signed in, A's data.
    await switchTo(page, venueStatus.name!);
    await expect(page.getByTestId("secret-row").filter({ hasText: "ONLY_ON_A" })).toBeVisible();
    await expect(page.getByTestId("secret-row").filter({ hasText: "ONLY_ON_B" })).toHaveCount(0);
  });

  test("removing a venue asks first, then drops it from the list and the selector", async ({ page, signIn, venueStatus }) => {
    await signIn();
    await addVenueB(page);

    await venueCard(page, VENUE_B).getByRole("button", { name: "Remove venue" }).click();
    await expect(page.getByText("Are you sure you want to disconnect this venue?")).toBeVisible();
    await page.getByTestId("remove-cancel").click();
    await expect(venueCard(page, VENUE_B)).toBeVisible();

    await venueCard(page, VENUE_B).getByRole("button", { name: "Remove venue" }).click();
    await page.getByTestId("remove-confirm").click();

    await expect(venueCard(page, VENUE_B)).toHaveCount(0);
    await selector(page).click();
    await expect(page.getByRole("menuitem")).toHaveText([venueStatus.name!]);
  });
});

test.describe("real venue: a venue's pages", () => {
  test("the overview shows the venue's identity and counts", async ({ page, signIn, venueStatus }) => {
    await signIn();
    await page.goto(`/venues/${encodeURIComponent(venueStatus.did!)}`);

    const main = page.locator("main").first();
    await expect(main).toContainText(venueStatus.did!);
    await expect(main).toContainText("http://127.0.0.1:8080/mcp");
    await expect(main).toContainText(String(venueStatus.stats!.ops));
  });

  test("each tab reads from the venue and creates no jobs", async ({ page, signIn, user, venueStatus }) => {
    const tools = await user.api.mcp.listAllTools();
    const before = await jobOps(user);
    await signIn();
    const base = `/venues/${encodeURIComponent(venueStatus.did!)}`;
    const main = page.locator("main").first();

    await page.goto(`${base}/operations`);
    await expect(page.getByText("v/ops/a2a/agent-card").first()).toBeVisible();
    await page.goto(`${base}/assets`);
    await expect(page.getByText("Iris Dataset").first()).toBeVisible();
    await page.goto(`${base}/jobs`);
    await expect(page.getByText("No jobs found").first()).toBeVisible();
    await page.goto(`${base}/adapters`);
    await expect(main).toContainText("adapters registered");
    await page.goto(`${base}/mcp`);
    await expect(main).toContainText(`${tools.length} tools available`);
    await page.goto(`${base}/users`);
    await expect(main).toContainText("Operator access required");
    await page.goto(`${base}/connect`);
    await expect(main).toContainText(`Every way to connect to ${venueStatus.name}`);

    expect(await jobOps(user)).toEqual(before);
  });
});
