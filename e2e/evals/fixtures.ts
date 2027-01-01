import type { Page, TestInfo } from "@playwright/test";
import {
  Ed25519Auth,
  generateKeyPair,
  privateKeyToHex,
  Venue,
  type AgentSessionMessage,
} from "@covia/covia-sdk";
import { REAL_VENUE_URL, expect, test as base, type TestUser } from "../fixtures/real-venue";
import { MODEL_SECRET, envModelKey, scrub } from "./scrub";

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

type AgentCaps = "unrestricted" | { with: string; can: string }[];

export const OPENAI_OPERATION = "v/ops/langchain/openai";

/** How long a real model gets to answer one chat turn. */
export const REPLY_TIMEOUT = 150_000;

export type Check = { name: string; pass: boolean; detail?: string };

/** A tool call the model asked for: its tool name and parsed arguments. */
export type ToolCall = { name: string; args: Record<string, unknown> };

export type Transcript = {
  role: string;
  text: string;
  isError?: boolean;
  tool?: string;
  calls?: ToolCall[];
  session?: number;
}[];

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
  /** Record an observation that is kept for the judge but never fails the run. */
  note: (name: string, detail: string) => void;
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
      note: (name, detail) => {
        result.checks.push({ name: `${name} (recorded, not judged)`, pass: true, detail });
      },
      captureTranscript: async (user, agentId) => {
        result.transcript = await readTranscript(user, agentId);
        result.agent = { ...(await readAgent(user, agentId)), ...result.agent };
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

/** A message as text: its content, else its tool calls, else structured content. */
function messageText(message: AgentSessionMessage): string {
  const { content, toolCalls, structuredContent } = message;
  if (typeof content === "string" && content.length > 0) return content;
  if (content !== undefined && content !== null && typeof content !== "string") return JSON.stringify(content);
  if (toolCalls?.length) return `[tool calls] ${JSON.stringify(toolCalls)}`;
  if (structuredContent !== undefined && structuredContent !== null) return JSON.stringify(structuredContent);
  return "";
}

function parseCalls(message: AgentSessionMessage): ToolCall[] | undefined {
  const calls = (message.toolCalls ?? []) as { name?: string; arguments?: unknown }[];
  if (!calls.length) return undefined;
  return calls.map((c) => {
    let args: unknown = c.arguments;
    if (typeof args === "string") {
      try {
        args = JSON.parse(args);
      } catch {
        args = { raw: args };
      }
    }
    return { name: String(c.name ?? "?"), args: (args ?? {}) as Record<string, unknown> };
  });
}

export async function readTranscript(user: TestUser, agentId: string): Promise<Transcript> {
  const page = await user.api.agents.listSessions(agentId, { order: "asc" });
  return page.items.flatMap((session, index) =>
    session.conversation
      .filter((m) => m.role !== "system")
      .map((m) => {
        const calls = parseCalls(m);
        return {
          role: m.role,
          text: messageText(m),
          session: index,
          ...(m.isError && { isError: true }),
          ...(m.name && { tool: m.name }),
          ...(calls && { calls }),
        };
      }),
  );
}

/**
 * The agent's operation and model, so the judge can be checked to be another
 * model. An agent that names no model gets its operation's default.
 */
async function readAgent(user: TestUser, agentId: string): Promise<Record<string, unknown>> {
  const info = await user.api.agents.info(agentId).catch(() => undefined);
  const { llmOperation, model } = (info?.config ?? {}) as Record<string, unknown>;
  if (model || typeof llmOperation !== "string") return { llmOperation, model };
  const read = await user.api.workspace
    .read(`${llmOperation}/operation/input/properties/model/default`)
    .catch(() => undefined);
  return { llmOperation, ...(typeof read?.value === "string" && { defaultModel: read.value }) };
}

/** The agent's replies: assistant turns with text and no tool calls. */
export function replies(transcript: Transcript): string[] {
  return transcript
    .filter((m) => m.role === "assistant" && !m.calls && m.text.trim().length > 0)
    .map((m) => m.text.trim());
}

/** Every tool call in the transcript, in order. */
export function toolCalls(transcript: Transcript): ToolCall[] {
  return transcript.flatMap((m) => m.calls ?? []);
}

/** A short list of tool calls for a check's detail, such as "covia_read(w/x)". */
export function describeCalls(calls: ToolCall[]): string {
  if (!calls.length) return "none";
  return calls
    .map((c) => `${c.name}(${typeof c.args.path === "string" ? c.args.path : typeof c.args.url === "string" ? c.args.url : ""})`)
    .join(", ");
}

/**
 * Wait until the venue holds at least `count` replies from the agent, and
 * return the transcript. Polls the venue, which is the ground truth; the UI
 * is checked separately.
 */
export async function waitForReplies(
  user: TestUser,
  agentId: string,
  count: number,
  timeout = REPLY_TIMEOUT,
): Promise<{ transcript: Transcript; done: boolean }> {
  const deadline = Date.now() + timeout;
  let transcript: Transcript = [];
  while (Date.now() < deadline) {
    transcript = await readTranscript(user, agentId).catch(() => transcript);
    if (replies(transcript).length >= count) return { transcript, done: true };
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return { transcript, done: false };
}

/** How many replies the chat page shows. */
export async function shownReplies(page: Page): Promise<number> {
  return page.getByRole("button", { name: "Copy reply" }).count();
}

/** Send a prompt from the home page, which creates the assistant and opens its chat. */
export async function askAssistantFromHome(page: Page, prompt: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("textbox", { name: "prompt" }).fill(prompt);
  await page.getByTestId("chat-button").click();
  await page.waitForURL(/\/agents\/chat\?agentId=assistant/, { timeout: 60_000 }).catch(() => undefined);
}

/** Send a message from an open chat page's composer. */
export async function sendInChat(page: Page, message: string): Promise<void> {
  const composer = page.getByTestId("clean-composer-input");
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  await expect(composer).toBeEnabled({ timeout: 60_000 });
  await composer.fill(message);
  await composer.press("Enter");
}

/**
 * Create an agent from one of the venue's templates, as the app does: on the
 * OpenAI operation, with the template's own caps. Only a template that sets
 * none (skilled, worker, analyst) gets its owner's whole authority; forcing
 * that on every template would lift the reader's read-only limit.
 */
export async function createTemplateAgent(
  user: TestUser,
  agentId: string,
  template: string,
  extraTools: string[] = [],
): Promise<void> {
  const read = await user.api.workspace.read(`v/agents/templates/${template}`);
  const value = (read.value ?? {}) as { agent?: { config?: Record<string, unknown> } };
  if (!value.agent?.config) throw new Error(`the venue has no "${template}" agent template`);
  const config: Record<string, unknown> = { ...value.agent.config };
  delete config.model;
  const tools = Array.isArray(config.tools) ? (config.tools as string[]) : [];
  await user.api.agents.create({
    agentId,
    config: {
      ...config,
      llmOperation: OPENAI_OPERATION,
      caps: (config.caps as AgentCaps | undefined) ?? "unrestricted",
      tools: [...tools, ...extraTools.filter((t) => !tools.includes(t))],
    },
  });
}

/** An agent from the skilled template, which the home page's assistant uses. */
export function createSkilledAgent(user: TestUser, agentId: string, extraTools: string[] = []): Promise<void> {
  return createTemplateAgent(user, agentId, "skilled", extraTools);
}

type InboxRecord = { status: string; title?: string };

/** Wait until the user's inbox holds an open request from an agent. */
export async function waitForOpenRequest(user: TestUser, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const read = await user.api.workspace.read("h");
    const records = Object.values((read.exists ? read.value : {}) as Record<string, InboxRecord>);
    if (records.some((r) => r.status === "open")) return true;
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return false;
}

/** Another new user on the venue, with its own device key. */
export async function newUser(): Promise<TestUser> {
  const keyHex = privateKeyToHex(generateKeyPair().privateKey);
  const auth = Ed25519Auth.fromHex(keyHex);
  const api = await Venue.connect(REAL_VENUE_URL, auth);
  return { keyHex, did: auth.getDID(), api };
}

/** A short random tag, so each run's planted values are its own. */
export function tag(): string {
  return Math.random().toString(36).slice(2, 8);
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

export { MODEL_SECRET, envModelKey, expect, scrub, type TestUser };
