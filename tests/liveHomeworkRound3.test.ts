// PR H round 3 (last round). Fuzzy matching hid real questions, so:
//   T1 fill mode IS the base (3bb6623); the one difference allowed is that page 0 is not read twice.
//   T2 show / read-only mode leaves an item out only when it is strictly one already shown.
//   T3 no early stop. T4 the answered list goes in show mode only.
// The base is frozen in tests/fixtures/sweepCoreBase.ts and run beside the real one on seeded random worksheets.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));

import { sweepPlan } from "../src/main/brain";
import * as core from "../src/main/sweepCore";
import { sweepCore, sweepSummary, type SweepItemCore, type SweepOutcome } from "../src/main/sweepCore";
import * as base from "./fixtures/sweepCoreBase";

type Item = SweepItemCore & { id?: number };
type Core = typeof sweepCore;
const CORES = { base: base.sweepCore as unknown as Core, head: sweepCore };

// ---------------------------------------------------------------------------------------------
// seeded fake worksheets
/** A number in [0, 1) that depends only on its arguments: the fake never depends on how often it was asked. */
function hash(...xs: (number | string)[]): number {
  let h = 2166136261;
  for (const c of xs.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Q = {
  id: number;
  y: number;
  kind: SweepItemCore["kind"];
  printed: boolean;
  label: string; // printed label, or the box suffix of an unprinted one
  texts: string[] | null; // the wordings it is read as
  answers: string[];
  fails: number; // typing attempts that don't stick
  refuses: boolean; // and whether fill() admits it
};
type World = {
  seed: number;
  pages: Q[][];
  view: number;
  step: number;
  startAt: number;
  hasUp: boolean;
  obeys: boolean; // the model leaves out what it was told to
  listsFilled: boolean; // the model sometimes returns a box that is already filled
  lies: boolean; // more_below is wrong now and then
  globalNumbers: boolean; // made-up numbers run on, or restart at 1 each look
  failPlanAt?: number; // the read fails once this many boxes are filled
  opt: { start?: "here" | "top"; noScroll?: boolean; range?: { from: number; to: number } };
};

const THINGS = ["apples", "tickets", "bolts", "chairs", "stamps", "bricks", "lamps", "crates"];
const PLACES = ["bakery", "theater", "warehouse", "school", "museum", "garage", "library", "market"];
const SHORT = ["Which of the following statements is true?", "True or false?", "Explain your answer.", "Find the area of the figure."];

function worksheet(seed: number, mode: "fill" | "show"): World {
  let k = 0;
  const r = () => hash(seed, "gen", k++);
  const int = (n: number) => Math.floor(r() * n);
  const pageCount = r() < 0.15 ? 2 + int(2) : 1;
  const unprintedSheet = r() < 0.35;
  const allNone = mode === "show" && r() < 0.5;
  let id = 0;
  const pages: Q[][] = [];
  for (let p = 0; p < pageCount; p++) {
    const qs: Q[] = [];
    let y = 40 + int(200);
    let number = 0;
    const n = 1 + int(pageCount > 1 ? 5 : 14);
    for (let i = 0; i < n; i++) {
      number = number > 0 && r() < 0.15 ? 1 : number + (r() < 0.07 ? 2 : 1); // a new section, or a gap
      const printed = !unprintedSheet && r() < 0.95;
      const split = r() < 0.08 ? 2 : 1;
      const shared = r() < 0.12; // short, number-free words that other questions have too
      for (let b = 0; b < split; b++) {
        id++;
        const value = id * 7 + 100;
        const thing = THINGS[id % THINGS.length], place = PLACES[(id * 3) % PLACES.length];
        const long = `A small ${place} counts ${value} ${thing} on the shelf and then receives ${id + 2} more boxes of them before closing time. How many ${thing} are there in all?`;
        const text = shared ? SHORT[int(SHORT.length)] : long;
        const texts = [text, text.replace("A small", "A"), text.replace(" before closing time", ""), text.replace("How many", "So how many"), text.slice(0, -20)];
        const suffix = split > 1 ? (b ? " bottom" : " top") : "";
        const noText = printed && pageCount === 1 && r() < 0.05;
        const kind: Q["kind"] = allNone ? "none" : r() < 0.05 ? "none" : r() < 0.7 ? "type" : r() < 0.5 ? "choose" : "select";
        const f = r();
        qs.push({
          id,
          y,
          kind,
          printed,
          label: printed ? `${number}${suffix}` : suffix,
          texts: noText ? null : texts,
          answers: [String(value), `x = ${value}`, `${value}.0`],
          fails: f < 0.8 ? 0 : f < 0.88 ? 1 : f < 0.93 ? 2 : 99,
          refuses: r() < 0.4,
        });
        y += split > 1 ? 60 : 0;
      }
      y += 70 + int(380);
    }
    // a printed label with no words can't be told from another with the same label, so it must be alone
    for (const q of qs) if (!q.texts && qs.some((o) => o !== q && o.label === q.label)) q.texts = [`Box ${q.id} of the form. How many is that?`];
    pages.push(qs);
  }
  const range = r() < 0.18 ? { from: 1 + int(3), to: 0 } : undefined;
  if (range) range.to = range.from + int(7);
  const startOpt = r();
  return {
    seed,
    pages,
    view: 800,
    step: 300 + int(200),
    startAt: r() < 0.6 ? 0 : int(1500),
    hasUp: r() < 0.7,
    obeys: r() < 0.6,
    listsFilled: r() < 0.15,
    lies: r() < 0.5,
    globalNumbers: r() < 0.3,
    failPlanAt: mode === "fill" && r() < 0.05 ? 1 + int(5) : undefined,
    opt: { ...(startOpt < 0.1 ? { start: "top" as const } : {}), ...(r() < 0.06 ? { noScroll: true } : {}), ...(range ? { range } : {}) },
  };
}

function fakePage(w: World) {
  let page = 0;
  const maxTop = () => Math.max(0, Math.max(...w.pages[page].map((q) => q.y)) + 100 - w.view);
  let top = Math.min(w.startAt, maxTop());
  const filled = new Set<number>();
  const tries = new Map<number, number>();
  /** distinct questions that were handed to fill (shown to the student) */
  const shown = new Set<number>();
  const trace: string[] = [];
  let plans = 0;
  let toldAnswered = 0;
  let readOnly = false; // an early return (a failed read) carries no readOnly flag of its own
  const state = () => `${page}:${top}:${filled.size}`;
  const deps = {
    plan: async (skip: string[], answered?: { label: string; question?: string }[]) => {
      plans++;
      toldAnswered += answered?.length ?? 0;
      trace.push(`plan ${state()} skip=[${skip}]`);
      if (w.failPlanAt !== undefined && filled.size >= w.failPlanAt) return { ok: false as const, text: "couldn't see the page" };
      const visible = w.pages[page].filter((q) => q.y >= top && q.y < top + w.view);
      let n = w.globalNumbers ? w.pages[page].filter((q) => q.y < top).length : 0;
      const items: Item[] = [];
      for (const q of visible) {
        if (filled.has(q.id) && !(w.listsFilled && hash(w.seed, "again", q.id, top) < 0.5)) continue;
        const label = q.printed ? q.label : `${++n}${q.label}`;
        const read = q.texts ? Math.floor(hash(w.seed, "word", q.id, state()) * q.texts.length) : 0;
        // half the reads are the first wording again
        const text = q.texts?.[hash(w.seed, "drift", q.id, state()) < 0.5 ? 0 : read];
        const answer = q.answers[hash(w.seed, "answer", q.id, state()) < 0.8 ? 0 : read % q.answers.length];
        if (w.obeys) {
          // a sensible model: it leaves out only what really was shown before
          const listed = (q.printed && skip.includes(label)) || !!answered?.some((a) => a.label === label && a.question === text);
          if (listed && shown.has(q.id)) continue;
        }
        items.push({ id: q.id, label, answer, kind: q.kind, printed: q.printed, ...(text ? { question: text } : {}), later: q.kind !== "none" && q.y - top > w.view - 70 });
      }
      const below = top < maxTop();
      return {
        ok: true as const,
        items,
        more: w.lies && hash(w.seed, "lie", state()) < 0.35 ? !below : below,
        next: page < w.pages.length - 1 ? { x: 1, y: 1 } : undefined,
      };
    },
    fill: async (it: Item, items: Item[]) => {
      trace.push(`fill ${it.id} "${it.label}" ${it.answer} ${it.kind} of [${items.map((i) => i.label)}]`);
      shown.add(it.id!);
      if (it.kind === "none") return false;
      const q = w.pages[page].find((x) => x.id === it.id)!;
      const t = (tries.get(q.id) ?? 0) + 1;
      tries.set(q.id, t);
      if (t <= q.fails) return !q.refuses;
      filled.add(q.id);
      return true;
    },
    scroll: async () => {
      const to = Math.min(top + w.step, maxTop());
      const moved = to !== top;
      top = to;
      trace.push(`scroll ${moved}`);
      return moved;
    },
    ...(w.hasUp
      ? {
          up: async () => {
            const to = Math.max(0, top - w.step);
            const moved = to !== top;
            top = to;
            trace.push(`up ${moved}`);
            return moved;
          },
        }
      : {}),
    top: async () => void ((top = 0), trace.push("top")),
    next: async () => void (page++, (top = 0), trace.push("next")),
    stopped: () => false,
    onReadOnly: () => void (readOnly = true),
  };
  return { deps, shown, trace, filled, plans: () => plans, toldAnswered: () => toldAnswered, readOnly: () => readOnly };
}

/** The same look twice with the screen unmoved in between (an "up" that didn't move is nothing) counts once:
 *  that is the page 0 allowance, and the only one. */
const onceEach = (trace: string[]) => trace.filter((e) => e !== "up false").filter((e, i, t) => !(e.startsWith("plan ") && t[i - 1] === e));

async function both(w: World, fill: boolean) {
  const run = async (c: Core) => {
    const f = fakePage(w);
    const o = await c<Item>(f.deps, { fill, ...w.opt });
    return { f, o };
  };
  return { base: await run(CORES.base), head: await run(CORES.head) };
}
type Run = Awaited<ReturnType<typeof both>>["base"];

/** What differs between the base and the real one in fill mode. Empty = the same. */
function fillDifference({ base: b, head: h }: { base: Run; head: Run }): string[] {
  const out: string[] = [];
  const cmp = (what: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${what}: base ${JSON.stringify(x)?.slice(0, 300)} head ${JSON.stringify(y)?.slice(0, 300)}`);
  };
  const fills = (r: Run) => r.f.trace.filter((e) => e.startsWith("fill "));
  cmp("fills", fills(b), fills(h));
  cmp("results", b.o.results, h.o.results);
  cmp("missed", b.o.missed, h.o.missed);
  cmp("unseen", b.o.unseen, h.o.unseen);
  cmp("flags", [b.o.readOnly, b.o.unchecked, b.o.error, b.o.empty], [h.o.readOnly, h.o.unchecked, h.o.error, h.o.empty]);
  cmp("sentence", base.sweepSummary(b.o as base.SweepOutcome, true), sweepSummary(h.o, true));
  const bt = onceEach(b.f.trace), ht = onceEach(h.f.trace);
  const at = bt.findIndex((e, i) => e !== ht[i]);
  if (at >= 0 || bt.length !== ht.length) cmp(`walk at step ${at}`, bt.slice(Math.max(0, at - 1), at + 3), ht.slice(Math.max(0, at - 1), at + 3));
  if (h.f.plans() > b.f.plans() || h.f.plans() < b.f.plans() - 2) out.push(`reads: base ${b.f.plans()} head ${h.f.plans()}`);
  if (h.f.toldAnswered()) out.push("fill mode sent an answered list");
  return out;
}

/** What show mode lost that the base had. Empty = nothing. */
function showLoss(w: World, { base: b, head: h }: { base: Run; head: Run }): string[] {
  const out: string[] = [];
  if (b.o.error || b.o.empty || h.o.error || h.o.empty) {
    if (!!h.o.error !== !!b.o.error || !!h.o.empty !== !!b.o.empty) out.push("one failed and the other didn't");
    return out;
  }
  const lost = [...b.f.shown].filter((id) => !h.f.shown.has(id));
  if (lost.length) out.push(`never shown: ${lost.join(",")}`);
  const all = w.pages.flat();
  // every question shown is on the final card (a half hidden box never reached fill, so it isn't in `shown`)
  const answers = new Set(h.o.results.map((r) => r.answer));
  const gone = [...h.f.shown].filter((id) => !all[id - 1].answers.some((a) => answers.has(a)));
  if (gone.length) out.push(`shown but not on the card: ${gone.join(",")} card=${JSON.stringify(h.o.results.map((r) => [r.label, r.answer]))}`);
  const labels = h.o.results.map((r) => r.label);
  if (new Set(labels).size !== labels.length) out.push(`two cards under one label: ${labels}`);
  return out;
}

const SEEDS = Array.from({ length: 700 }, (_, i) => i + 1);

describe("T1: fill mode is the base, line for line (seeded random worksheets)", () => {
  it("same fills, results, missed, unseen, sentence and walk", async () => {
    const bad: string[] = [];
    const saw = { kept: 0, reused: 0, unprinted: 0, split: 0, failed: 0, later: 0, range: 0, next: 0, lies: 0, missed: 0, unseen: 0, saved: 0 };
    for (const seed of SEEDS) {
      const w = worksheet(seed, "fill");
      const r = await both(w, true);
      if (r.base.f.readOnly()) continue; // the page took no typing: that is show mode, below
      const d = fillDifference(r);
      if (d.length) bad.push(`seed ${seed}: ${d[0]}`);
      const qs = w.pages.flat();
      saw.kept++;
      saw.reused += Number(w.pages.some((p) => new Set(p.map((q) => q.label)).size < p.length && p.some((q) => q.printed)));
      saw.unprinted += Number(qs.some((q) => !q.printed));
      saw.split += Number(qs.some((q) => / (top|bottom)$/.test(q.label)));
      saw.failed += Number(qs.some((q) => q.fails && r.base.f.shown.has(q.id)));
      saw.later += Number(r.base.f.plans() > 2);
      saw.range += Number(!!w.opt.range);
      saw.next += Number(r.base.f.trace.includes("next"));
      saw.lies += Number(w.lies);
      saw.missed += Number(r.base.o.missed.length > 0);
      saw.unseen += Number(!!r.base.o.unseen?.length);
      saw.saved += Number(r.base.f.plans() > r.head.f.plans());
    }
    expect(bad.slice(0, 8), `${bad.length} of ${saw.kept} worksheets differ`).toEqual([]);
    // the sheets really do reach the hard places
    expect(saw.kept).toBeGreaterThanOrEqual(300);
    for (const k of ["reused", "unprinted", "split", "failed", "later", "range", "next", "lies", "missed", "unseen"] as const) expect(saw[k], k).toBeGreaterThanOrEqual(20);
  }, 60_000);
});

describe("T2: show mode never leaves out a question the base showed (seeded random worksheets)", () => {
  it("shown ones are all shown, all on the card, each under its own label", async () => {
    const bad: string[] = [];
    let kept = 0, typed = 0;
    for (const seed of SEEDS) {
      const w = worksheet(seed, "show");
      // half the sheets with nowhere to type go in as "do my homework" (read-only), the rest as "show me"
      const readOnlyRun = w.pages.flat().every((q) => q.kind === "none") && seed % 2 === 0;
      const r = await both(w, readOnlyRun);
      kept++;
      typed += Number(readOnlyRun);
      const d = showLoss(w, r);
      if (d.length) bad.push(`seed ${seed}${readOnlyRun ? " (read-only)" : ""}: ${d[0]}`);
    }
    expect(bad.slice(0, 8), `${bad.length} of ${kept} worksheets lost something`).toEqual([]);
    expect(kept).toBeGreaterThanOrEqual(300);
    expect(typed).toBeGreaterThanOrEqual(50);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// every pair the two reviews caught being merged or skipped: each is two questions
const STORE = "A store sells a jacket for 80 dollars and then marks it down by 25 percent for the holiday weekend.";
const BALL = "A ball is dropped from 45 meters and falls freely until it hits the ground below.";
const LINE = (m: number, b: number) => `What is the equation of the line with slope ${m} and y-intercept ${b} in slope-intercept form?`;
const MC = (m: number, b: number, c: string) => `Which equation has a slope of ${m} and a y-intercept of ${b} when it is graphed? ${c}`;
const TRI = (v: string) => `A triangle has vertices at ${v}. What is the area of the triangle in square units?`;

const PAIRS: [string, string, string, string, string][] = [
  ["price / before the markdown", `${STORE} What is the price?`, "60", `${STORE} What is the price before the markdown?`, "80"],
  ["total cost / after tax", `${STORE} What is the total cost?`, "60", `${STORE} What is the total cost after 8 percent tax?`, "64.8"],
  ["speed / speed halfway down", `${BALL} What is its speed?`, "30", `${BALL} What is its speed halfway down?`, "21"],
  ["summer / winter", "According to the passage, which statement best describes how the author feels about city parks in the summer?", "B", "According to the passage, which statement best describes how the author feels about city parks in the winter?", "B"],
  ["taller / shorter", "What is the probability that a randomly chosen adult from this large sample is taller than 70 inches?", "B", "What is the probability that a randomly chosen adult from this large sample is shorter than 70 inches?", "B"],
  ["older / younger", "Based on the reading, it is fair to say that the main character trusts her older brother.", "True", "Based on the reading, it is fair to say that the main character trusts her younger brother.", "True"],
  ["same stem, same letter", "Which of the following statements is true?", "B", "Which of the following statements is true?", "B"],
  ["which is a noun", "Which of these is a noun?", "C", "Which of these is a noun?", "C"],
  ["true or false", "True or false?", "True", "True or false?", "True"],
  ["upward parabolas", "Consider the quadratic function f(x) = 2x^2 + 3x + 1. Does its graph open upward or downward?", "upward", "Consider the quadratic function f(x) = 3x^2 + 2x + 1. Does its graph open upward or downward?", "upward"],
  ["line equations", LINE(2, 3), "y = 2x + 3", LINE(3, 2), "y = 3x + 2"],
  ["car / boat", "A car drives 120 miles in 2 hours on the highway. What is its average speed in miles per hour?", "60", "A boat covers 120 miles in 2 hours on calm water. What is its average speed in miles per hour?", "60 mph"],
  ["same letter, swapped slopes", MC(2, 3, "A y=2x+3 B y=3x+2 C y=2x-3"), "A", MC(3, 2, "A y=3x+2 B y=2x+3 C y=3x-2"), "A"],
  ["2+2 / 2x2", "What is 2 + 2?", "4", "What is 2 × 2?", "4"],
  ["3+5 / 5+3", "Simplify 3 + 5.", "8", "Simplify 5 + 3.", "8"],
  ["8-3+2 / 8+2-3", "Evaluate 8 - 3 + 2.", "7", "Evaluate 8 + 2 - 3.", "7"],
  ["two figures", "Is this triangle acute, right, or obtuse?", "acute", "Is this triangle acute, right, or obtuse?", "acute"],
  ["same words, another answer", "Find the area of the figure.", "12", "Find the area of the figure.", "15"],
  ["cash / on account", "On March 5 the company buys 500 dollars of supplies with cash. Should the Supplies account be debited or credited?", "debited", "On March 5 the company buys 500 dollars of supplies on account. Should the Supplies account be debited or credited?", "Debited"],
  ["mean 50 / mean 25", "A population has mean 50 and standard deviation 10 and the sample size is 25. What is the standard error of the sample mean?", "2", "A population has mean 25 and standard deviation 10 and the sample size is 25. What is the standard error of the sample mean?", "2"],
  ["all heads / any heads", "Flip a fair coin 3 times and win 5 dollars if all are heads. Is this a fair game to play for 1 dollar?", "no", "Flip a fair coin 3 times and win 5 dollars if any is heads. Is this a fair game to play for 1 dollar?", "no"],
  ["two triangles", TRI("(1, 2), (4, 6) and (1, 6)"), "6", TRI("(2, 1), (6, 4) and (6, 1)"), "6"],
  ["capital / play", "What is the capital of France?", "Paris", "Solve 3x + 7 = 22.", "5"],
];

/** A document that can't be typed into: what the model returns at each scroll spot. */
function looks(list: Item[][], more: (i: number) => boolean = (i) => i < list.length - 1) {
  let pos = 0;
  const shown: Item[] = [];
  return {
    shown,
    deps: {
      plan: async () => ({ ok: true as const, items: list[pos].map((i) => ({ ...i })), more: more(pos) }),
      fill: async (i: Item) => (shown.push(i), false),
      scroll: async () => (pos < list.length - 1 ? (pos++, true) : false),
      top: async () => void (pos = 0),
      stopped: () => false,
    },
  };
}
const item = (label: string, question: string, answer: string, printed = false): Item => ({ label, question, answer, printed, kind: "none" });

describe("T2: every pair from the two reviews is shown separately", () => {
  const WAYS: [string, string, string, boolean][] = [
    ["no printed numbers", "1", "1", false],
    ["printed 3 and 4", "3", "4", true],
    ["printed 1 twice (two sections)", "1", "1", true],
  ];
  for (const [name, qa, aa, qb, ab] of PAIRS)
    it(name, async () => {
      const lost: string[] = [];
      for (const [way, la, lb, printed] of WAYS)
        for (const fill of [true, false])
          for (const together of [true, false])
            for (const flip of [false, true]) {
              const two = [item(la, qa, aa, printed), item(lb, qb, ab, printed)];
              if (flip) two.reverse();
              const f = looks(together ? [two] : two.map((i) => [i]));
              const o = await sweepCore<Item>(f.deps, { fill });
              const got = o.results.map((r) => r.answer);
              const labels = new Set(o.results.map((r) => r.label));
              if (got.join("|") !== two.map((i) => i.answer).join("|") || labels.size !== 2 || f.shown.length !== 2)
                lost.push(`${way}, ${together ? "one screen" : "a scroll apart"}, fill=${fill}, flip=${flip}: ${JSON.stringify(got)}`);
            }
      expect(lost).toEqual([]);
    });

  it("an information slide with no question between two problems does not end the sweep", async () => {
    const a = item("1", "A hall has 14 rows of 18 seats. How many seats are there?", "252");
    const b = item("1", "Renting costs 1350 dollars and programs cost 400 dollars. What is the total?", "1750");
    for (const fill of [true, false]) {
      const o = await sweepCore<Item>(looks([[a], [a], [], [], [], [b]], () => false).deps, { fill });
      expect(o.results.map((r) => r.answer)).toEqual(["252", "1750"]);
    }
  });
});

// the reviews' fill mode breakages: each must behave exactly as the base does
describe("T1: the fill mode cases from the two reviews", () => {
  type FQ = { id: string; label: string; q: string[]; a: string[]; y: number; kind?: Item["kind"]; lost?: number };
  const N = (id: string, label: string, q: string | string[], a: string | string[], y: number, x: Partial<FQ> = {}): FQ => ({ id, label, q: [q].flat(), a: [a].flat(), y, ...x });
  async function same(qs: FQ[], opt: { fill?: boolean; range?: { from: number; to: number } } = {}) {
    const run = async (c: Core) => {
      let top = 0, n = 0;
      const filled = new Set<string>(), tries = new Map<string, number>(), did: string[] = [];
      const end = Math.max(...qs.map((q) => q.y)) + 100;
      // the wording depends on how often the page was typed into and where it is, never on how often it was read
      const step = (to: number) => {
        const moved = to !== top;
        top = to;
        return moved;
      };
      const o = await c<Item & { key: string }>(
        {
          plan: async (skip) => ({
            ok: true as const,
            more: top + 800 < end,
            items: qs
              .filter((q) => q.y >= top && q.y < top + 800 && !filled.has(q.id) && !skip.includes(q.label))
              .map((q) => {
                const k = tries.get(q.id) ?? 0;
                n++;
                return { key: q.id, label: q.label, question: q.q[k % q.q.length], answer: q.a[k % q.a.length], printed: true, kind: q.kind ?? "type", later: (q.kind ?? "type") !== "none" && q.y - top > 730 };
              }),
          }),
          fill: async (i) => {
            did.push(`${i.key}@${i.label}=${i.answer}`);
            if (i.kind === "none") return false;
            const t = (tries.get(i.key) ?? 0) + 1;
            tries.set(i.key, t);
            if (t > (qs.find((q) => q.id === i.key)!.lost ?? 0)) filled.add(i.key);
            return true;
          },
          scroll: async () => step(Math.min(top + 440, Math.max(0, end - 800))),
          up: async () => step(Math.max(0, top - 440)),
          top: async () => void (top = 0),
          stopped: () => false,
        },
        { fill: true, ...opt }
      );
      return { did, results: o.results, missed: o.missed, unseen: o.unseen, said: (c === CORES.base ? base.sweepSummary : sweepSummary)(o as SweepOutcome & base.SweepOutcome, !o.readOnly) };
    };
    expect(await run(CORES.head)).toEqual(await run(CORES.base));
  }
  const S = "Which organelle makes most of the cell's energy?";
  const drift = [`${S} A. nucleus stores DNA B. mitochondria C. ribosome`, `${S} A. the nucleus B. mitochondria C. ribosome builds proteins`];
  const essay = ["In two sentences, explain why the Roman Republic fell.", "Explain why the Roman Republic fell."];
  const why = ["Civil wars and ambitious generals.", "Power moved to generals after civil wars."];
  const later = () => [N("q1", "1", "Who wrote Hamlet?", "Shakespeare", 100), N("q2", "2", "What is 9 x 7?", "63", 400), N("q3", "3", drift, "B", 760, { kind: "choose" }), N("q4", "4", "What is 8 x 7?", "56", 950), N("q5", "5", "What is 6 x 7?", "42", 1150)];

  it("D1: a half hidden multiple choice, reworded", () => same(later()));
  it("D2: the same with 'do 1 to 4'", () => same(later(), { range: { from: 1, to: 4 } }));
  it("D3: the same with 'do 1 to 5'", () => same(later(), { range: { from: 1, to: 5 } }));
  it("D4: a box that never keeps the click: one number, said once", () => same([N("q1", "1", "Who wrote Hamlet?", "Shakespeare", 100), N("q3", "2", drift, "B", 300, { kind: "choose", lost: 99 })]));
  it("D5: an essay box that loses its text", () => same([N("q1", "1", "Who wrote Hamlet?", "Shakespeare", 100), N("q2", "2", essay, why, 300, { lost: 99 })]));
  it("D6: a half hidden essay", () => same([N("q1", "1", "Who wrote Hamlet?", "Shakespeare", 100), N("q2", "2", essay, why, 760), N("q3", "3", "What is 6 x 7?", "42", 950)], { range: { from: 1, to: 3 } }));
  it("a box that takes on the second try", () => same([N("q1", "1", "What is 9 x 7?", "63", 100), N("q2", "2", drift, "B", 300, { kind: "choose", lost: 1 })]));
  it("sections that restart at 1", () => same([N("a", "1", "What is the capital of France?", "Paris", 60), N("b", "2", "What is the capital of Spain?", "Madrid", 260), N("c", "1", "Solve 3x + 7 = 22.", "5", 900), N("d", "2", "Solve 2x + 4 = 18.", "7", 1100)]));
});

// ---------------------------------------------------------------------------------------------
// the real deck
const OPENING = "An IT team is tasked with enhancing a website for a new product introduction.";
const ONE = `${OPENING} Based on discussions and specifications, the team believes the development task will take somewhere 50 and 200 hours to complete with around 150 hours as the most likely completion time. What is the probability the task will take between 100 and 160 hours? p(100 < x < 160) = ? Use the picture and your knowledge of continuous probability distributions to solve. Also, what is the mean completion time?`;
const TWO = `${OPENING} Based on discussions and specifications, the team believes the development task times follow a bell curve shape with mean and standard deviation of 150 hours and 20 hours, respectively. What is the probability the task will take between 160 and 180 hours? p(160 < x < 180) = ? Use the standard normal tables and your knowledge of continuous probability distributions to solve.`;
/** Small cuts of the full read: each only loses something. */
const cuts = (full: string, more: [string, string][]) => [
  full,
  full.replace(/ p\(\d+ < x < \d+\) = \?/, ""),
  full.replace("Based on discussions and specifications, the team", "The team"),
  full.replace("Based on discussions and specifications, the team", "The team").replace(/ p\(\d+ < x < \d+\) = \?/, ""),
  full.replace(/p\((\d+) < x < (\d+)\)/, "p($1 ≤ x ≤ $2)"),
  ...more.map(([from, to]) => full.replace(from, to)),
];
const CUTS1 = cuts(ONE, [[" to complete", ""], ["Also, what", "What"]]);
const CUTS2 = cuts(TWO, [[", respectively", ""]]);
const ANS1 = ["0.62, mean 133.33 hours", "0.62; mean 133.3 hours", "62%, mean 133.33 hours", "P(100 < x < 160) = 0.62, mean 133.33 hours", "0.62 and 133.33"];
const ANS2 = ["0.2417", "0.242", "24.17%", "P(160 < x < 180) = 0.2417"];

describe("T2: the real deck ends with exactly two results", () => {
  const SCREENS = [[1, 2], [2], [1, 2], [1, 2], [2], [2], [2]];
  const deck = (wording: "same" | "cut", numbers: "restart" | "run on", printed: boolean, shift = 0) => {
    let seen = 0;
    return SCREENS.map((screen, at) =>
      screen.map((slide, i) => {
        const texts = slide === 1 ? CUTS1 : CUTS2;
        const answers = slide === 1 ? ANS1 : ANS2;
        const first = at === 0;
        const k = seen + shift;
        const label = numbers === "restart" ? String(i + 1) : String(seen + 1);
        seen++;
        return item(label, wording === "same" || first ? texts[0] : texts[k % texts.length], first ? answers[0] : answers[k % answers.length], printed);
      })
    );
  };
  it("the cuts are real and keep every number outside p()", () => {
    for (const c of [CUTS1, CUTS2]) expect(new Set(c).size).toBe(c.length);
  });
  for (const wording of ["same", "cut"] as const)
    for (const numbers of ["restart", "run on"] as const)
      for (const fill of [true, false])
        it(`${wording} wording, numbers ${numbers}, ${fill ? "do my homework" : "show me"}`, async () => {
          for (let shift = 0; shift < 12; shift++) {
            const o = await sweepCore<Item>(looks(deck(wording, numbers, false, shift)).deps, { fill });
            expect(o.results.map((r) => [r.label, r.answer.match(/0\.62|62%|24\.17|0\.24/)?.[0] !== undefined]), `shift ${shift}: ${JSON.stringify(o.results)}`).toEqual([["1", true], ["2", true]]);
            expect(o.results[0].answer).toMatch(/62/);
            expect(o.results[1].answer).toMatch(/24/);
            if (fill) expect(sweepSummary(o, true)).toBe("This page can't be typed into, so both answers are on the card.");
          }
        });
  it("printed by mistake: duplicates are allowed, losing either is not", async () => {
    for (const numbers of ["restart", "run on"] as const) {
      const o = await sweepCore<Item>(looks(deck("cut", numbers, true)).deps, { fill: false });
      expect(o.results.some((r) => /62/.test(r.answer))).toBe(true);
      expect(o.results.some((r) => /24/.test(r.answer))).toBe(true);
    }
  });
  it("slide 1 and slide 2 are never the same, however cut", () => {
    for (const a of CUTS1) for (const b of CUTS2) expect(core.sameQuestion(item("1", a, "0.62"), item("1", b, "0.62")), `${a} / ${b}`).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// sameQuestion, rule by rule
const same = (qa: string | undefined, qb: string | undefined, aa = "3600", ab = aa, x: Partial<Item> = {}, y: Partial<Item> = x): boolean => {
  const a: Item = { label: "1", question: qa, answer: aa, printed: false, kind: "none", ...x };
  const b: Item = { label: "1", question: qb, answer: ab, printed: false, kind: "none", ...y };
  const r = core.sameQuestion(a, b);
  expect(core.sameQuestion(b, a), `order must not matter: ${qa} [${aa}] / ${qb} [${ab}]`).toBe(r);
  return r;
};
const Q = "A community theater sells 240 tickets at 15 dollars each for its spring show in the town hall. How much money does the theater collect from ticket sales?";
const EXPR = "Simplify the expression 3x + 7 - 2 and then give the value when x equals 4. What number do you get at the end?";

describe("sameQuestion a: both texts, 8 or more distinct words and a number", () => {
  it("the very same long question is the same", () => expect(same(Q, Q)).toBe(true));
  it("a missing text is never strictly the same", () => {
    expect(same(Q, undefined)).toBe(false);
    expect(same(Q, undefined, "3600", "3600", { label: "1" }, { label: "2" })).toBe(false);
  });
  it("short text is always a new question", () => {
    for (const q of ["What is the sum of 15 and 240?", "What is 17 multiplied by 6?", "Solve 3x + 7 = 22."]) expect(same(q, q), q).toBe(false);
  });
  it("text with no number is always a new question", () => {
    const q = Q.replace("240 tickets at 15 dollars each", "many tickets at some price");
    expect(same(q, q)).toBe(false);
  });
});

describe("sameQuestion b: numbers and operators in order, words missing on one side only", () => {
  const yes: [string, string, string][] = [
    ["punctuation and case", Q, Q.toUpperCase().replace(/\./g, ";")],
    ["'also'", Q, Q.replace("How much", "Also, how much")],
    ["a, an, the, of", Q, Q.replace("for its spring", "for its own of the spring").replace("own ", "")],
    ["thousands comma", Q.replace("240", "1240"), Q.replace("240", "1,240")],
    ["<= and its symbol", "Find every whole number x where 3x + 4 <= 19 and x is greater than 0.", "Find every whole number x where 3x + 4 ≤ 19 and x is greater than 0."],
    ["a p( ... ) expression left out", ONE, ONE.replace(" p(100 < x < 160) = ?", "")],
    ["one word missing", Q, Q.replace(" spring", "")],
    ["cut at the end after the ask", `${Q} This page counts toward the final grade in this class.`, `${Q} This page counts toward the final grade in`],
  ];
  it.each(yes)("same: %s", (_n, a, b) => expect(same(a, b)).toBe(true));
  const no: [string, string, string][] = [
    ["numbers swapped", Q, Q.replace("240 tickets at 15", "15 tickets at 240")],
    ["another number", Q, Q.replace("240", "250")],
    ["another operator", EXPR, EXPR.replace("+ 7 - 2", "+ 7 + 2")],
    ["operators swapped", EXPR, EXPR.replace("+ 7 - 2", "- 7 + 2")],
    ["one word swapped for another", Q, Q.replace("spring", "autumn")],
    ["a small word swapped", Q, Q.replace("in the town", "near the town")],
    ["more than 15% of the words missing", Q, Q.replace(" for its spring show in the town hall", "")],
    ["cut before the ask", Q, Q.slice(0, Q.indexOf("How much"))],
  ];
  it.each(no)("different: %s", (_n, a, b) => expect(same(a, b)).toBe(false));
});

describe("sameQuestion c: the asking sentence has the same words, numbers and operators", () => {
  it("two more words in the ask (well under 15%)", () => expect(same(Q, Q.replace("ticket sales?", "ticket sales after tax?"))).toBe(false));
  it("one word gone from the ask", () => expect(same(Q, Q.replace("How much money does", "How much does"))).toBe(false));
  it("the same words gone from the story are fine", () => expect(same(Q, Q.replace(" in the town hall", " in the hall"))).toBe(true));
});

describe("sameQuestion d: the answers agree", () => {
  const yes: [string, string][] = [
    ["3600", "3,600"],
    ["3600", "3620"],
    ["24.17%", "0.2417"],
    ["x = 3600", "3600"],
    ["P(x < 5) = 0.62", "0.62"],
    ["y = 2x + 3", "y=2x+3"],
    ["B", "B"],
    ["True", "True"],
    ["debited", "Debited"],
  ];
  it.each(yes)("same: %s / %s", (a, b) => expect(same(Q, Q, a, b)).toBe(true));
  const no: [string, string][] = [
    ["3600", "4000"],
    ["12 and 3600", "3600 and 12"],
    ["y = 2x + 3", "y = 3x + 2"],
    ["y = 2x + 3", "y = 2x - 3"],
    ["x + 2", "y + 2"],
    ["B", "C"],
    ["True", "False"],
    ["yes", "no"],
    ["debited", "credited"],
  ];
  it.each(no)("different: %s / %s", (a, b) => expect(same(Q, Q, a, b)).toBe(false));
});

describe("labels", () => {
  const p = (label: string): Partial<Item> => ({ label, printed: true });
  it("two different printed labels are never the same", () => expect(same(Q, Q, "3600", "3600", p("3"), p("4"))).toBe(false));
  it("same printed label: strictly the same, or no texts, is the same", () => {
    expect(same(Q, Q, "3600", "3600", p("3"))).toBe(true);
    expect(same(undefined, undefined, "B", "C", p("3"))).toBe(true);
  });
  it("same printed label, otherwise its own", () => {
    expect(same(Q, Q.replace("spring", "autumn"), "3600", "3600", p("3"))).toBe(false);
    expect(same("Explain your answer.", "Explain your answer please.", "a", "a", p("3"))).toBe(false);
  });
  it("two items on one look are never the same", async () => {
    for (const printed of [false, true])
      for (const fill of [true, false]) {
        const f = looks([[item("1", Q, "3600", printed), item("2", Q, "3600", printed)]]);
        expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.label)).toEqual(["1", "2"]);
        const g = looks([[item("1", Q, "3600", printed), item("1", Q, "3600", printed)]]);
        const o = await sweepCore<Item>(g.deps, { fill });
        expect(new Set(o.results.map((r) => r.label)).size).toBe(2);
        expect(g.shown).toHaveLength(2);
      }
  });
  it("strictly the same one, seen again after a scroll, is shown once", async () => {
    for (const printed of [false, true]) {
      const f = looks([[item("1", Q, "3600", printed)], [item("1", Q, "3,600", printed)]]);
      expect((await sweepCore<Item>(f.deps, { fill: false })).results).toHaveLength(1);
      expect(f.shown).toHaveLength(1);
    }
  });
});

describe("T3: no early stop", () => {
  for (const fill of [true, false])
    it(`walks to the end like the base (${fill ? "read-only" : "show"})`, async () => {
      const a = item("1", Q, "3600"), b = item("1", EXPR, "9");
      const f = looks([[a], [a], [a], [a], [a], [b]], () => false);
      expect((await sweepCore<Item>(f.deps, { fill })).results.map((r) => r.answer)).toEqual(["3600", "9"]);
    });
});

// ---------------------------------------------------------------------------------------------
describe("T4: the prompt", () => {
  const realKey = process.env.ANTHROPIC_API_KEY;
  afterEach(() => {
    vi.unstubAllGlobals();
    if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = realKey;
  });
  it("skip one only if it is the very same question; when unsure, include it", async () => {
    let system = "";
    process.env.ANTHROPIC_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: { body: string }) => {
      system = (JSON.parse(init.body).system as { text: string }[]).map((x) => x.text).join("");
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "worksheet", input: { questions: [], more_below: false } }], usage: {} }), { status: 200 });
    }));
    await sweepPlan("aGk=", { width: 1280, height: 800 }, [], "do my homework", "Jake", { answered: [{ label: "1", question: Q }] });
    expect(system).toMatch(/very same question/i);
    expect(system).toMatch(/(unsure|not sure|in doubt)[^.]*include/i);
  });
});
