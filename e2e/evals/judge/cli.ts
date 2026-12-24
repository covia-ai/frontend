import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MODEL_SECRET, envModelKey } from "../scrub.ts";
import {
  MIN_POOR,
  agreement,
  meetsAgreement,
  parseSheet,
  pickSamples,
  sheetCsv,
  sheetReading,
  type Sample,
} from "./calibration.ts";
import {
  agentModel,
  canJudge,
  change,
  isCalibrated,
  judgeRuns,
  sameModel,
  summarise,
  verdict,
  type Earlier,
  type JudgeFile,
  type ResultsFile,
} from "./judge.ts";
import { CALIBRATION, DEFAULT_JUDGE_MODEL, DIMENSIONS, MIN_AGREEMENT, PASS_SCORE, RUBRIC_VERSION } from "./rubric.ts";
import type { Row } from "../reporter";

// The LLM judge for saved eval runs (e2e/README.md). By hand only, never in CI.

const USAGE = `Usage:
  pnpm evals:judge [results.json]   score a results file (default: the newest)
  pnpm evals:judge sheet [count]    write a sheet to hand-score (default: 30 transcripts)
  pnpm evals:judge calibrate        compare the judge with the filled-in sheet`;

const DIR = path.resolve("eval-results");
const SHEET = path.join(DIR, "calibration", "scores.csv");
const READING = path.join(DIR, "calibration", "transcripts.md");
const model = process.env.EVAL_JUDGE_MODEL?.trim() || DEFAULT_JUDGE_MODEL;

const rel = (file: string) => path.relative(process.cwd(), file);
const judgePath = (results: string) => results.replace(/\.json$/, ".judge.json");
const readJson = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;

/** Results files in a directory, newest first: their names are timestamps. */
function resultsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-.*Z\.json$/.test(f))
    .sort()
    .reverse()
    .map((f) => path.join(dir, f));
}

function requireKey(): string {
  const key = envModelKey();
  if (!key) throw new Error(`${MODEL_SECRET} is not set. See e2e/README.md.`);
  return key;
}

/** Stop when the judge would grade its own model; say so when that can't be checked. */
function checkModels(rows: Row[]) {
  const own = rows.map(agentModel).find((m) => m && sameModel(m, model));
  if (own) throw new Error(`The agent runs on ${own}, so ${model} can't judge it. Set EVAL_JUDGE_MODEL to another model.`);
  const unknown = rows.filter((r) => !agentModel(r)).length;
  if (unknown) {
    console.log(`  Note: ${unknown} of ${rows.length} runs don't record the agent's model. Check that it wasn't ${model}.`);
  }
}

async function judge(file: string): Promise<number> {
  const results = readJson<ResultsFile>(file);
  const runs = results.runs.map((row, index) => ({ index, row })).filter(({ row }) => canJudge(row));
  console.log(`\nAgent evals: ${rel(file)}, judged by ${model} (rubric ${RUBRIC_VERSION})\n`);
  let judged: JudgeFile = { judgeModel: model, rubric: RUBRIC_VERSION, judgedAt: new Date().toISOString(), judgements: [] };
  if (runs.length) {
    checkModels(runs.map((r) => r.row));
    judged = { ...judged, judgements: await judgeRuns(runs, { key: requireKey(), model }) };
    if (judged.judgements.some((j) => j.scores)) writeFileSync(judgePath(file), JSON.stringify(judged, null, 2) + "\n");
  } else {
    console.log("  No run here has a reply to judge.\n");
  }

  const earlier: Earlier[] = resultsFiles(path.dirname(file))
    .filter((f) => path.basename(f) < path.basename(file))
    .map((f) => ({
      name: path.basename(f, ".json"),
      results: readJson<ResultsFile>(f),
      ...(existsSync(judgePath(f)) && { judge: readJson<JudgeFile>(judgePath(f)) }),
    }));
  const calibrated = isCalibrated(CALIBRATION, model, RUBRIC_VERSION);
  let ok = true;
  for (const s of summarise(results.runs, judged)) {
    const mark = verdict(s, calibrated);
    if (mark !== "PASS") ok = false;
    const score = s.score === undefined ? "score –" : `score ${s.score}`;
    console.log(`  ${mark}  fixed ${s.fixedPassed}/${s.runs}  ${score}  ${s.key}`);
    if (s.dimensions) console.log(`          ${DIMENSIONS.map((d) => `${d} ${s.dimensions![d]}`).join(", ")}`);
    for (const line of [...s.failures, ...s.lowReasons]) console.log(`          ${line}`);
    console.log(`          change: ${change(s, earlier, judged)}`);
  }
  console.log(
    calibrated
      ? `\n  PASS needs every fixed check on every run and a median score of ${PASS_SCORE} or more.`
      : "\n  This judge isn't calibrated, so scores are for information and only the fixed checks decide PASS.",
  );
  if (judged.judgements.some((j) => j.scores)) console.log(`  Scores and reasons: ${rel(judgePath(file))}`);
  console.log("");
  return ok ? 0 : 1;
}

