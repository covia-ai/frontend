import type { Page, TestInfo } from "@playwright/test";
import type { AgentSessionMessage } from "@covia/covia-sdk";
import { expect, test as base, type TestUser } from "../fixtures/real-venue";

/**
 * Agent behaviour evals (e2e/evals/PLAN.md). Run by hand only, never in CI:
 *
 *   OPENAI_API_KEY=… pnpm test:evals
 *
 * Each test is one scenario run. It records fixed checks and a transcript as
 * an `eval-result` attachment, which e2e/evals/reporter.ts gathers into
 * eval-results/<run>.json. A scenario that needs a real model skips itself
 * when OPENAI_API_KEY is unset.
 */

export const MODEL_SECRET = "OPENAI_API_KEY";

/**
 * The model key from the environment, without a byte-order mark or
 * surrounding whitespace. Editors add both when saving a key file, and either
 * makes the venue's Authorization header invalid.
 */
export function envModelKey(): string | undefined {
  const raw = process.env[MODEL_SECRET];
  const key = raw?.replace(/^\uFEFF/, "").trim();
  return key || undefined;
}
export const OPENAI_OPERATION = "v/ops/langchain/openai";

/** How long a real model gets to answer one chat turn. */
export const REPLY_TIMEOUT = 150_000;

export type Check = { name: string; pass: boolean; detail?: string };

export type Transcript = { role: string; text: string; isError?: boolean; tool?: string }[];

export type EvalResult = {
  set: string;
  scenario: string;
  checks: Check[];
  transcript: Transcript;
  /** Agent config fields that explain the run (operation, model). */
  agent?: Record<string, unknown>;
  venueVersion?: string;
  durationMs: number;
};

type Recorder = {
  /** Record a fixed check. It never throws: the test asserts at the end. */
  check: (name: string, pass: boolean, detail?: string) => void;
  /** Read the agent's sessions from the venue and keep them as the transcript. */
  captureTranscript: (user: TestUser, agentId: string) => Promise<Transcript>;
  setAgent: (agent: Record<string, unknown>) => void;
  /** Attach the result and fail the test if any check failed. */
  finish: () => Promise<void>;
};

type Fixtures = {
  /** The model key from the environment, or a skip when it is unset. */
  modelKey: string;
  recorder: Recorder;
};

export const test = base.extend<Fixtures>({
  modelKey: async ({}, provide) => {
    const key = envModelKey();
    test.skip(!key, `${MODEL_SECRET} is not set: model scenarios skip. See e2e/evals/PLAN.md.`);
    await provide(key!);
  },

  recorder: async ({ venueStatus }, provide, testInfo) => {
    const started = Date.now();
    const result: EvalResult = {
      set: setName(testInfo),
      scenario: testInfo.title,
      checks: [],
      transcript: [],
      venueVersion: (venueStatus as { version?: string }).version,
      durationMs: 0,
    };
    let finished = false;
    const recorder: Recorder = {
      check: (name, pass, detail) => {
        result.checks.push({ name, pass, ...(detail !== undefined && { detail }) });
      },
      captureTranscript: async (user, agentId) => {
        result.transcript = await readTranscript(user, agentId);
        return result.transcript;
      },
      setAgent: (agent) => {
        result.agent = agent;
      },
      finish: async () => {
        finished = true;
        result.durationMs = Date.now() - started;
        await attachResult(testInfo, result);
        const failed = result.checks.filter((c) => !c.pass);
        expect(failed, failed.map((c) => `${c.name}: ${c.detail ?? "failed"}`).join("\n")).toEqual([]);
      },
    };
    await provide(recorder);
    // A test that threw before finish() still reports what it saw.
    if (!finished) {
      result.durationMs = Date.now() - started;
      await attachResult(testInfo, result);
    }
  },
});

function setName(testInfo: TestInfo): string {
  return testInfo.titlePath.length > 2 ? testInfo.titlePath[1] : testInfo.file;
}

async function attachResult(testInfo: TestInfo, result: EvalResult) {
  await testInfo.attach("eval-result", {
    body: scrub(JSON.stringify(result, null, 2)),
    contentType: "application/json",
  });
}

/** Remove the model key, and anything shaped like an API key, from text. */
export function scrub(text: string): string {
  const key = envModelKey();
  let out = key ? text.split(key).join("[MODEL_KEY]") : text;
  out = out.replace(/sk-[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]");
  return out;
}

/** A message as text: its content, else its tool calls, else structured content. */
function messageText(message: AgentSessionMessage): string {
  const { content, toolCalls, structuredContent } = message;
  if (typeof content === "string" && content.length > 0) return content;
  if (content !== undefined && content !== null && typeof content !== "string") return JSON.stringify(content);
  if (toolCalls?.length) return `[tool calls] ${JSON.stringify(toolCalls)}`;
  if (structuredContent !== undefined && structuredContent !== null) return JSON.stringify(structuredContent);
  return "";
}

export async function readTranscript(user: TestUser, agentId: string): Promise<Transcript> {
  const page = await user.api.agents.listSessions(agentId, { order: "asc" });
  return page.items.flatMap((session) =>
    session.conversation
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role,
        text: messageText(m),
        ...(m.isError && { isError: true }),
        ...(m.name && { tool: m.name }),
      })),
  );
}

/** Error toasts the app is showing right now, as text. */
export async function errorToasts(page: Page): Promise<string[]> {
  return page.locator('[data-sonner-toast][data-type="error"]').allInnerTexts();
}

/**
 * Wait until the chat shows either a reply or a failure, and say which.
 * Never waits past `timeout`: a hang is itself a result.
 */
export async function waitForOutcome(
  page: Page,
  timeout: number,
): Promise<"reply" | "failed-send" | "error-toast" | "timeout"> {
  const reply = page.getByRole("button", { name: "Copy reply" }).first();
  const failed = page.getByTestId("failed-send").first();
  const toast = page.locator('[data-sonner-toast][data-type="error"]').first();
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await reply.isVisible()) return "reply";
    if (await failed.isVisible()) return "failed-send";
    if (await toast.isVisible()) return "error-toast";
    await page.waitForTimeout(500);
  }
  return "timeout";
}

export { expect, type TestUser };
