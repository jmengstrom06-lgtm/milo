// Sorter v2 head-to-head (Dec 11). $0, no network. Run:
//   npx vite-node --config vitest.config.ts tools/sorter/v2/run.ts
//
// Honest test (nothing here is tuned on it):
//   - 5 whole problems held back (one per course): their lesson questions are only in the test.
//   - about 30% of the any-lesson, control and room lines held back (a steady hash, same every run).
//   - all 61 review hard cases (room talk that fooled the word lists) and Jake's own recorded lines.
//   - room lines in the test are paired with the lesson they share the MOST words with (the hardest case).
// The bars are picked on the training lines only (out-of-fold), then the test is scored once.
import fs from "node:fs";
import path from "node:path";
import { springProblems } from "../../../evals/materials/spring/problems";
import { lessonLine } from "../../../src/main/lessonLine";
import { lessonChance, slots, stems, type SorterModel } from "../../../src/main/sorter";
// @ts-expect-error plain JS data
import { ANY_LESSON, CONTROL_LIKE, SPECIFIC } from "./lessonLines.mjs";
// @ts-expect-error plain JS data
import { CLASS_WORDS, EVERYDAY } from "./roomLines.mjs";
// @ts-expect-error plain JS data
import { voiceLines } from "../../voice/lines.mjs";

type Row = { text: string; about: string; lesson: boolean; kind: string };
const here = __dirname;
const probs = springProblems.filter((p) => !p.held);
const aboutOf = (id: string) => {
  const p = probs.find((x) => x.id === id)!;
  return `${p.title}. ${p.text} ${p.parts.map((x) => x.ask).join(" ")}`;
};
const ABOUT = Object.fromEntries(probs.map((p) => [p.id, aboutOf(p.id)])) as Record<string, string>;
const TEST_PROBS = ["acct-bankrec", "mark-clv", "insc-sql", "engl-source", "entr-coffee-cart"];
const TRAIN_PROBS = probs.map((p) => p.id).filter((id) => !TEST_PROBS.includes(id));
const hash = (t: string) => {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619) >>> 0;
  return h;
};
const held = (t: string) => hash(t) % 10 < 3;
let seed = 11;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
/** The lesson (of these) that shares the most words with the line: the hardest place to hear it. */
const hardest = (text: string, ids: string[]) => {
  const l = stems(text);
  let best = ids[0];
  let n = -1;
  for (const id of ids) {
    const a = stems(ABOUT[id]);
    const s = [...l].filter((w) => a.has(w)).length;
    if (s > n) (n = s), (best = id);
  }
  return best;
};

const train: Row[] = [];
const test: Row[] = [];
for (const [id, lines] of Object.entries(SPECIFIC as Record<string, string[]>))
  for (const text of lines) (TEST_PROBS.includes(id) ? test : train).push({ text, about: ABOUT[id], lesson: true, kind: "specific" });
for (const text of [...(ANY_LESSON as string[]), ...(CONTROL_LIKE as string[])]) {
  if (held(text)) test.push({ text, about: ABOUT[pick(TEST_PROBS)], lesson: true, kind: "any-lesson" });
  else for (let k = 0; k < 2; k++) train.push({ text, about: ABOUT[pick(TRAIN_PROBS)], lesson: true, kind: "any-lesson" });
}
for (const [kind, list] of [["room-classwords", CLASS_WORDS], ["room-everyday", EVERYDAY]] as const)
  for (const text of list as string[]) {
    if (held(text)) test.push({ text, about: ABOUT[hardest(text, TEST_PROBS)], lesson: false, kind });
    else {
      train.push({ text, about: ABOUT[pick(TRAIN_PROBS)], lesson: false, kind });
      train.push({ text, about: ABOUT[hardest(text, TRAIN_PROBS)], lesson: false, kind });
    }
  }
