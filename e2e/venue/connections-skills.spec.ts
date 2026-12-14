import type { Page } from "@playwright/test";
import { createAgent, expect, jobOps, test, type TestUser } from "../fixtures/real-venue";

// Connections are the user's secrets under the names the catalogue knows
// (src/config/connections.ts). Jira has no generic token check, so connecting
// it stores the value and makes no outside call: a CI-safe real connect.
// Services with a check (GitHub, …) call the service itself, so their
// test-and-connect path is covered against the mock venue instead.
const JIRA_VALUE = "Basic ZTJlLW5ldmVyLXNob3duLTVjMjE=";

const connectionCard = (page: Page, name: string) =>
  page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) }).last();

// Skills are SKILL.md values: the venue's under v/skills/<skillset>/<name>,
// the user's under w/skills/<name>, written by v/ops/skills/import.
const skillItem = (page: Page, name: string) =>
  page.getByRole("button").filter({ has: page.getByText(name, { exact: true }) });
const SKILL_MD = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

async function userSkill(user: TestUser, name: string) {
  return (await user.api.workspace.read(`w/skills/${name}`)).value as Record<string, any> | undefined;
}

test.describe("real venue: connections", () => {
  test("a service whose secret the user has shows as connected", async ({ page, signIn, user }) => {
    await user.api.secrets.set("ATLASSIAN_AUTH", JIRA_VALUE);
    await signIn();
    await page.goto("/connections");

    await expect(connectionCard(page, "Jira")).toContainText("Connected");
    await expect(page.getByTestId("connections-stats")).toContainText("1");
    await expect(page.locator("body")).not.toContainText(JIRA_VALUE);
  });

  test("connecting a service stores its secret on the venue, and shows the value nowhere", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/connections");
    await connectionCard(page, "Jira").getByRole("button", { name: "Connect" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input").first().fill(JIRA_VALUE);
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();

    await expect(dialog).toContainText("Saved. Validates on first use.");
    expect(await user.api.secrets.list()).toEqual(["ATLASSIAN_AUTH"]);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(connectionCard(page, "Jira")).toContainText("Connected");
    await expect(page.locator("body")).not.toContainText(JIRA_VALUE);
    const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join("\n"));
    expect(stored).not.toContain(JIRA_VALUE);
  });

  test("disconnecting removes the secret from the venue", async ({ page, signIn, user }) => {
    await user.api.secrets.set("ATLASSIAN_AUTH", JIRA_VALUE);
    await signIn();
    await page.goto("/connections");
    await page.getByRole("button", { name: "Disconnect Jira" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();

    await expect(connectionCard(page, "Jira")).toContainText("Not connected");
    await expect.poll(() => user.api.secrets.list()).toEqual([]);
  });

  test("browsing connections creates no jobs on the venue", async ({ page, signIn, user }) => {
    await user.api.secrets.set("ATLASSIAN_AUTH", JIRA_VALUE);
    const before = await jobOps(user);
    await signIn();
    await page.goto("/connections");
    await expect(connectionCard(page, "Jira")).toContainText("Connected");
    await page.getByPlaceholder("Search services, or paste a token to auto-detect…").fill("git");
    await expect(connectionCard(page, "GitHub")).toBeVisible();

    expect(await jobOps(user)).toEqual(before);
  });
});

test.describe("real venue: skills", () => {
  test("lists the venue's skills and the user's own", async ({ page, signIn, user }) => {
    await user.api.operations.run("v/ops/skills/import", {
      text: SKILL_MD("e2e-listed", "Listed for the e2e test.", "## Listed"),
      skillset: "w/skills",
    });
    const venueSets = (await user.api.workspace.read("v/skills")).value as Record<string, Record<string, unknown>>;
    const aVenueSkill = Object.keys(venueSets.auth ?? {})[0];
    await signIn();
    await page.goto("/agents/skills");

    await expect(skillItem(page, "e2e-listed")).toContainText("user");
    await expect(skillItem(page, aVenueSkill).first()).toContainText("venue");
  });

  test("a skill created in the UI is stored in the user's workspace", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/agents/skills");
    await page.getByRole("button", { name: "New skill" }).first().click();
    await page.getByLabel("Skill markdown").fill(SKILL_MD("e2e-created", "Made in the UI.", "## Created\nDo the e2e thing."));
    await page.getByRole("button", { name: "Create skill" }).click();

    await expect(skillItem(page, "e2e-created")).toBeVisible();
    const stored = await userSkill(user, "e2e-created");
    expect(stored).toMatchObject({ name: "e2e-created", description: "Made in the UI." });
    expect(stored?.content?.inline).toContain("Do the e2e thing.");
  });

  test("an edited skill is saved on the venue, and a deleted one is gone", async ({ page, signIn, user }) => {
    await user.api.operations.run("v/ops/skills/import", {
      text: SKILL_MD("e2e-edit", "Before.", "## Before"),
      skillset: "w/skills",
    });
    await signIn();
    await page.goto("/agents/skills");
    await skillItem(page, "e2e-edit").click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Skill markdown").fill(SKILL_MD("e2e-edit", "After.", "## After"));
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(skillItem(page, "e2e-edit")).toContainText("After.");
    expect(await userSkill(user, "e2e-edit")).toMatchObject({ description: "After." });

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(skillItem(page, "e2e-edit")).toHaveCount(0);
    expect(await userSkill(user, "e2e-edit")).toBeFalsy();
  });

  test("a venue skill duplicated to the workspace is written there", async ({ page, signIn, user }) => {
    await signIn();
    await page.goto("/agents/skills");
    await page.getByRole("searchbox", { name: "Search skills" }).or(page.getByLabel("Search skills")).first().fill("secrets");
    await skillItem(page, "secrets").first().click();
    await page.getByRole("button", { name: "Duplicate to workspace" }).click();
    await page.getByRole("button", { name: "Create copy" }).click();

    await expect.poll(async () => (await userSkill(user, "secrets"))?.name).toBe("secrets");
  });

  test("shows the agents whose configuration uses a skill", async ({ page, signIn, user }) => {
    await user.api.operations.run("v/ops/skills/import", {
      text: SKILL_MD("e2e-used", "Used by an agent.", "## Used"),
      skillset: "w/skills",
    });
    await createAgent(user, "e2e-skill-user", { skills: ["w/skills/e2e-used"] });
    await signIn();
    await page.goto("/agents/skills");
    await skillItem(page, "e2e-used").click();
    await page.getByRole("button", { name: "Find agents" }).click();

    await expect(page.getByRole("link", { name: "e2e-skill-user" })).toBeVisible();
  });

  test("browsing skills creates no jobs on the venue", async ({ page, signIn, user }) => {
    await user.api.operations.run("v/ops/skills/import", {
      text: SKILL_MD("e2e-browse", "Browsed.", "## Browsed"),
      skillset: "w/skills",
    });
    const before = await jobOps(user);
    await signIn();
    await page.goto("/agents/skills");
    await skillItem(page, "e2e-browse").click();
    await expect(page.getByText("Browsed.").first()).toBeVisible();

    expect(await jobOps(user)).toEqual(before);
  });
});
