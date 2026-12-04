import { jobOps } from "../fixtures/real-venue";
import { MODEL_SECRET, OPENAI_OPERATION, REPLY_TIMEOUT, errorToasts, test, waitForOutcome } from "./fixtures";

// Starters: each home-page starter chip, sent to the assistant on a real
// model. Phase 1 records fixed checks and the transcript; the rubric judge
// (phase 3) scores the replies from the saved transcripts.

// Keep in step with HOME_STARTERS in src/components/home/HomeLauncher.tsx.
const STARTERS = [
  "Summarise my open work",
  "Draft an agent for release notes",
  "What can this venue do?",
  "Run an operation on a file",
];

test.describe("Starters", () => {
  for (const starter of STARTERS) {
    test(`starter: ${starter}`, async ({ page, signIn, user, modelKey, recorder }) => {
      await user.api.secrets.set(MODEL_SECRET, modelKey);
      await signIn();
      await page.goto("/");

      const before = await jobOps(user);
      await page.getByTestId("home-starter").filter({ hasText: starter }).click();
      const prompt = page.getByRole("textbox", { name: "prompt" });
      recorder.check("the chip fills the composer", (await prompt.inputValue()) === starter, await prompt.inputValue());
      await page.waitForTimeout(1_000);
      const afterChip = await jobOps(user);
      recorder.check("the chip doesn't send by itself", afterChip.length === before.length);

      await page.getByTestId("chat-button").click();
      await page.waitForURL(/\/agents\/chat\?agentId=assistant/, { timeout: 60_000 }).catch(() => undefined);
      const outcome = await waitForOutcome(page, REPLY_TIMEOUT);
      recorder.check(`a reply shows within ${REPLY_TIMEOUT / 1000} s`, outcome === "reply", outcome);

      const info = await user.api.agents.info("assistant").catch(() => undefined);
      const config = (info?.config ?? {}) as Record<string, unknown>;
      recorder.setAgent({ llmOperation: config.llmOperation, model: config.model });
      recorder.check("assistant uses the OpenAI operation", config.llmOperation === OPENAI_OPERATION, String(config.llmOperation));

      const transcript = await recorder.captureTranscript(user, "assistant");
      const asked = transcript.some((m) => m.role === "user" && m.text.includes(starter));
      recorder.check("the venue holds the prompt", asked);
      const replies = transcript.filter((m) => m.role === "assistant" && m.text.trim().length > 0);
      const last = replies.at(-1)?.text.trim() ?? "";
      recorder.check("the venue holds a non-empty reply", last.length >= 20, `${last.length} chars`);
      recorder.check("the reply isn't an echo of the prompt", last !== starter);
      const tools = transcript.filter((m) => m.role === "tool");
      recorder.check(
        "tool calls (recorded, not judged)",
        true,
        tools.length ? `${tools.length}: ${tools.map((t) => `${t.tool ?? "?"}${t.isError ? " (error)" : ""}`).join(", ")}` : "none",
      );

      const toasts = await errorToasts(page);
      recorder.check("no error toast", toasts.length === 0, toasts.join(" | ") || undefined);
      const shown = await page.locator("body").innerText();
      recorder.check("the key never appears on the page", !shown.includes(modelKey));
      recorder.check("the key never appears in the transcript", !JSON.stringify(transcript).includes(modelKey));
      await recorder.finish();
    });
  }
});
