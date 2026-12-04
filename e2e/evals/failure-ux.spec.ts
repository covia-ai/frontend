import { randomBytes } from "node:crypto";
import { createAgent, jobOps } from "../fixtures/real-venue";
import { MODEL_SECRET, OPENAI_OPERATION, errorToasts, readTranscript, test, waitForOutcome } from "./fixtures";

// Failure UX: what a person sees when the model can't answer. None of these
// needs a working model key, so they run on every eval run.

test.describe("Failure UX", () => {
  test("no model key: the composer asks for one instead of hanging", async ({ page, signIn, user, recorder }) => {
    await signIn();
    await page.goto("/");
    await page.getByRole("textbox", { name: "prompt" }).fill("What can this venue do?");
    await page.getByTestId("chat-button").click();

    const dialog = page.getByTestId("chat-dialog");
    const asked = await dialog.waitFor({ state: "visible", timeout: 30_000 }).then(() => true, () => false);
    recorder.check("asks for a model key within 30 s", asked);
    recorder.check(
      "dialog says no key was found",
      asked && (await dialog.innerText()).includes("No LLM API key found"),
    );

    const agents = (await user.api.agents.list()).agents.map((a) => a.agentId);
    recorder.check("creates no agent", agents.length === 0, agents.join(", ") || undefined);
    const ops = await jobOps(user);
    recorder.check("sends nothing to a model", !ops.some((op) => /chat|request|llm/.test(op)), ops.join(", ") || undefined);
    await recorder.finish();
  });

  test("a rejected model key: the chat shows a failure, not a hang or the key", async ({ page, signIn, user, recorder }) => {
    // Never a real key: the provider refuses it, so this costs nothing.
    const badKey = `sk-eval-invalid-${randomBytes(18).toString("hex")}`;
    await user.api.secrets.set(MODEL_SECRET, badKey);
    await signIn();
    await page.goto("/");
    await page.getByRole("textbox", { name: "prompt" }).fill("Say hello.");
    await page.getByTestId("chat-button").click();

    await page.waitForURL(/\/agents\/chat\?agentId=assistant/, { timeout: 60_000 }).catch(() => undefined);
    const outcome = await waitForOutcome(page, 120_000);
    recorder.check("shows a failure within 120 s", outcome === "failed-send" || outcome === "error-toast", outcome);

    const info = await user.api.agents.info("assistant").catch(() => undefined);
    const config = (info?.config ?? {}) as Record<string, unknown>;
    recorder.setAgent({ llmOperation: config.llmOperation, model: config.model });
    recorder.check("assistant uses the OpenAI operation", config.llmOperation === OPENAI_OPERATION, String(config.llmOperation));

    const shown = (await page.locator("body").innerText()) + (await errorToasts(page)).join("\n");
    recorder.check("the key never appears on the page", !shown.includes(badKey));
    const transcript = await recorder.captureTranscript(user, "assistant").catch(() => readTranscript(user, "assistant"));
    recorder.check("the key never appears in the transcript", !JSON.stringify(transcript).includes(badKey));
    await recorder.finish();
  });

  test("an unavailable model operation: the chat shows a failure", async ({ page, signIn, user, recorder }) => {
    const agentId = "eval-broken-model";
    await createAgent(user, agentId, { llmOperation: "v/ops/eval/no-such-llm" });
    recorder.setAgent({ llmOperation: "v/ops/eval/no-such-llm" });
    await signIn();
    await page.goto(`/agents/chat?agentId=${agentId}`);

    const composer = page.getByTestId("clean-composer-input");
    await composer.fill("Say hello.");
    await composer.press("Enter");

    const outcome = await waitForOutcome(page, 60_000);
    recorder.check("shows a failure within 60 s", outcome === "failed-send" || outcome === "error-toast", outcome);
    await recorder.captureTranscript(user, agentId);
    await recorder.finish();
  });
});
