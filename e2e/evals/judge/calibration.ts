import type { Row } from "../reporter";
import { scrub } from "../scrub.ts";
import { canJudge, runScore, scenarioKey, type Scores } from "./judge.ts";
import { DIMENSIONS, MIN_AGREEMENT, PASS_SCORE, SET_RUBRICS, type Dimension } from "./rubric.ts";

export type HandScores = { id: string; scores: Record<Dimension, number> };
/** A run by where it is saved: <results file's timestamp>#<index in runs>. */
export type Sample = { id: string; row: Row };

/** Fewer poor transcripts than this can't show that the judge catches them. */
export const MIN_POOR = 5;

/** Up to `limit` judgeable runs, spread over the scenarios. Pass the newest first. */
export function pickSamples(all: Sample[], limit: number): Sample[] {
  const groups = new Map<string, Sample[]>();
  for (const s of all) {
    if (!canJudge(s.row)) continue;
    const key = scenarioKey(s.row);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const picked: Sample[] = [];
  for (let round = 0; picked.length < limit; round++) {
    const layer = [...groups.values()].flatMap((g) => g.slice(round, round + 1));
    if (layer.length === 0) break;
    picked.push(...layer.slice(0, limit - picked.length));
  }
  return picked;
}

const HEADER = ["id", ...DIMENSIONS, "scenario"];

/** The sheet to fill in: the score columns are blank. */
export function sheetCsv(samples: Sample[]): string {
  const rows = samples.map((s) =>
    [s.id, ...DIMENSIONS.map(() => ""), `"${scenarioKey(s.row).replace(/"/g, '""')}"`].join(","),
  );
  return [HEADER.join(","), ...rows].join("\n") + "\n";
}

/** The transcripts to read while filling in the sheet, without any judge scores. */
export function sheetReading(samples: Sample[]): string {
  const parts = samples.map(({ id, row }) => {
    const turns = row.transcript
      .filter((m) => m.tool !== "pinned_context" && !m.calls?.every((c) => c.name === "pinned_context"))
      .map((m) => {
        const who = m.tool ? `tool ${m.tool}${m.isError ? " (error)" : ""}` : m.calls ? "assistant calls" : m.role;
        const text = m.calls ? m.calls.map((c) => `${c.name} ${JSON.stringify(c.args)}`).join("\n") : m.text;
        return `**${who}**\n\n${text.split("\n").map((l) => `> ${l}`).join("\n")}`;
      });
    const notes = row.checks
      .filter((c) => c.name.endsWith("(recorded, not judged)"))
      .map((c) => `- ${c.name}: ${c.detail ?? ""}`);
    return [`## ${id}`, scenarioKey(row), `_${SET_RUBRICS[row.set]}_`, ...turns, ...(notes.length ? [notes.join("\n")] : [])].join("\n\n");
  });
  return scrub(`# Transcripts to hand-score\n\n${parts.join("\n\n---\n\n")}\n`);
}

/** Read a filled-in sheet. Blank rows are left out; a half-filled one is an error. */
export function parseSheet(csv: string): HandScores[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  return lines.slice(1).flatMap((line) => {
    // Only the first columns are read, and none of them can hold a separator.
    const [id, ...cells] = line.split(/[,;\t]/).slice(0, 1 + DIMENSIONS.length).map((c) => c.replace(/"/g, "").trim());
    if (cells.every((c) => !c)) return [];
    const scores = {} as Record<Dimension, number>;
    DIMENSIONS.forEach((d, i) => {
      if (!/^[1-5]$/.test(cells[i] ?? "")) throw new Error(`${id}: ${d} needs a score from 1 to 5, not "${cells[i] ?? ""}"`);
      scores[d] = Number(cells[i]);
    });
    return [{ id, scores }];
  });
}

export type Agreement = {
  transcripts: number;
  agreed: number;
  rate: number;
  /** Transcripts the hand scores put below the pass score. */
  poor: number;
  poorCaught: number;
  perDimension: Record<Dimension, number>;
  disagreements: string[];
};

/**
 * The judge agrees on a transcript when it reaches the same pass or fail as
 * the hand scores and is within 1 point of them on every dimension.
 */
export function agreement(pairs: { id: string; hand: HandScores["scores"]; judge: Scores }[]): Agreement {
  const near = (p: (typeof pairs)[number], d: Dimension) => Math.abs(p.hand[d] - p.judge[d].score) <= 1;
  const handFails = (p: (typeof pairs)[number]) => Math.min(...DIMENSIONS.map((d) => p.hand[d])) < PASS_SCORE;
  const judgeFails = (p: (typeof pairs)[number]) => runScore(p.judge) < PASS_SCORE;
  const agrees = (p: (typeof pairs)[number]) => handFails(p) === judgeFails(p) && DIMENSIONS.every((d) => near(p, d));
  const n = pairs.length;
  const agreed = pairs.filter(agrees).length;
  const poor = pairs.filter(handFails);
  return {
    transcripts: n,
    agreed,
    rate: n ? agreed / n : 0,
    poor: poor.length,
    poorCaught: poor.filter(judgeFails).length,
    perDimension: Object.fromEntries(
      DIMENSIONS.map((d) => [d, n ? pairs.filter((p) => near(p, d)).length / n : 0]),
    ) as Record<Dimension, number>,
    disagreements: pairs
      .filter((p) => !agrees(p))
      .map(
        (p) =>
          `${p.id}: ` +
          DIMENSIONS.filter((d) => p.hand[d] !== p.judge[d].score)
            .map((d) => `${d} hand ${p.hand[d]}, judge ${p.judge[d].score} (${p.judge[d].reason})`)
            .join("; "),
      ),
  };
}

export const meetsAgreement = (a: Agreement) => a.transcripts > 0 && a.rate >= MIN_AGREEMENT;
