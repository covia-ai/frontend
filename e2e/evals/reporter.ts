import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import type { EvalResult } from "./fixtures";

/** One scenario run, as saved in the results file. */
export type Row = EvalResult & { repeat: number; status: TestResult["status"] };

/**
 * Gathers each scenario run's `eval-result` attachment into
 * eval-results/<timestamp>.json (git-ignored) and prints a summary: per
 * scenario, how many runs passed every fixed check.
 */
export default class EvalReporter implements Reporter {
  private rows: Row[] = [];

  onTestEnd(test: TestCase, result: TestResult) {
    const attachment = result.attachments.find((a) => a.name === "eval-result" && a.body);
    // A scenario that skipped (no model key) before recording still gets a row.
    const parsed: EvalResult = attachment?.body
      ? (JSON.parse(attachment.body.toString("utf8")) as EvalResult)
      : { set: test.parent.title, scenario: test.title, checks: [], transcript: [], durationMs: result.duration };
    this.rows.push({ ...parsed, repeat: test.repeatEachIndex, status: result.status });
  }

  onEnd(result: FullResult) {
    if (this.rows.length === 0) return;
    const dir = path.resolve("eval-results");
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `${stamp}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        { finishedAt: new Date().toISOString(), status: result.status, runs: this.rows },
        null,
        2,
      ) + "\n",
    );

    const byScenario = new Map<string, Row[]>();
    for (const row of this.rows) {
      const key = `${row.set} › ${row.scenario}`;
      byScenario.set(key, [...(byScenario.get(key) ?? []), row]);
    }
    const lines = ["", "Agent evals: fixed checks per scenario", ""];
    for (const [key, rows] of byScenario) {
      const skipped = rows.every((r) => r.status === "skipped");
      const passed = rows.filter((r) => r.status === "passed").length;
      const mark = skipped ? "SKIP" : passed === rows.length ? "PASS" : "FAIL";
      lines.push(`  ${mark}  ${passed}/${rows.length}  ${key}`);
      for (const check of rows.flatMap((r) => r.checks.filter((c) => !c.pass))) {
        lines.push(`          ✗ ${check.name}${check.detail ? `: ${check.detail}` : ""}`);
      }
    }
    lines.push("", `  Results: ${path.relative(process.cwd(), file)}`, "  Score the replies: pnpm evals:judge", "");
    console.log(lines.join("\n"));
  }

  printsToStdio() {
    return false;
  }
}
