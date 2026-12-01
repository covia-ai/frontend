import type { Page } from "@playwright/test";
import { expect, jobOps, test, type TestUser } from "../fixtures/real-venue";

// Setup goes through the SDK: lattice writes (covia:write) and DLFS writes
// (dlfs:create-drive, mkdir, write) are jobs, so tests that check browsing is
// job-free take a jobOps baseline after it.

const entry = (page: Page, key: string) => page.getByTestId("workspace-entry").filter({ hasText: key });
const browser = (page: Page) => page.getByTestId("workspace-browser-pane");
const valuePane = (page: Page) => page.getByTestId("workspace-content-pane");
const item = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name.replace(".", "\\.")}`) });

async function read(user: TestUser, path: string) {
  return user.api.workspace.read(path);
}

async function seedDrive(user: TestUser) {
  const run = (op: string, input: Record<string, unknown>) => user.api.operations.run(`v/ops/dlfs/${op}`, input);
  await run("create-drive", { drive: "notes" });
  await run("mkdir", { drive: "notes", path: "reports" });
  await run("write", { drive: "notes", path: "readme.md", content: "# Notes\n\nreadme-body-e2e" });
  await run("write", { drive: "notes", path: "reports/q3-summary.txt", content: "Quarterly summary e2e" });
  await run("write", { drive: "notes", path: "data.bin", content: "binary-bytes-e2e" });
}

test.describe("real venue: workspace", () => {
  test("lists the user's keys and shows a value", async ({ page, signIn, user }) => {
    await user.api.workspace.write("w/settings", { theme: "dark-e2e", panels: 2 });
    await user.api.workspace.write("w/greeting", "hello-e2e");
    await signIn();
    await page.goto("/workspace?path=w");

    await expect(page.getByTestId("workspace-entry")).toHaveCount(2);
    await entry(page, "settings").click();
    await expect(valuePane(page)).toContainText("dark-e2e");
  });

  test("a key created in the UI is written to the venue", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/workspace?path=w");

    await browser(page).getByRole("button", { name: /New Key/ }).click();
    await browser(page).getByPlaceholder("Key path").fill("limits");
    await browser(page).getByPlaceholder("Value (text or JSON)").fill('{"max": 5}');
    await browser(page).getByRole("button", { name: "Create", exact: true }).click();

    await expect(entry(page, "limits")).toBeVisible();
    await expect.poll(async () => (await read(user, "w/limits")).value).toEqual({ max: 5 });
  });

  test("an edited text value is saved on the venue", async ({ page, signIn, user }) => {
    await user.api.workspace.write("w/greeting", "hello-e2e");
    await signIn();
    await page.goto("/workspace?path=w");

    await entry(page, "greeting").click();
    const field = valuePane(page).getByRole("textbox");
    await expect(field).toHaveValue("hello-e2e");
    await field.fill("goodbye-e2e");
    await field.blur();

    await expect.poll(async () => (await read(user, "w/greeting")).value).toBe("goodbye-e2e");
  });

  test("a deleted key is gone from the venue", async ({ page, signIn, user }) => {
    await user.api.workspace.write("w/scratch", "temporary");
    await user.api.workspace.write("w/keep", "stays");
    await signIn();
    await page.goto("/workspace?path=w");

    await entry(page, "scratch").click();
    await valuePane(page).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

    await expect.poll(async () => (await read(user, "w/scratch")).exists).toBe(false);
    await expect(entry(page, "scratch")).toHaveCount(0);
    expect((await read(user, "w/keep")).value).toBe("stays");
  });

  test("the venue's own namespace is browsable and read-only", async ({ page, signIn }) => {
    await signIn();
    await page.goto("/workspace?path=v");

    await expect(page.getByTestId("workspace-shared-venue-banner")).toBeVisible();
    await expect(entry(page, "ops")).toBeVisible();
    await expect(browser(page).getByRole("button", { name: /New Key/ })).toHaveCount(0);
  });

  // AGENTS.md: page loads, polls and display read job-free.
  test("browsing the workspace creates no jobs on the venue", async ({ page, signIn, user }) => {
    await user.api.workspace.write("w/settings", { theme: "dark-e2e" });
    const before = await jobOps(user);
    await signIn();

    await page.goto("/workspace?path=w");
    await entry(page, "settings").click();
    await expect(valuePane(page)).toContainText("dark-e2e");
    await page.goto("/workspace?path=v");
    await expect(entry(page, "ops")).toBeVisible();

    expect(await jobOps(user)).toEqual(before);
  });
});

test.describe("real venue: files", () => {
  test("browses the user's drive, previews files, and opens folders", async ({ page, signIn, user }) => {
    await seedDrive(user);
    await signIn();
    await page.goto("/files");

    await item(page, "readme.md").click();
    await expect(page.getByText("readme-body-e2e")).toBeVisible();
    await item(page, "reports").click();
    await item(page, "q3-summary.txt").click();
    await expect(page.getByText("Quarterly summary e2e")).toBeVisible();
  });

  test("a downloaded file has the venue's contents", async ({ page, signIn, user }) => {
    await seedDrive(user);
    await signIn();
    await page.goto("/files");

    await item(page, "data.bin").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("data.bin");
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("binary-bytes-e2e");
  });

  test("shows the drive's WebDAV address from the venue", async ({ page, signIn, user }) => {
    await seedDrive(user);
    const dlfs = (await read(user, "v/info/adapters/dlfs")).value as { webdav: { url: string } };
    await signIn();
    await page.goto("/files");

    await expect(page.getByText(`${dlfs.webdav.url.replace(/\/+$/, "")}/notes`)).toBeVisible();
  });

  // AGENTS.md: DLFS reads go through venue.dlfs, never dlfs:* operations.
  test("browsing files creates no jobs on the venue", async ({ page, signIn, user }) => {
    await seedDrive(user);
    const before = await jobOps(user);
    await signIn();

    await page.goto("/files");
    await item(page, "readme.md").click();
    await expect(page.getByText("readme-body-e2e")).toBeVisible();
    await item(page, "reports").click();
    await item(page, "q3-summary.txt").click();
    await expect(page.getByText("Quarterly summary e2e")).toBeVisible();

    expect(await jobOps(user)).toEqual(before);
  });
});
