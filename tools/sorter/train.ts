// Train the sorter (src/main/sorter.ts) on tools/sorter/lines.jsonl and pick its bars. $0, no network.
//
//   npx vite-node --config vitest.config.ts tools/sorter/train.ts
//
// Honest test: whole KINDS of lines are held back, not random lines (the data is written from patterns, so a random
// split would test the patterns it already saw):
//   - every review hard case ("why did the bank debit me twice", ...): never trained on
//   - two class words per subject, and two question patterns
//   - one or two room patterns of each kind
// The held-back lines are split in two: "pick" chooses the bars, "test" is only scored. The report is on "test".
// Writes assets/sorter/model.json and tools/sorter/report.md.
import fs from "node:fs";
import path from "node:path";
import { slots, sortLine, lessonChance, type SorterModel } from "../../src/main/sorter";

type Row = { text: string; label: "lesson" | "room"; subject: string; kind: string };
const here = __dirname;
const rows: Row[] = fs.readFileSync(path.join(here, "lines.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

// ---- what is held back ----
const HELD_WORDS = ["the ledger", "inventory", "unit sales", "gross margin", "the database", "normalization", "the median", "the regression line", "the conclusion", "the evidence in paragraph two", "the lean canvas", "unit economics"];
const HELD_Q = [/what happens to .* in this step/, /is .* always calculated this way/];
const HELD_ROOM = [/said the rent is due/, /how much does .* pay for the phone/, /i'll be back after/, /why did .* go up$/, /is .* due this week/, /can i use /, /that's so funny/, /are we still going out/, /how did .* like /, /stocks fell|interest rates went up|reported higher revenue|numbers for the quarter/];
const HELD_CONTROL = ["start over", "back to the homework", "go on to the next part"];

export function heldBack(r: Row): boolean {
  const t = r.text.toLowerCase();
  if (r.kind === "hard") return true;
  if (r.label === "lesson" && (HELD_WORDS.some((w) => t.includes(w.toLowerCase())) || HELD_Q.some((q) => q.test(t)))) return true;
  if (r.label === "lesson" && r.kind === "control" && HELD_CONTROL.includes(t)) return true;
  if (r.label === "room" && HELD_ROOM.some((q) => q.test(t))) return true;
  return false;
}
/** Steady 50/50 split of the held-back lines (same each run). */
const half = (t: string) => {
  let h = 7;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return h % 2 === 0 ? "pick" : "test";
};

const train = rows.filter((r) => !heldBack(r));
const held = rows.filter(heldBack);
const pick = held.filter((r) => half(r.text) === "pick");
const test = held.filter((r) => half(r.text) === "test");

// ---- logistic regression, plain gradient steps, L2 ----
const DIM = 1 << 15;
const w = new Float64Array(DIM);
let bias = 0;
const X = train.map((r) => slots(r.text, DIM));
const Y = train.map((r) => (r.label === "lesson" ? 1 : 0));
// (classes weighted equally, so the bigger class doesn't win by size)
const nL = Y.filter((y) => y === 1).length;
const cw = [train.length / (2 * (train.length - nL)), train.length / (2 * nL)];
const L2 = 1e-4;
let lr = 0.5;
const order = train.map((_, i) => i);
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
for (let epoch = 0; epoch < 40; epoch++) {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const i of order) {
    let z = bias;
    for (const s of X[i]) z += w[s];
    const g = (1 / (1 + Math.exp(-z)) - Y[i]) * cw[Y[i]];
    bias -= lr * g;
    for (const s of X[i]) w[s] -= lr * (g + L2 * w[s]);
  }
  lr *= 0.93;
}
const sparse: Record<string, number> = {};
for (let i = 0; i < DIM; i++) if (Math.abs(w[i]) >= 1e-3) sparse[i] = Math.round(w[i] * 1e4) / 1e4;
const base: SorterModel = { v: 1, dim: DIM, bias: Math.round(bias * 1e4) / 1e4, w: sparse, lessonAt: 0.5, roomAt: 0.5 };

// ---- the bars, chosen on "pick" ----
// lessonAt: the lowest bar where NO room line in "pick" passes, plus a margin. roomAt: the highest bar where no
// lesson QUESTION in "pick" is called room (a wrongly dropped question is a miss, not a leak: less strict).
const pp = pick.map((r) => ({ r, p: lessonChance(base, r.text) }));
const roomMax = Math.max(...pp.filter((x) => x.r.label === "room").map((x) => x.p));
const lessonMin = Math.min(...pp.filter((x) => x.r.label === "lesson").map((x) => x.p));
const lessonAt = Math.min(0.99, Math.max(0.6, roomMax + 0.05));
const roomAt = Math.max(0.01, Math.min(lessonAt - 0.01, 0.5, lessonMin - 0.05));
const model: SorterModel = { ...base, lessonAt: Math.round(lessonAt * 1000) / 1000, roomAt: Math.round(roomAt * 1000) / 1000 };

// ---- score ----
type Score = { n: number; lessonRight: number; lessonN: number; roomLeak: number; roomN: number; unsure: number; leaks: string[]; misses: string[] };
export function score(m: SorterModel, set: Row[]): Score {
  const s: Score = { n: set.length, lessonRight: 0, lessonN: 0, roomLeak: 0, roomN: 0, unsure: 0, leaks: [], misses: [] };
  for (const r of set) {
    const o = sortLine(m, r.text);
    if (o.label === "unsure") s.unsure++;
    if (r.label === "lesson") {
      s.lessonN++;
      if (o.label === "lesson") s.lessonRight++;
      else s.misses.push(`${r.text} (${o.label}, ${o.p.toFixed(2)})`);
    } else {
      s.roomN++;
      if (o.label === "lesson") {
        s.roomLeak++;
        s.leaks.push(`${r.text} (${o.p.toFixed(2)})`);
      }
    }
  }
  return s;
}

if (!process.env.VITEST) {
  const out = path.join(here, "../../assets/sorter");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "model.json"), JSON.stringify(model));
  const t = score(model, test);
  const tr = score(model, train);
  const hard = score(model, rows.filter((r) => r.kind === "hard"));
  const pct = (a: number, b: number) => (b ? `${Math.round((1000 * a) / b) / 10}%` : "n/a");
  const report = [
    "# Sorter report",
    "",
    `Trained on ${train.length} lines. Held back ${held.length} (${pick.length} to pick the bars, ${test.length} to test).`,
    `Bars: lesson at ${model.lessonAt}, room at ${model.roomAt}. Model: ${Object.keys(sparse).length} weights, ${Math.round(fs.statSync(path.join(out, "model.json")).size / 1024)} KB.`,
    "",
    "## On lines it never saw (test)",
    `- Lesson lines let through: ${t.lessonRight} of ${t.lessonN} (${pct(t.lessonRight, t.lessonN)}). The rest are dropped or unsure (a miss, never a leak).`,
    `- Room lines wrongly let through: ${t.roomLeak} of ${t.roomN} (${pct(t.roomLeak, t.roomN)}).`,
    `- Unsure: ${t.unsure} of ${t.n}.`,
    "",
    `## The review hard cases (all held back): ${hard.roomLeak} of ${hard.roomN} wrongly let through`,
    "",
    `## Training lines (sanity): ${tr.lessonRight} of ${tr.lessonN} lesson, ${tr.roomLeak} of ${tr.roomN} room leaks`,
    "",
    "## Leaks (test)",
    ...(t.leaks.length ? t.leaks.map((l) => `- ${l}`) : ["- none"]),
    "",
    "## Missed lesson lines (test)",
    ...(t.misses.length ? t.misses.map((l) => `- ${l}`) : ["- none"]),
  ].join("\n");
  fs.writeFileSync(path.join(here, "report.md"), report + "\n");
  console.log(report.split("\n").slice(0, 14).join("\n"));
}
