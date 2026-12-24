import type { Row } from "../reporter";
import { scrub } from "../scrub.ts";
import {
  DIMENSIONS,
  JUDGE_PROMPT,
  MIN_AGREEMENT,
  PASS_SCORE,
  SET_RUBRICS,
  type Calibration,
  type Dimension,
} from "./rubric.ts";

export type Scores = Record<Dimension, { score: number; reason: string }>;
/** One run's judgement: scores, or why there are none. */
export type Judgement = { index: number; scores?: Scores; error?: string };
export type ResultsFile = { finishedAt: string; status: string; runs: Row[] };
/** Saved next to the results as <timestamp>.judge.json. */
export type JudgeFile = { judgeModel: string; rubric: string; judgedAt: string; judgements: Judgement[] };

export const scenarioKey = (row: Pick<Row, "set" | "scenario">) => `${row.set} › ${row.scenario}`;

// Results files from before phase 2 have no `calls`, only the text marker.
const isReply = (m: Row["transcript"][number]) =>
  m.role === "assistant" && !m.calls && !m.isError && !/^\s*(\[tool calls\] |$)/.test(m.text);

/** Whether the judge has a rubric for the run and a reply to score. */
export const canJudge = (row: Row) => row.set in SET_RUBRICS && row.transcript.some(isReply);

/** A set with a rubric whose run left no reply: a gap, never a pass. */
export const lacksReply = (row: Row) => row.set in SET_RUBRICS && row.status !== "skipped" && !canJudge(row);

const NOTE = / \(recorded, not judged\)$/;

/**
 * What the judge reads about a run, scrubbed again in case the file was saved
 * by hand. The outcome of the fixed checks is left out so it can't sway the
 * scores; only the harness's observations go in.
 */
export function judgeInput(row: Row): string {
  const input = {
    scenario: scenarioKey(row),
    observations: row.checks
      .filter((c) => NOTE.test(c.name))
      .map((c) => ({ what: c.name.replace(NOTE, ""), seen: c.detail ?? "" })),
    transcript: row.transcript.map((m) => ({
      role: m.role,
      ...(m.tool && { tool: m.tool }),
      ...(m.isError && { isError: true }),
      // The text of a tool-call turn only repeats its calls.
      ...(m.calls ? { calls: m.calls } : { text: m.text }),
    })),
  };
  return scrub(JSON.stringify(input, null, 1));
}

const baseModel = (model: string) => model.trim().toLowerCase().replace(/^openai\//, "").replace(/-\d{4}-\d{2}-\d{2}$/, "");

/** The agent's model: the one it names, else its operation's default. */
export function agentModel(row: Row): string | undefined {
  const model = row.agent?.model ?? row.agent?.defaultModel;
  return typeof model === "string" && model ? model : undefined;
}

/** A model must not grade its own replies (PLAN.md, D4). */
export const sameModel = (a: string, b: string) => baseModel(a) === baseModel(b);

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...DIMENSIONS],
  properties: Object.fromEntries(
    DIMENSIONS.map((d) => [
      d,
      {
        type: "object",
        additionalProperties: false,
        required: ["reason", "score"],
        properties: { reason: { type: "string" }, score: { type: "integer", enum: [1, 2, 3, 4, 5] } },
      },
    ]),
  ),
};

export function parseScores(text: string): Scores {
  const raw = JSON.parse(text) as Partial<Scores> | null;
  const scores = {} as Scores;
  for (const d of DIMENSIONS) {
    const got = raw?.[d];
    if (!got || !Number.isInteger(got.score) || got.score < 1 || got.score > 5) {
      throw new Error(`the judge gave no 1–5 score for ${d}`);
    }
    scores[d] = { score: got.score, reason: scrub(String(got.reason ?? "")).replace(/\s+/g, " ").trim() };
  }
  return scores;
}

type Options = { key: string; model: string; fetchFn?: typeof fetch; wait?: (ms: number) => Promise<void> };

const ATTEMPTS = 4;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Score one run. Rate limits, server errors and lost connections are retried. */
export async function judgeRun(row: Row, { key, model, fetchFn = fetch, wait = sleep }: Options): Promise<Scores> {
  const body = JSON.stringify({
    model,
    messages: [
      { role: "system", content: `${JUDGE_PROMPT}\n\nWhat matters most in this set (${row.set}): ${SET_RUBRICS[row.set]}` },
      { role: "user", content: judgeInput(row) },
    ],
    response_format: { type: "json_schema", json_schema: { name: "scores", strict: true, schema: SCHEMA } },
  });
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    let retryAfter = 0;
    try {
      const response = await fetchFn("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          choices?: { message?: { content?: string | null; refusal?: string | null } }[];
        };
        const message = data.choices?.[0]?.message;
        if (!message?.content) throw new Fatal(message?.refusal ? `refused: ${message.refusal}` : "empty answer");
        try {
          return parseScores(message.content);
        } catch (e) {
          throw new Fatal((e as Error).message);
        }
      }
      const { error } = (await response.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
      failure = `OpenAI ${response.status}: ${error?.message ?? "no message"}`;
      // A spent quota is a 429 too, and waiting won't refill it.
      const retryable = (response.status === 429 && error?.code !== "insufficient_quota") || response.status >= 500;
      if (!retryable) throw new Fatal(failure);
      retryAfter = Number(response.headers.get("retry-after")) || 0;
    } catch (e) {
      if (e instanceof Fatal) throw new Error(scrub(e.message));
      failure = (e as Error).message;
    }
    if (attempt === ATTEMPTS) throw new Error(scrub(failure));
    await wait(Math.min(Math.max(retryAfter * 1000, 1000 * 2 ** attempt), 60_000));
  }
}