// the review hard cases (never trained on), each in its hardest lesson
const v1 = fs.readFileSync(path.join(here, "../lines.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) as { text: string; label: string; kind: string }[];
const allIds = probs.map((p) => p.id);
for (const r of v1.filter((r) => r.kind === "hard")) test.push({ text: r.text, about: ABOUT[hardest(r.text, allIds)], lesson: false, kind: "review-hard" });
// Jake's own recorded lines (text only): his lesson questions in the lesson they're about; his room lines in the hardest one
const JAKE_LESSON: Record<string, string> = {
  "Why do we subtract the salvage value?": "acct-adjusting",
  "Wait, why is it only nine months?": "acct-adjusting",
  "Where did 4,500 come from?": "acct-adjusting",
  "How did you get that number?": "acct-adjusting",
  "What's the difference between FIFO and LIFO?": "acct-inventory",
  "Why is it three days and not five?": "acct-adjusting",
  "What does unearned revenue mean?": "acct-adjusting",
  "Is that the same formula as before?": "mark-clv",
  "Why do we multiply by point six five?": "mark-channel-breakeven",
};
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim(); // (what on-Mac speech-to-text gives)
const seen = new Set<string>();
for (const v of voiceLines as { text: string; expect: string }[]) {
  if (seen.has(v.text)) continue;
  seen.add(v.text);
  if (JAKE_LESSON[v.text]) test.push({ text: norm(v.text), about: ABOUT[JAKE_LESSON[v.text]], lesson: true, kind: "jake-lesson" });
  else if (v.expect === "ignore") test.push({ text: norm(v.text), about: ABOUT[hardest(v.text, allIds)], lesson: false, kind: "jake-room" });
}
// (old templated lines, optional extra training: never the hard ones, never Jake's)
const jakeTexts = new Set([...seen].map(norm));
const oldRows: Row[] = v1.filter((r) => r.kind !== "hard" && !jakeTexts.has(norm(r.text))).map((r) => ({ text: r.text, about: ABOUT[pick(TRAIN_PROBS)], lesson: r.label === "lesson", kind: "old" }));

// ---- training: logistic regression on hashed pieces, L2, equal class weight ----
const DIM = 1 << 15;
function fit(rows: Row[], context: boolean, l2 = 1e-3, epochs = 20): SorterModel {
  const w = new Float64Array(DIM);
  let bias = 0;
  const X = rows.map((r) => slots(r.text, DIM, context ? r.about : undefined));
  const Y = rows.map((r) => (r.lesson ? 1 : 0));
  const nL = Y.filter((y) => y).length;
  const cw = [rows.length / (2 * (rows.length - nL)), rows.length / (2 * nL)];
  const order = rows.map((_, i) => i);
  let lr = 0.3;
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const i of order) {
      let z = bias;
      for (const s of X[i]) z += w[s];
      const g = (1 / (1 + Math.exp(-z)) - Y[i]) * cw[Y[i]];
      bias -= lr * g;
      for (const s of X[i]) w[s] -= lr * (g + l2 * w[s]);
    }
    lr *= 0.9;
  }
  const sparse: Record<string, number> = {};
  for (let i = 0; i < DIM; i++) if (Math.abs(w[i]) >= 1e-3) sparse[i] = Math.round(w[i] * 1e4) / 1e4;
  return { v: 1, dim: DIM, bias, w: sparse, lessonAt: 0.5, roomAt: 0.5, context };
}
/** Bars from the training lines only: 5-fold out-of-fold chances. lessonAt lets through no training room line (+margin). */
function bars(rows: Row[], context: boolean, l2: number, epochs: number): { lessonAt: number; roomAt: number } {
  const oof: { p: number; lesson: boolean }[] = [];
  const fold = (r: Row) => hash(r.text) % 5;
  for (let f = 0; f < 5; f++) {
    const m = fit(rows.filter((r) => fold(r) !== f), context, l2, epochs);
    for (const r of rows.filter((r) => fold(r) === f)) oof.push({ p: lessonChance(m, r.text, r.about), lesson: r.lesson });
  }
  const roomMax = Math.max(...oof.filter((o) => !o.lesson).map((o) => o.p));
  const lessonAt = Math.min(0.995, roomMax + 0.02);
  return { lessonAt, roomAt: Math.min(lessonAt - 0.01, 0.3) };
}

