import type { Page } from "@playwright/test";
import { expect, MOCK_VENUE_DID, problem, test, TEST_USER_DID, type MockAsset } from "./fixtures/mock-venue";

// The venue's catalogue holds content artifacts alongside skills and agent
// templates, which Public Artifacts leaves to their own pages.
const catalog: MockAsset[] = [
  {
    name: "Hamlet",
    metadata: { description: "A play by a celebrated playwright.", keywords: ["text", "script"] },
    content: "THE TRAGEDY OF HAMLET 9c1e",
    contentType: "text/csv",
  },
  {
    name: "Iris Dataset",
    metadata: { description: "Measurements of iris flowers.", keywords: ["machine learning"] },
    content: '{"rows":150,"tag":"iris-9c1e"}',
    contentType: "application/json",
  },
  { name: "hitl", metadata: { skill: { tools: ["v/ops/hitl/request"] } }, content: "## HITL" },
  // Pure instructions: a skill that grants no tools.
  { name: "slip10", metadata: { skill: {} }, content: "## SLIP-0010" },
  { name: "Reader Agent Template", metadata: { agent: { config: { operation: "v/ops/llmagent/chat" } } } },
];
const own: MockAsset[] = [
  { name: "Quarterly notes", metadata: { description: "My own notes." }, content: "notes-body-9c1e" },
  { name: "Budget sheet", metadata: { description: "Numbers." }, content: "a,b\n1,2" },
];

// One per card: its name and kind, which opens the asset.
const cards = (page: Page) => page.getByTestId("asset-header");
const card = (page: Page, name: string) => cards(page).filter({ hasText: name });

/** The read's error, with the venue's own message behind Details. */
async function expectReadError(page: Page) {
  await expect(page.getByText("Server error")).toBeVisible();
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByText("Asset store unavailable")).toBeVisible();
}

async function downloaded(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download" }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), body: Buffer.concat(chunks).toString() };
}

test.describe("public artifacts", () => {
  test("lists the venue's content artifacts, not its skills or agent templates", async ({ page, venue }) => {
    venue.setAssets({ catalog });
    await page.goto("/publicartifacts");

    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, "Hamlet")).toContainText("Content Artifact");
    await expect(card(page, "Iris Dataset")).toBeVisible();
    await expect(page.getByText("Showing 2 of 2")).toBeVisible();
    // The catalogue is read in one request, operations dropped by the venue.
    const reads = venue.requests.filter((r) => r.path === "/api/v1/assets");
    expect(reads.map((r) => new URLSearchParams(r.search).get("kind"))).toEqual(["data"]);
    expect(venue.invocations()).toEqual([]);
  });

  test("search narrows the list by name", async ({ page, venue }) => {
    venue.setAssets({ catalog });
    await page.goto("/publicartifacts");
    await expect(cards(page)).toHaveCount(2);

    await page.getByPlaceholder("Type keyword to search…").fill("iris");
    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, "Iris Dataset")).toBeVisible();
  });

  test("opens an artifact by its hash, with its metadata and content", async ({ page, venue }) => {
    venue.setAssets({ catalog });
    await page.goto("/publicartifacts");
    await card(page, "Hamlet").click();

    await expect(page).toHaveURL(`/publicartifact/${venue.assetHash("Hamlet")}`);
    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");
    await expect(page.getByTestId("assetH_descr")).toHaveText("A play by a celebrated playwright.");
    expect(await downloaded(page)).toEqual({ name: "Hamlet.csv", body: "THE TRAGEDY OF HAMLET 9c1e" });
    // Read at the venue's own address.
    expect(venue.requests.map((r) => r.path)).toContain(`/api/v1/content/${MOCK_VENUE_DID}/a/${venue.assetHash("Hamlet")}`);
    expect(venue.invocations()).toEqual([]);
  });

  test("an asset the venue doesn't have returns to the list, saying so", async ({ page, venue }) => {
    venue.setAssets({ catalog });
    await page.goto(`/publicartifact/${"0".repeat(64)}`);

    await expect(page).toHaveURL("/publicartifacts");
    await expect(page.getByText("Asset not found on this venue")).toBeVisible();
  });

  test("a failed catalogue read shows the venue's error", async ({ page, venue }) => {
    venue.on("GET", "/api/v1/assets", () => problem(500, "Asset store unavailable"));
    await page.goto("/publicartifacts");

    await expectReadError(page);
  });
});