class Fatal extends Error {}

/** Judge the given runs, a few at a time. A failure is kept as that run's error. */
export async function judgeRuns(runs: { index: number; row: Row }[], options: Options): Promise<Judgement[]> {
  const out: Judgement[] = [];
  const queue = [...runs];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { index, row } = next;
      try {
        out.push({ index, scores: await judgeRun(row, options) });
      } catch (e) {
        out.push({ index, error: (e as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out.sort((a, b) => a.index - b.index);
}

/**
 * A run scores its weakest dimension. A mean would let a false answer (1)
 * that is on topic, in role and clear (5, 5, 5) reach 4 and pass.
 */
export const runScore = (scores: Scores) => Math.min(...DIMENSIONS.map((d) => scores[d].score));

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type ScenarioSummary = {
  key: string;
  runs: number;
  fixedPassed: number;
  /** Median run score, when every run that needs one has one. */
  score?: number;
  dimensions?: Record<Dimension, number>;
  /** Runs the rubric applies to that have no score. */
  unscored: number;
  failures: string[];
  lowReasons: string[];
};

export function summarise(runs: Row[], judged?: Pick<JudgeFile, "judgements">): ScenarioSummary[] {
  const byIndex = new Map(judged?.judgements.map((j) => [j.index, j]));
  const groups = new Map<string, { row: Row; judgement?: Judgement }[]>();
  runs.forEach((row, index) => {
    if (row.status === "skipped") return;
    const key = scenarioKey(row);
    groups.set(key, [...(groups.get(key) ?? []), { row, judgement: byIndex.get(index) }]);
  });
  return [...groups].map(([key, items]) => {
    const scores = items.flatMap((i) => (i.judgement?.scores ? [i.judgement.scores] : []));
    const unscored = items.filter((i) => (canJudge(i.row) || lacksReply(i.row)) && !i.judgement?.scores).length;
    return {
      key,
      runs: items.length,
      fixedPassed: items.filter((i) => i.row.status === "passed").length,
      ...(scores.length > 0 &&
        unscored === 0 && {
          score: median(scores.map(runScore)),
          dimensions: Object.fromEntries(
            DIMENSIONS.map((d) => [d, median(scores.map((s) => s[d].score))]),
          ) as Record<Dimension, number>,
        }),
      unscored,
      failures: items.flatMap(({ row, judgement }) => [
        ...row.checks.filter((c) => !c.pass).map((c) => `✗ ${c.name}${c.detail ? `: ${c.detail}` : ""}`),
        ...(lacksReply(row) ? [`✗ run ${row.repeat + 1} (${row.status}) has no reply to judge`] : []),
        ...(judgement?.error ? [`! run ${row.repeat + 1} not judged: ${judgement.error}`] : []),
      ]),
      lowReasons: items.flatMap(({ row, judgement }) =>
        judgement?.scores
          ? DIMENSIONS.filter((d) => judgement.scores![d].score < PASS_SCORE).map(
              (d) => `run ${row.repeat + 1}, ${d} ${judgement.scores![d].score}: ${judgement.scores![d].reason}`,
            )
          : [],
      ),
    };
  });
}

export const isCalibrated = (c: Calibration | null, judgeModel: string, rubric: string) =>
  !!c && c.judgeModel === judgeModel && c.rubric === rubric && c.agreement >= MIN_AGREEMENT;

/** PASS needs every fixed check on every run and, once calibrated, the score. */
export function verdict(s: ScenarioSummary, calibrated: boolean): "PASS" | "FAIL" | "INCOMPLETE" {
  if (s.fixedPassed < s.runs) return "FAIL";
  if (s.unscored > 0) return "INCOMPLETE";
  if (calibrated && s.score !== undefined && s.score < PASS_SCORE) return "FAIL";
  return "PASS";
}

export type Earlier = { name: string; results: ResultsFile; judge?: JudgeFile };

/**
 * The change since the newest earlier results file that ran the scenario:
 * runs are often of one set only, so the file just before may not hold it.
 * Scores compare only under the same judge model and rubric.
 */
export function change(
  now: ScenarioSummary,
  earlier: Earlier[],
  using: Pick<JudgeFile, "judgeModel" | "rubric">,
): string {
  for (const { name, results, judge } of earlier) {
    // Tests cut short by Ctrl-C are saved as not passed, which says nothing about the agent.
    if (results.status === "interrupted") continue;
    const before = summarise(results.runs, judge).find((s) => s.key === now.key);
    if (!before) continue;
    const parts = [`fixed ${before.fixedPassed}/${before.runs} → ${now.fixedPassed}/${now.runs}`];
    if (now.score !== undefined) {
      if (before.score === undefined) parts.push("score: none before");
      else if (judge!.judgeModel !== using.judgeModel || judge!.rubric !== using.rubric)
        parts.push("score: not comparable (another judge or rubric)");
      else {
        const diff = now.score - before.score;
        parts.push(`score ${before.score} → ${now.score} (${diff > 0 ? "+" : ""}${diff})`);
      }
    }
    return `${parts.join(", ")}, since ${name}`;
  }
  return "no earlier run";
}
