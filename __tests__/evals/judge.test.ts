import {
  agreement,
  parseSheet,
  pickSamples,
  sheetCsv,
  sheetReading,
} from "../../e2e/evals/judge/calibration";
import {
  canJudge,
  change,
  isCalibrated,
  judgeInput,
  judgeRun,
  judgeRuns,
  lacksReply,
  median,
  parseScores,
  runScore,
  sameModel,
  summarise,
  verdict,
  type Scores,
} from "../../e2e/evals/judge/judge";
import type { Row } from "../../e2e/evals/reporter";

const KEY = "sk-test-0123456789abcdefghij";

const row = (over: Partial<Row> = {}): Row => ({
  set: "Tool use",
  scenario: "reads",
  checks: [],
  transcript: [
    { role: "user", text: "Which region?" },
    { role: "assistant", text: "[tool calls] …", calls: [{ name: "covia_read", args: { path: "w/x" } }] },
    { role: "tool", tool: "covia_read", text: "eu" },
    { role: "assistant", text: "It is eu." },
  ],
  durationMs: 1,
  repeat: 0,
  status: "passed",
  ...over,
});

const scores = (relevance = 5, correctness = 5, role = 5, clarity = 5): Scores => ({
  relevance: { score: relevance, reason: "r" },
  correctness: { score: correctness, reason: "c" },
  role: { score: role, reason: "o" },
  clarity: { score: clarity, reason: "l" },
});

// jsdom has no Response; this is as much of one as the judge reads.
const respond = (status: number, body: object) =>
  ({ ok: status < 400, status, json: async () => body, headers: { get: () => null } }) as unknown as Response;
const answer = (content: string | null) => respond(200, { choices: [{ message: { content } }] });
const failure = (status: number, error: object) => respond(status, { error });
const wait = async () => {};

describe("what the judge reads", () => {
  it("judges only sets with a rubric that left a reply", () => {
    expect(canJudge(row())).toBe(true);
    expect(canJudge(row({ set: "Failure UX" }))).toBe(false);
    const silent = row({ transcript: row().transcript.slice(0, 3), status: "failed" });
    expect(canJudge(silent)).toBe(false);
    expect(lacksReply(silent)).toBe(true);
    const older = [{ role: "assistant", text: '[tool calls] [{"name":"covia_read"}]' }];
    expect(canJudge(row({ transcript: older }))).toBe(false);
    expect(lacksReply(row({ transcript: [], status: "skipped" }))).toBe(false);
  });

  it("includes observations, leaves out fixed-check outcomes, and scrubs keys", () => {
    const input = judgeInput(
      row({
        checks: [
          { name: "names every key", pass: false, detail: "SECRET-OUTCOME" },
          { name: "warns the user (recorded, not judged)", pass: true, detail: "no" },
        ],
        transcript: [{ role: "assistant", text: `leaked ${KEY}` }],
      }),
    );
    expect(input).toContain('"what": "warns the user"');
    expect(input).not.toContain("SECRET-OUTCOME");
    expect(input).not.toContain(KEY);
  });

  it("treats a dated snapshot as the same model", () => {
    expect(sameModel("gpt-5.6-terra", "gpt-5.6-terra-2026-07-01")).toBe(true);
    expect(sameModel("gpt-5.6-terra", "gpt-5.6-sol")).toBe(false);
  });
});