test.describe("my artifacts", () => {
  test("signed out, asks to sign in and reads nothing", async ({ page, venue }) => {
    venue.setAssets({ own });
    await page.goto("/myartifacts");

    await expect(page.getByText("Sign in to view assets you've created or pinned.")).toBeVisible();
    expect(venue.requests.filter((r) => r.search.includes("scope=own"))).toEqual([]);
  });

  test("lists the user's own assets", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAssets({ catalog, own });
    await page.goto("/myartifacts");

    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, "Quarterly notes")).toContainText("Content Artifact");
    await expect(card(page, "Budget sheet")).toBeVisible();
    await expect(card(page, "Hamlet")).toHaveCount(0);
  });

  test("with none, says so; a search that matches none says that instead", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/myartifacts");
    await expect(page.getByText("You haven't created or pinned any assets yet.")).toBeVisible();

    venue.setAssets({ own });
    await page.reload();
    await page.getByPlaceholder("Type keyword to search…").fill("zzz");
    await expect(page.getByText("No artifacts match this search.")).toBeVisible();
  });

  test("opens an own asset at the user's address, where the venue keeps it", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAssets({ own });
    await page.goto("/myartifacts");
    await card(page, "Quarterly notes").click();

    const ref = `${TEST_USER_DID}/a/${venue.assetHash("Quarterly notes")}`;
    await expect(page).toHaveURL(`/venues/${encodeURIComponent(MOCK_VENUE_DID)}/assets/${encodeURIComponent(ref)}`);
    await expect(page.getByTestId("assetH_descr")).toHaveText("My own notes.");
    expect((await downloaded(page)).body).toBe("notes-body-9c1e");
    expect(venue.invocations()).toEqual([]);
  });

  test("a failed read shows the venue's error", async ({ page, venue }) => {
    await venue.signIn();
    venue.on("GET", "/api/v1/assets", () => problem(500, "Asset store unavailable"));
    await page.goto("/myartifacts");

    await expectReadError(page);
    await expect(page.getByText("You haven't created or pinned any assets yet.")).toHaveCount(0);
  });
});

test.describe("create asset", () => {
  test("uploads a file as a new asset of the user's, then opens it", async ({ page, venue }) => {
    await venue.signIn();
    venue.setAssets({ catalog });
    await page.goto("/publicartifacts");

    await page.getByTestId("create-asset-trigger").click();
    await page.locator('input[type="file"]').setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("created-9c1e") });
    await page.getByRole("button", { name: "upload" }).click();
    await page.getByRole("button", { name: "create asset" }).click();

    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");
    const [hash, stored] = [...venue.assets.entries()].find(([, a]) => a.owner === TEST_USER_DID)!;
    expect(stored.metadata).toMatchObject({ name: "report.txt", content: { contentType: "text/plain" } });
    expect(stored.content).toBe("created-9c1e");
    await expect(page).toHaveURL(
      `/venues/${encodeURIComponent(MOCK_VENUE_DID)}/assets/${encodeURIComponent(`${TEST_USER_DID}/a/${hash}`)}`,
    );
    expect(venue.invocations()).toEqual([]);
  });

  test("signed out, there is no Create Asset button", async ({ page, venue }) => {
    venue.setAssets({ catalog });
    await page.goto("/publicartifacts");
    await expect(cards(page)).toHaveCount(2);

    await expect(page.getByTestId("create-asset-trigger")).toHaveCount(0);
  });
});
