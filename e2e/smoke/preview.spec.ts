import { expect, test as base, type Page } from "@playwright/test";
import { defaultVenueUrlsFor } from "../../src/hooks/use-venues";

// Smoke checks against a deployed app (SMOKE_URL, preview.covia.ai by default),
// run nightly by .github/workflows/smoke.yml. Read-only: nothing signs in and
// nothing is written, so no users, jobs or assets are created on the shared
// venues. They catch a broken deploy, a venue that is down, or a venue/app
// mismatch the PR suites (local build, Docker venue) can't see.

// The venues the preview app lists by default (defaultVenueUrlsFor(false) in
// src/hooks/use-venues.ts), less the local 127.0.0.1:8080 one.
const PREVIEW_VENUES = [
  { url: "https://venue-test.covia.ai", name: "Covia Dev Venue" },
  { url: "https://venue-3.covia.ai", name: "Covia Venue 3 (Dev)" },
  { url: "https://venue-4.covia.ai", name: "Covia Venue 4 (Dev)" },
];

// Console errors that are expected on preview:
// - the local venue (127.0.0.1:8080) the preview app also lists can't be
//   reached from a deployed https page. How that fails depends on the machine
//   (a CORS/private-network block naming the address, or a refused connection
//   whose message names only the error), so match on the text or the source;
// - the sign-in buttons probe each venue's /login for OAuth providers, and a
//   venue with none configured answers 404 (src/hooks/use-oauth-sign-in.ts).
const LOCAL_VENUE = /127\.0\.0\.1:8080/;
const isExpected = (text: string, url: string) =>
  LOCAL_VENUE.test(text) ||
  LOCAL_VENUE.test(url) ||
  /Failed to load resource: net::ERR_FAILED/.test(text) ||
  (/status of 404/.test(text) && url.endsWith(".covia.ai/login"));

/**
 * Each test records the page's errors and every request that could write to a
 * venue, and fails on either. POST /mcp is the job-free MCP tool listing.
 */
const test = base.extend<{ watch: void }>({
  watch: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const writes: string[] = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error" && !isExpected(m.text(), m.location().url))
          errors.push(`${m.text()} (${m.location().url})`);
      });
      page.on("request", (r) => {
        const url = new URL(r.url());
        if (!url.hostname.endsWith(".covia.ai") || url.hostname.startsWith("preview.")) return;
        if (["GET", "HEAD", "OPTIONS"].includes(r.method())) return;
        if (r.method() === "POST" && url.pathname === "/mcp") return;
        writes.push(`${r.method()} ${url.host}${url.pathname}`);
      });
      await use();
      expect(writes, "requests that could write to a venue").toEqual([]);
      expect(errors, "page and console errors").toEqual([]);
    },
    { auto: true },
  ],
});

const main = (page: Page) => page.locator("main").first();

test("the venue list matches the preview app's defaults", () => {
  expect(PREVIEW_VENUES.map((v) => v.url)).toEqual(
    defaultVenueUrlsFor(false).filter((url) => !url.includes("127.0.0.1")),
  );
});

test.describe("preview smoke", () => {
  test("the home page loads on the default venue, signed out", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "venue" }).first()).toContainText(PREVIEW_VENUES[0].name);
    await expect(page.getByRole("button", { name: "Sign In", exact: true })).toBeVisible();
  });

  test("every preview venue is reachable", async ({ page }) => {
    await page.goto("/venues");
    for (const { url, name } of PREVIEW_VENUES) {
      const card = page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) }).last();
      await expect(card, `${name} (${url})`).toContainText(url);
      await expect(card, `${name} (${url})`).toContainText("Public");
    }
    await expect(main(page)).toContainText(new RegExp(`${PREVIEW_VENUES.length}\\s*reachable`));
  });

  test("the operations catalogue lists the venue's operations", async ({ page }) => {
    await page.goto("/operations");
    await expect(main(page)).toContainText(/Showing [1-9]\d* of [1-9]\d*/);
    await page.getByPlaceholder(/search/i).first().fill("json merge");
    await expect(page.getByText("v/ops/json/merge").first()).toBeVisible();
  });

  test("an operation's page shows its description, and Run needs sign-in", async ({ page }) => {
    await page.goto("/operation/v/ops/json/merge");
    await expect(main(page)).toContainText("JSON Merge");
    await expect(main(page)).toContainText("RFC 7396");
    // Signed out, Run asks for sign-in rather than running.
    await expect(page.getByRole("button", { name: "Sign in to run operations" })).toBeDisabled();
  });

  test("public artifacts are listed", async ({ page }) => {
    await page.goto("/publicartifacts");
    await expect(main(page)).toContainText(/Showing [1-9]\d* of/);
  });

  test("the skills library lists the venue's skills", async ({ page }) => {
    await page.goto("/agents/skills");
    await expect(page.getByRole("button").filter({ hasText: "Venue" }).first()).toBeVisible();
  });

  test("each preview venue's overview loads", async ({ page, request }) => {
    for (const { url, name } of PREVIEW_VENUES) {
      const status = await (await request.get(`${url}/api/v1/status`)).json();
      await page.goto(`/venues/${encodeURIComponent(status.did)}`);
      await expect(main(page), name).toContainText(status.did);
      await expect(main(page), name).toContainText(`${url}/mcp`);
    }
  });
});
