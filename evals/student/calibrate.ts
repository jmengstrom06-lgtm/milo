// `npm run eval:calibrate-judge -- <candidate model> [results.json ...]` : may the fake student's judge move to a
// cheaper model? Both judges (the current one and the candidate) grade the SAME saved chats (the transcripts in
// evals/results/student-*.json from earlier runs, e.g. the nightly "student" artifact), CALIBRATE_REPEAT times each
// (default 2, since a judge isn't deterministic). Agreement = both give the same verdict at the pass bar (score
// >= JUDGE_BAR). Prints "AGREEMENT <pct>% ..." and exits 0 only at 90%+ over at least 10 distinct chats AND with no chat the candidate passed that the current judge failed.
// Only then set HARNESS_JUDGE_MODEL (or HARNESS_MODEL) in the nightly. Never changes Milo's own model.
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { judgeModel, realModel } from "./ai";
import { JUDGE_BAR } from "./checks";
import { judge } from "./judge";
import { STUDENT_SUITE } from "./scenarios";
import type { ScenarioResult } from "./types";

dotenv.config({ path: path.join(__dirname, "..", "..", ".env") });

export const AGREEMENT_BAR = 0.9;
export const MIN_CHATS = 10;

export type Pair = { id: string; current: number; candidate: number };
export type Agreement = { chats: number; grades: number; lenient: number; agree: number; rate: number; meanDiff: number; passCurrent: number; passCandidate: number; ok: boolean; why: string };

/** How often two judges reach the same pass/fail verdict on the same chats. (pure) */
export function agreement(pairs: Pair[], bar = JUDGE_BAR, need = AGREEMENT_BAR, min = MIN_CHATS): Agreement {
  const pass = (n: number) => n >= bar;
  const agree = pairs.filter((p) => pass(p.current) === pass(p.candidate)).length;
  const rate = pairs.length ? agree / pairs.length : 0;
  const meanDiff = pairs.length ? pairs.reduce((n, p) => n + Math.abs(p.current - p.candidate), 0) / pairs.length : 0;
  // distinct chats, not repeats: grading 5 chats twice is still 5 chats
  const chats = new Set(pairs.map((p) => p.id)).size;
  // a cheaper judge may be stricter, never softer: one pass the current judge failed is a false pass, so no switch
  const lenient = pairs.filter((p) => pass(p.candidate) && !pass(p.current)).length;
  const ok = chats >= min && rate >= need && lenient === 0;
  const why =
    chats < min ? `only ${chats} graded chats (need ${min})` :
    lenient ? `passed ${lenient} grading${lenient > 1 ? "s" : ""} the current judge failed (must be 0)` :
    ok ? `agrees on ${Math.round(rate * 100)}% (bar ${Math.round(need * 100)}%)` : `agrees on only ${Math.round(rate * 100)}% (bar ${Math.round(need * 100)}%)`;
  return { chats, grades: pairs.length, lenient, agree, rate, meanDiff: Math.round(meanDiff * 100) / 100, passCurrent: pairs.filter((p) => pass(p.current)).length, passCandidate: pairs.filter((p) => pass(p.candidate)).length, ok, why };
}

/** The saved chats worth grading: they reached the judge (at least one Milo turn), with a scenario we still have. (pure) */
export function gradable(results: ScenarioResult[]): ScenarioResult[] {
  return results.filter((r) => r.turns?.length && r.turns.some((t) => t.milo) && STUDENT_SUITE.some((s) => s.id === r.id));
}

function resultFiles(args: string[]): string[] {
  if (args.length) return args;
  const dir = path.join(__dirname, "..", "results");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^student-\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => path.join(dir, f)) : [];
}

async function main() {
  const [candidate, ...files] = process.argv.slice(2);
  if (!candidate) return console.log("Usage: npm run eval:calibrate-judge -- <candidate model id> [student-results.json ...]"), process.exit(2);
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: can't calibrate."), process.exit(2);
  const current = judgeModel();
  const repeat = Math.max(1, Number(process.env.CALIBRATE_REPEAT ?? 2));
  const chats = resultFiles(files).flatMap((f) => gradable((JSON.parse(fs.readFileSync(f, "utf8")) as { results: ScenarioResult[] }).results ?? []));
  console.log(`Calibrating the judge: current ${current} vs candidate ${candidate}, ${chats.length} saved chats x ${repeat}`);
  const A = realModel(current);
  const B = realModel(candidate);
  const pairs: Pair[] = [];
  let usd = 0;
  for (const r of chats) {
    const s = STUDENT_SUITE.find((x) => x.id === r.id)!;
    for (let k = 0; k < repeat; k++) {
      const [a, b] = await Promise.all([judge(A, s, r.turns), judge(B, s, r.turns)]);
      usd += a.usd + b.usd;
      pairs.push({ id: r.id, current: a.score, candidate: b.score });
      console.log(`${a.score >= JUDGE_BAR === b.score >= JUDGE_BAR ? "same" : "DIFF"} ${r.id}: ${a.score} vs ${b.score}  | ${b.reason.slice(0, 100)}`);
    }
  }
  const g = agreement(pairs);
  console.log(`\nAGREEMENT ${Math.round(g.rate * 100)}% (${g.agree}/${g.chats}), mean score gap ${g.meanDiff}, passes ${g.passCurrent} vs ${g.passCandidate}. Cost $${usd.toFixed(3)}.`);
  console.log(g.ok ? `OK to switch the judge to ${candidate}: ${g.why}.` : `Keep ${current}: ${g.why}.`);
  process.exit(g.ok ? 0 : 1);
}
if (!process.env.VITEST) main().catch((e) => (console.error(e), process.exit(1)));