function allSamples(): Sample[] {
  return resultsFiles(DIR).flatMap((f) =>
    readJson<ResultsFile>(f).runs.map((row, index) => ({ id: `${path.basename(f, ".json")}#${index}`, row })),
  );
}

function sheet(count: number): number {
  if (existsSync(SHEET)) throw new Error(`${rel(SHEET)} already exists. Move it away to start a new one.`);
  const samples = pickSamples(allSamples(), count);
  if (!samples.length) throw new Error("No saved run has a reply to score. Run pnpm test:evals first.");
  mkdirSync(path.dirname(SHEET), { recursive: true });
  writeFileSync(READING, sheetReading(samples));
  writeFileSync(SHEET, sheetCsv(samples));
  console.log(`\n  ${samples.length} transcripts to read: ${rel(READING)}\n  Fill in 1–5 per column:  ${rel(SHEET)}`);
  if (samples.length < count) console.log(`  Only ${samples.length} of ${count} are saved so far. More runs of pnpm test:evals add more.`);
  console.log("  Then: pnpm evals:judge calibrate\n");
  return 0;
}

async function calibrate(): Promise<number> {
  if (!existsSync(SHEET)) throw new Error(`No ${rel(SHEET)}. Run pnpm evals:judge sheet first.`);
  const hand = parseSheet(readFileSync(SHEET, "utf8"));
  if (!hand.length) throw new Error(`${rel(SHEET)} has no scores yet.`);
  const byId = new Map(allSamples().map((s) => [s.id, s.row]));
  const runs = hand.map(({ id }, index) => {
    const row = byId.get(id);
    if (!row) throw new Error(`${id} is in the sheet, but its results file is gone.`);
    return { index, row };
  });
  console.log(`\nCalibrating ${model} (rubric ${RUBRIC_VERSION}) on ${hand.length} hand-scored transcripts\n`);
  checkModels(runs.map((r) => r.row));
  const judgements = await judgeRuns(runs, { key: requireKey(), model });
  const failed = judgements.filter((j) => !j.scores);
  if (failed.length) {
    throw new Error(`${failed.length} transcripts weren't judged, so there is no result. First: ${failed[0].error}`);
  }
  const a = agreement(judgements.map((j) => ({ ...hand[j.index], hand: hand[j.index].scores, judge: j.scores! })));
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  for (const line of a.disagreements) console.log(`  differs  ${line}`);
  console.log(`\n  Agreement: ${a.agreed}/${a.transcripts} (${pct(a.rate)}); ${pct(MIN_AGREEMENT)} needed`);
  console.log(`  Within 1 point: ${DIMENSIONS.map((d) => `${d} ${pct(a.perDimension[d])}`).join(", ")}`);
  console.log(`  Poor transcripts (hand score under ${PASS_SCORE}) the judge also failed: ${a.poorCaught}/${a.poor}`);
  if (a.poor < MIN_POOR) {
    console.log(`  Warning: only ${a.poor} poor transcripts. A judge that passes everything would score well here; add some bad replies.`);
  }
  if (meetsAgreement(a)) {
    const record = { judgeModel: model, rubric: RUBRIC_VERSION, agreement: Math.round(a.rate * 1000) / 1000, transcripts: a.transcripts };
    console.log(`\n  To let scores decide PASS, record this in e2e/evals/PLAN.md and set CALIBRATION in e2e/evals/judge/rubric.ts to:\n  ${JSON.stringify(record)}\n`);
    return 0;
  }
  console.log("\n  Below the bar: revise the rubric or change the judge model, then calibrate again.\n");
  return 1;
}

async function main(args: string[]): Promise<number> {
  const [command, extra] = args;
  if (command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command === "sheet") {
    const count = Number(extra ?? 30);
    if (!Number.isInteger(count) || count < 1) throw new Error(USAGE);
    return sheet(count);
  }
  if (command === "calibrate") return calibrate();
  const file = command ? path.resolve(command) : resultsFiles(DIR)[0];
  if (!file) throw new Error("No results yet. Run pnpm test:evals first.");
  if (!existsSync(file)) throw new Error(`No such results file: ${command}\n${USAGE}`);
  if (file.endsWith(".judge.json")) throw new Error("That is a scores file. Pass the results file it was made from.");
  return judge(file);
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: Error) => {
    console.error(e.message);
    process.exitCode = 2;
  },
);
