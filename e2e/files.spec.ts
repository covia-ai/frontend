import type { Page } from "@playwright/test";
import { expect, problem, test } from "./fixtures/mock-venue";

// Two drives. "notes" holds a text file, a JSON file, a binary-ish file, and a
// folder; "archive" is empty.
const drives = {
  notes: {
    "readme.md": "# Notes\n\nreadme-body-7f3a",
    "config.json": '{"retries":3,"mode":"fast-7f3a"}',
    "data.bin": "binary-bytes-7f3a",
    reports: { "q3-summary.txt": "Quarterly summary 7f3a" },
  },
  archive: {},
};

/** A drive or a folder entry: a button named for it (a file's also carries its size and age). */
const item = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name.replace(".", "\\.")}`) });

test.describe("files", () => {
  test("with no drives, says so", async ({ page, venue }) => {
    await venue.signIn();
    await page.goto("/files");

    await expect(page.getByText("No drives yet.")).toBeVisible();
  });

  test("opens the first drive, listing folders before files", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");

    // "notes" is both a drive and the open folder's breadcrumb.
    await expect(item(page, "notes")).toHaveCount(2);
    await expect(item(page, "archive")).toBeVisible();
    const names = page.getByRole("button", { name: /^(reports|readme\.md|config\.json|data\.bin)/ });
    await expect(names).toHaveCount(4);
    await expect(names.first()).toHaveAccessibleName(/^reports/);
  });

  test("previews a text file and a JSON file", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");

    await item(page, "readme.md").click();
    await expect(page.getByText("readme-body-7f3a")).toBeVisible();
    await item(page, "config.json").click();
    await expect(page.getByText(/fast-7f3a/)).toBeVisible();
  });

  test("opens a folder, and the breadcrumb leads back", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");

    await item(page, "reports").click();
    await expect(item(page, "q3-summary.txt")).toBeVisible();
    await expect(item(page, "readme.md")).toHaveCount(0);
    await item(page, "q3-summary.txt").click();
    await expect(page.getByText("Quarterly summary 7f3a")).toBeVisible();

    await page.getByRole("button", { name: "notes", exact: true }).first().click();
    await expect(item(page, "readme.md")).toBeVisible();
  });

  test("a ?drive=&path= deep link opens that folder", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files?drive=notes&path=reports");

    await expect(item(page, "q3-summary.txt")).toBeVisible();
  });

  test("switching drives lists the other drive", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");
    await expect(item(page, "readme.md")).toBeVisible();

    await item(page, "archive").click();
    await expect(page.getByText("This folder is empty")).toBeVisible();
  });

  test("the filter narrows the folder's entries", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");
    await expect(item(page, "readme.md")).toBeVisible();

    await page.getByRole("textbox", { name: "Filter files" }).fill("conf");
    await expect(item(page, "config.json")).toBeVisible();
    await expect(item(page, "readme.md")).toHaveCount(0);

    await page.getByRole("textbox", { name: "Filter files" }).fill("zzz");
    await expect(page.getByText(/No files match/)).toBeVisible();
  });

  test("a file it can't preview downloads with its contents", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");

    await item(page, "data.bin").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download" }).click(),
    ]);

    expect(download.suggestedFilename()).toBe("data.bin");
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("binary-bytes-7f3a");
  });

  test("shows the drive's WebDAV address when the venue serves WebDAV", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    venue.setValues({
      "v/info/adapters/dlfs": { webdav: { enabled: true, url: "http://127.0.0.1:8080/dlfs/" } },
    });
    await page.goto("/files");

    await expect(page.getByText("http://127.0.0.1:8080/dlfs/notes")).toBeVisible();
  });

  test("shows a venue failure to list a folder", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    venue.on("GET", "/api/v1/dlfs/list", () => problem(500, "drive store unavailable 7f3a"));
    await page.goto("/files");

    const error = page.getByTestId("error-display");
    await expect(error).toBeVisible();
    await error.getByTestId("error-detail-toggle").click();
    await expect(error).toContainText("drive store unavailable 7f3a");
  });

  // AGENTS.md: page loads, polls and display read job-free (DLFS via venue.dlfs).
  test("browsing drives, folders and files creates no jobs", async ({ page, venue }) => {
    await venue.signIn();
    venue.setDrives(drives);
    await page.goto("/files");

    await item(page, "readme.md").click();
    await expect(page.getByText("readme-body-7f3a")).toBeVisible();
    await item(page, "reports").click();
    await item(page, "q3-summary.txt").click();
    await expect(page.getByText("Quarterly summary 7f3a")).toBeVisible();
    await item(page, "archive").click();
    await expect(page.getByText("This folder is empty")).toBeVisible();

    expect(venue.invocations()).toEqual([]);
  });
});