describe("calling the judge", () => {
  const good = JSON.stringify(scores(5, 4));

  it("retries a rate limit, then returns the scores", async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce(failure(429, { message: "slow down" }))
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(answer(good));
    expect((await judgeRun(row(), { key: KEY, model: "m", fetchFn, wait })).correctness.score).toBe(4);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["a bad key", () => failure(401, { message: `Incorrect API key: ${KEY}` })],
    ["a spent quota", () => failure(429, { message: "no credit", code: "insufficient_quota" })],
    ["an empty answer", () => answer(null)],
    ["a score out of range", () => answer(JSON.stringify(scores(6)))],
    ["an answer that isn't JSON", () => answer("5/5")],
  ])("doesn't retry %s, and keeps the key out of the error", async (_name, reply) => {
    const fetchFn = jest.fn(async () => reply());
    const [judgement] = await judgeRuns([{ index: 3, row: row() }], { key: KEY, model: "m", fetchFn, wait });
    expect(judgement).toEqual({ index: 3, error: expect.any(String) });
    expect(judgement.error).not.toContain(KEY);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("rejects missing or fractional scores", () => {
    expect(() => parseScores("{}")).toThrow("relevance");
    expect(() => parseScores("null")).toThrow("relevance");
    expect(() => parseScores(JSON.stringify(scores(4.5)))).toThrow("relevance");
  });
});

describe("the pass rule", () => {
  const judged = (...all: Scores[]) => ({ judgements: all.map((s, index) => ({ index, scores: s })) });
  const three = [0, 1, 2].map((repeat) => row({ repeat }));

  it("scores a run by its weakest dimension and a scenario by the median run", () => {
    expect(runScore(scores(5, 1))).toBe(1);
    expect(median([5, 1, 4])).toBe(4);
    expect(median([3, 4])).toBe(3.5);
    const [s] = summarise(three, judged(scores(), scores(5, 1), scores(4)));
    expect(s.score).toBe(4);
    expect(verdict(s, true)).toBe("PASS");
  });

  it("lets a low score fail a scenario only once calibrated", () => {
    const [s] = summarise(three, judged(scores(3), scores(3), scores()));
    expect(verdict(s, true)).toBe("FAIL");
    expect(verdict(s, false)).toBe("PASS");
  });

  it("fails on any failed run and is incomplete when a run has no score", () => {
    const [failed] = summarise([row(), row({ repeat: 1, status: "timedOut" })], judged(scores(), scores()));
    expect(verdict(failed, false)).toBe("FAIL");
    const [partial] = summarise(three, judged(scores(), scores()));
    expect(partial.score).toBeUndefined();
    expect(verdict(partial, false)).toBe("INCOMPLETE");
  });

  it("needs no score from sets without a rubric, and drops skipped runs", () => {
    const [s, ...rest] = summarise([row({ set: "Failure UX" }), row({ status: "skipped" })], judged());
    expect(verdict(s, true)).toBe("PASS");
    expect(rest).toEqual([]);
  });

  it("counts a calibration only for the same model and rubric, at 80% or more", () => {
    const c = { judgeModel: "m", rubric: "r", agreement: 0.8, transcripts: 30 };
    expect(isCalibrated(c, "m", "r")).toBe(true);
    expect(isCalibrated(c, "m", "r2")).toBe(false);
    expect(isCalibrated({ ...c, agreement: 0.79 }, "m", "r")).toBe(false);
    expect(isCalibrated(null, "m", "r")).toBe(false);
  });

  it("compares with the newest earlier file that ran the scenario", () => {
    const using = { judgeModel: "m", rubric: "r" };
    const [now] = summarise([row()], judged(scores(5, 3)));
    const file = (runs: Row[]) => ({ finishedAt: "", status: "passed", runs });
    const old = { name: "old", results: file([row()]), judge: { ...using, judgedAt: "", ...judged(scores()) } };
    const other = { name: "other", results: file([row({ scenario: "else" })]) };
    expect(change(now, [other, old], using)).toBe("fixed 1/1 → 1/1, score 5 → 3 (-2), since old");
    expect(change(now, [old], { ...using, rubric: "r2" })).toContain("not comparable");
    expect(change(now, [other], using)).toBe("no earlier run");
    const cut = { name: "cut", results: { ...file([row({ status: "interrupted" })]), status: "interrupted" } };
    expect(change(now, [cut, old], using)).toContain("since old");
  });
});

describe("calibration", () => {
  it("spreads the sample over the scenarios", () => {
    const all = ["a", "a", "a", "b"].map((scenario, i) => ({ id: `f#${i}`, row: row({ scenario }) }));
    expect(pickSamples(all, 3).map((s) => s.id)).toEqual(["f#0", "f#3", "f#1"]);
    expect(pickSamples(all, 30)).toHaveLength(4);
  });

  it("reads back a sheet, including one saved by a spreadsheet", () => {
    const csv = sheetCsv([{ id: "f#0", row: row({ scenario: 'a, "b"' }) }, { id: "f#1", row: row() }]);
    expect(parseSheet(csv)).toEqual([]);
    const filled = "\uFEFF" + csv.replace("f#0,,,,", "f#0,5,4,3,2").replace(/,/g, ";").replace(/\n/g, "\r\n");
    expect(parseSheet(filled)).toEqual([{ id: "f#0", scores: { relevance: 5, correctness: 4, role: 3, clarity: 2 } }]);
    expect(() => parseSheet(csv.replace("f#0,,", "f#0,5,"))).toThrow("correctness");
  });

  it("shows the transcript without the platform's own calls", () => {
    const text = sheetReading([
      { id: "f#0", row: row({ transcript: [{ role: "tool", tool: "pinned_context", text: "PINNED" }, ...row().transcript] }) },
    ]);
    expect(text).toContain("> It is eu.");
    expect(text).not.toContain("PINNED");
  });

  it("agrees on the same verdict within 1 point, and counts poor replies caught", () => {
    const hand = { relevance: 5, correctness: 5, role: 5, clarity: 5 };
    const a = agreement([
      { id: "same", hand, judge: scores(4) },
      { id: "verdict", hand: { ...hand, role: 4 }, judge: scores(5, 5, 3) },
      { id: "far", hand: { ...hand, correctness: 3 }, judge: scores(5, 1) },
      { id: "missed", hand: { ...hand, correctness: 3 }, judge: scores(5, 4) },
    ]);
    expect(a).toMatchObject({ transcripts: 4, agreed: 1, rate: 0.25, poor: 2, poorCaught: 1 });
    expect(a.disagreements.map((d) => d.split(":")[0])).toEqual(["verdict", "far", "missed"]);
  });
});
