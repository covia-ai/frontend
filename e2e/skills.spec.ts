import type { Page } from "@playwright/test";
import { expect, problem, test, type MockVenue } from "./fixtures/mock-venue";

// v/skills holds skillsets of skills; w/skills is the user's own skillset.
// Shapes as a 0.13 venue serves them through values/read.
const skill = (description: string, body: string, tools?: string[]) => ({
  name: undefined as unknown as string,
  description,
  content: { inline: body, contentType: "text/markdown" },
  ...(tools ? { skill: { tools } } : {}),
});
const venueSkills = {
  auth: {
    secrets: { ...skill("Store and use encrypted credentials.", "## Secrets\nUse s/<name>.", ["v/ops/secret/set"]), name: "secrets" },
  },
  data: {
    "json-tools": { ...skill("Reshape JSON values.", "## JSON\nMerge and select.", ["v/ops/json/merge"]), name: "json-tools" },
  },
};
const userSkills = {
  "my-notes": { ...skill("My own note-taking skill.", "## Notes\nWrite things down 4e7a."), name: "my-notes" },
};

const item = (page: Page, name: string) => page.getByRole("button").filter({ has: page.getByText(name, { exact: true }) });
const editor = (page: Page) => page.getByLabel("Skill markdown");
const md = (name: string, description: string, body = "## Body") => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

/** skills:import as the venue answers it, writing the skill into w/skills so the list re-reads it. */
function acceptImports(venue: MockVenue, mine: Record<string, unknown>) {
  venue.onInvoke((op, input) => {
    if (op !== "v/ops/skills/import") return { status: "COMPLETE", output: {} };
    const text = String((input as { text: string }).text);
    const name = /name: (.+)/.exec(text)![1].trim();
    const description = /description: (.+)/.exec(text)![1].trim();
    const existed = name in mine;
    mine[name] = { name, description, content: { inline: text.split("---\n")[2] ?? "", contentType: "text/markdown" } };
    venue.setValues({ "v/skills": venueSkills, "w/skills": mine } as never);
    return { status: "COMPLETE", output: { name, description, path: `w/skills/${name}`, existed, ignored: [] } };
  });
}

test.describe("skills library", () => {
  test("lists the venue's skills and the user's own, venue first", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues({ "v/skills": venueSkills, "w/skills": userSkills } as never);
    await page.goto("/agents/skills");

    await expect(item(page, "secrets")).toContainText("venue");
    await expect(item(page, "json-tools")).toContainText("Reshape JSON values.");
    await expect(item(page, "my-notes")).toContainText("user");
    expect(venue.invocations()).toEqual([]);
  });

  test("search narrows the list", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues({ "v/skills": venueSkills, "w/skills": userSkills } as never);
    await page.goto("/agents/skills");
    await expect(item(page, "secrets")).toBeVisible();

    await page.getByLabel("Search skills").fill("json");
    await expect(item(page, "json-tools")).toBeVisible();
    await expect(item(page, "secrets")).toHaveCount(0);
    await page.getByLabel("Search skills").fill("zzz");
    await expect(page.getByText("No matching skills.")).toBeVisible();
  });

  test("a selected skill shows its instructions and tools; a venue skill can only be duplicated", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues({ "v/skills": venueSkills, "w/skills": userSkills } as never);
    await page.goto("/agents/skills");

    await item(page, "json-tools").click();
    await expect(page.getByText("Merge and select.").first()).toBeVisible();
    await expect(page.getByText("v/ops/json/merge").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Duplicate to workspace" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

    await item(page, "my-notes").click();
    await expect(page.getByText("Write things down 4e7a.").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  });

  test("a new skill is imported into the user's workspace and selected", async ({ page, venue }) => {
    await venue.signIn();
    const mine: Record<string, unknown> = {};
    venue.setValues({ "v/skills": venueSkills, "w/skills": mine } as never);
    acceptImports(venue, mine);
    await page.goto("/agents/skills");

    await page.getByRole("button", { name: "New skill" }).first().click();
    await editor(page).fill(md("e2e-made", "Made here.", "## Made\nSteps 4e7a."));
    await expect(page.getByText("Saves to w/skills/e2e-made")).toBeVisible();
    await page.getByRole("button", { name: "Create skill" }).click();

    await expect(item(page, "e2e-made")).toContainText("user");
    const [call] = venue.invocations().map((r) => r.body as { operation: string; input: Record<string, unknown> });
    expect(call).toMatchObject({ operation: "v/ops/skills/import", input: { skillset: "w/skills" } });
    expect(call.input.text).toContain("name: e2e-made");
  });

  test("an invalid SKILL.md says what is wrong and can't be saved", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues({ "v/skills": venueSkills } as never);
    await page.goto("/agents/skills");

    await page.getByRole("button", { name: "New skill" }).first().click();
    await editor(page).fill(md("two words", "Bad name."));
    await expect(page.getByRole("alert").filter({ hasText: "The name must be one path segment" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create skill" })).toBeDisabled();

    await editor(page).fill("no frontmatter");
    await expect(page.getByRole("alert").filter({ hasText: "frontmatter" })).toBeVisible();
    expect(venue.invocations()).toEqual([]);
  });

  test("a venue refusal keeps the editor open with the venue's reason", async ({ page, venue }) => {
    await venue.signIn();
    venue.setValues({ "v/skills": venueSkills } as never);
    venue.onInvoke(() => ({ status: "FAILED", error: "Skill text is not valid: tools must be a list" }));
    await page.goto("/agents/skills");

    await page.getByRole("button", { name: "New skill" }).first().click();
    await editor(page).fill(md("e2e-refused", "Refused."));
    await page.getByRole("button", { name: "Create skill" }).click();

    await expect(page.getByText("Unable to save skill").first()).toBeVisible();
    await expect(editor(page)).toBeVisible();
  });

  test("a failed read shows the error", async ({ page, venue }) => {
    await venue.signIn();
    venue.on("GET", "/api/v1/values/read", (_req, url) =>
      url.searchParams.get("path") === "v/skills" ? problem(500, "Lattice unavailable") : { exists: false },
    );
    await page.goto("/agents/skills");

    await expect(page.getByText("Skills could not be loaded from this venue.")).toBeVisible();
    await expect(page.getByText("No matching skills.")).toHaveCount(0);
  });
});
