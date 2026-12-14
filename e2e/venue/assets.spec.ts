import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, jobOps, newUser, test, type TestUser } from "../fixtures/real-venue";

// Assets are content-addressed. Registering one through the SDK (POST
// /api/v1/assets, then PUT its content) stores it in the caller's own a/
// namespace: My Artifacts lists it, the venue-wide Public Artifacts catalogue
// doesn't. Neither is a job, so these tests need no jobOps baseline for setup.

// One per card: its name and kind, which opens the asset.
const cards = (page: Page) => page.getByTestId("asset-header");
const card = (page: Page, name: string) => cards(page).filter({ hasText: name });

async function storeAsset(user: TestUser, name: string, body: string, contentType = "text/plain") {
  const sha256 = createHash("sha256").update(body).digest("hex");
  const asset = await user.api.assets.register({
    name,
    description: `${name} description`,
    content: { contentType, sha256 },
  });
  await asset.putContent(body);
  return asset;
}

// The venue's content artifacts, as Public Artifacts shows them: named data
// assets with content that are neither skills nor agent templates.
async function publicArtifacts(user: TestUser): Promise<{ id: string; name: string }[]> {
  const page = await user.api.listAssets({ expand: "metadata", kind: "data", limit: 1000 });
  return page.items
    .filter(({ metadata: m }) => m.name && m.content !== undefined && !(m.skill as any)?.tools?.length && !m.agent)
    .map(({ id, metadata }) => ({ id, name: String(metadata.name) }));
}

async function contentOf(user: TestUser, id: string): Promise<string> {
  return new Response(await user.api.assets.getContent(id)).text();
}

async function downloaded(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download" }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), body: Buffer.concat(chunks).toString() };
}

test.describe("real venue: public artifacts", () => {
  test("lists the venue's content artifacts", async ({ page, signIn, user }) => {
    const names = (await publicArtifacts(user)).map((a) => a.name);
    expect(names.length).toBeGreaterThan(0);
    await signIn();
    await page.goto("/publicartifacts");

    await expect(cards(page)).toHaveCount(names.length);
    for (const name of names) await expect(card(page, name)).toBeVisible();
  });

  test("an artifact's page shows its metadata, and downloads the venue's content", async ({ page, signIn, user }) => {
    const [{ id, name }] = await publicArtifacts(user);
    await signIn();
    await page.goto("/publicartifacts");
    await card(page, name).click();

    await expect(page).toHaveURL(/\/publicartifact\/[0-9a-f]{64}$/);
    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");
    await expect(page.locator("main")).toContainText(name);
    expect(page.url()).toContain(id.split("/a/")[1]);
    expect((await downloaded(page)).body).toBe(await contentOf(user, id));
  });

  test("an asset the venue doesn't have returns to the list", async ({ page, signIn }) => {
    await signIn();
    await page.goto(`/publicartifact/${"0".repeat(64)}`);
    await expect(page).toHaveURL(/\/publicartifacts$/);
    await expect(page.getByText("Asset not found on this venue")).toBeVisible();
  });
});

test.describe("real venue: my artifacts", () => {
  test("lists the user's own assets, and no one else's", async ({ page, signIn, user }) => {
    await storeAsset(user, "E2E Mine", "mine-body-e2e");
    await signIn();
    await page.goto("/myartifacts");

    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, "E2E Mine")).toContainText("Content Artifact");
    await expect(page.getByText("E2E Mine description")).toBeVisible();
    // Not in the venue-wide catalogue.
    await page.goto("/publicartifacts");
    await expect(cards(page).first()).toBeVisible();
    await expect(card(page, "E2E Mine")).toHaveCount(0);
  });

  test("another user's assets are not listed", async ({ page, signIn }) => {
    await storeAsset(await newUser(), "E2E Theirs", "theirs-body-e2e");
    await signIn();
    await page.goto("/myartifacts");
    await expect(page.getByText("You haven't created or pinned any assets yet.")).toBeVisible();
  });

  test("an own asset opens, and downloads its content", async ({ page, signIn, user }) => {
    await storeAsset(user, "E2E Notes", "notes-body-e2e");
    await signIn();
    await page.goto("/myartifacts");
    await card(page, "E2E Notes").click();

    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");
    await expect(page.locator("main")).toContainText("E2E Notes description");
    await expect(page.getByText("Asset Not Found")).toHaveCount(0);
    expect((await downloaded(page)).body).toBe("notes-body-e2e");
  });

  test("signed out, nothing is listed", async ({ page }) => {
    await page.goto("/myartifacts");
    await expect(page.getByText("Sign in to view assets you've created or pinned.")).toBeVisible();
  });

  test("an asset created in the UI is stored on the venue with its content", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/publicartifacts");
    await page.getByTestId("create-asset-trigger").click();
    await page.locator('input[type="file"]').setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("created-in-ui-e2e") });
    await page.getByRole("button", { name: "upload" }).click();
    await page.getByRole("button", { name: "create asset" }).click();

    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");
    await expect(page.locator("main")).toContainText("report.txt");
    const mine = await user.api.assets.listMine();
    expect(mine.items.map((i) => i.name)).toEqual(["report.txt"]);
    expect(await contentOf(user, mine.items[0].id)).toBe("created-in-ui-e2e");
  });

  test("browsing artifacts creates no jobs on the venue", async ({ page, signIn, user }) => {
    await storeAsset(user, "E2E Notes", "notes-body-e2e");
    const before = await jobOps(user);
    await signIn();
    await page.goto("/publicartifacts");
    await expect(cards(page).first()).toBeVisible();
    await page.goto("/myartifacts");
    await card(page, "E2E Notes").click();
    await expect(page.getByTestId("asset-kind-badge")).toHaveText("Content Artifact");

    expect(await jobOps(user)).toEqual(before);
  });
});