type Score = { lessonPass: string; roomLeak: string; hardLeak: string; jakeLesson: string; jakeRoomLeak: string; leaks: string[]; misses: string[] };
const frac = (a: number, b: number) => `${a}/${b} (${b ? Math.round((1000 * a) / b) / 10 : 0}%)`;
function score(says: (r: Row) => boolean): Score {
  const k = (kinds: string[], lesson: boolean) => test.filter((r) => kinds.includes(r.kind) && r.lesson === lesson);
  const pass = (rows: Row[]) => rows.filter(says).length;
  const lessonRows = k(["specific", "any-lesson"], true);
  const roomRows = k(["room-classwords", "room-everyday"], false);
  const hard = k(["review-hard"], false);
  return {
    lessonPass: frac(pass(lessonRows), lessonRows.length),
    roomLeak: frac(pass(roomRows), roomRows.length),
    hardLeak: frac(pass(hard), hard.length),
    jakeLesson: frac(pass(k(["jake-lesson"], true)), k(["jake-lesson"], true).length),
    jakeRoomLeak: frac(pass(k(["jake-room"], false)), k(["jake-room"], false).length),
    leaks: test.filter((r) => !r.lesson && says(r)).map((r) => `${r.kind}: ${r.text}`),
    misses: test.filter((r) => r.lesson && !says(r)).map((r) => `${r.kind}: ${r.text}`),
  };
}

const results: Record<string, Score & { bars?: string }> = {};
results["(a) today's word-list rule"] = score((r) => lessonLine(r.text, r.about));
for (const [name, rows, context] of [
  ["(b) tiny model, line only", train, false],
  ["(c) tiny model + lesson context", train, true],
  ["(d) (c) + old templated lines", [...train, ...oldRows], true],
] as const) {
  const b = bars(rows as Row[], context, 1e-3, 20);
  const m = { ...fit(rows as Row[], context, 1e-3, 20), ...b };
  results[name] = { ...score((r) => lessonChance(m, r.text, r.about) >= m.lessonAt), bars: `lesson at ${b.lessonAt.toFixed(3)}` };
  if (name.startsWith("(c)")) {
    fs.mkdirSync(path.join(here, "out"), { recursive: true });
    fs.writeFileSync(path.join(here, "out", "model-c.json"), JSON.stringify({ ...m, bias: Math.round(m.bias * 1e4) / 1e4 }));
  }
}

const bar = (s: Score) => {
  const n = (x: string) => x.split(" ")[0].split("/").map(Number);
  const [hl] = n(s.hardLeak);
  const [rl, rn] = n(s.roomLeak);
  const [jl, jn] = n(s.jakeRoomLeak);
  const [lp, ln] = n(s.lessonPass);
  return hl === 0 && (rl + jl) / (rn + jn) < 0.01 && lp / ln >= 0.85 ? "MEETS THE BAR" : "below the bar";
};
const out: string[] = [`# Sorter v2 head-to-head`, ``, `Train: ${train.length} rows (plus ${oldRows.length} old templated rows for (d)). Test: ${test.length} rows never trained on.`, ``];
out.push(`| | lesson questions let through | room talk let through | 61 review hard cases let through | Jake's lesson questions | Jake's room lines let through | bar |`, `|---|---|---|---|---|---|---|`);
for (const [k, s] of Object.entries(results)) out.push(`| ${k} | ${s.lessonPass} | ${s.roomLeak} | ${s.hardLeak} | ${s.jakeLesson} | ${s.jakeRoomLeak} | ${bar(s)} |`);
out.push(``, `Bar: 0 hard cases, under 1% room talk (incl. Jake's), 85%+ lesson questions.`, ``);
for (const [k, s] of Object.entries(results)) out.push(`## ${k} ${s.bars ?? ""}`, `Leaks:`, ...(s.leaks.length ? s.leaks.map((l) => `- ${l}`) : ["- none"]), `Missed (first 15):`, ...s.misses.slice(0, 15).map((l) => `- ${l}`), ``);
fs.mkdirSync(path.join(here, "out"), { recursive: true });
fs.writeFileSync(path.join(here, "out", "report.md"), out.join("\n") + "\n");
fs.writeFileSync(path.join(here, "out", "rows.json"), JSON.stringify({ train, test }));
console.log(out.slice(0, 12).join("\n"));
