import type { Page } from "@playwright/test";
import { expect, MOCK_VENUE_DID, MOCK_VENUE_URL, statusBody, test } from "./fixtures/mock-venue";

const venueCard = (page: Page, name: string) =>
  page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) }).last();
const addDialog = (page: Page) => page.getByRole("dialog");

async function tryAdding(page: Page, urlOrDid: string) {
  await page.goto("/venues");
  await page.getByTestId("connect-venue-trigger").click();
  await page.getByPlaceholder("Provide venue Url/DID").fill(urlOrDid);
  await page.getByRole("button", { name: "connect" }).click();
}

test.describe("venues", () => {
  test("lists the default venue with what its status reports", async ({ page, venue }) => {
    await venue.signIn();
    venue.on("GET", "/api/v1/status", () =>
      statusBody({ stats: { assets: 12, users: 3, ops: 34, jobs: 5, userJobs: 0 } }),
    );
    await page.goto("/venues");

    const card = venueCard(page, "Mock Venue");
    await expect(card).toContainText("Signed in");
    await expect(card).toContainText(MOCK_VENUE_URL);
    await expect(card).toContainText("12");
    await expect(card).toContainText("34");
    expect(venue.invocations()).toEqual([]);
  });

  test("adding a venue that is already listed says so", async ({ page, venue }) => {
    void venue;
    await tryAdding(page, MOCK_VENUE_URL);

    await expect(addDialog(page)).toContainText("This venue is already connected.");
  });

  test("adding a venue that can't be reached says so and adds nothing", async ({ page, venue }) => {
    void venue;
    await tryAdding(page, "http://127.0.0.1:9");

    await expect(addDialog(page)).toContainText("Could not connect to venue. Check the URL or DID and try again.");
    await page.keyboard.press("Escape");
    await expect(page.getByText("Page 1 : Showing 1 of 1")).toBeVisible();
  });

  test("with the default venue unreachable, pages say to connect one", async ({ page, venue }) => {
    venue.allowUnhandled(/.*/);
    await page.route(`${MOCK_VENUE_URL}/**`, (route) => route.abort("connectionrefused"));
    await page.goto("/venues");

    await expect(page.getByText("No venues connected")).toBeVisible();
    await page.goto("/operations");
    await expect(page.getByText("Connect to a venue to see the available operations.")).toBeVisible();
  });

  test("a venue's overview shows its identity and endpoints", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto(`/venues/${encodeURIComponent(MOCK_VENUE_DID)}`);

    const main = page.locator("main").first();
    await expect(main).toContainText(MOCK_VENUE_DID);
    await expect(main).toContainText(`${MOCK_VENUE_URL}/mcp`);
    expect(venue.invocations()).toEqual([]);
  });

  test("a venue that isn't connected shows as unavailable, on its pages too", async ({ page, venue }) => {
    venue.allowUnhandled(/.*/);
    const unknown = "did:key:z6MkNoSuchVenue";
    await page.goto(`/venues/${encodeURIComponent(unknown)}`);
    await expect(page.getByText("Venue unavailable")).toBeVisible();

    await page.goto(`/venues/${encodeURIComponent(unknown)}/jobs`);
    await expect(page.getByText("Venue unavailable")).toBeVisible();
    await expect(page.getByText("No jobs found")).toHaveCount(0);
  });
});
