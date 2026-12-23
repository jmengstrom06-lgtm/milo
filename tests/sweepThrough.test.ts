// sweepCore with the fast loop beside it: fill mode (typing into boxes) stays exactly as on main
// (tests/fixtures/sweepCoreMain.ts is main's, frozen); showing answers is handed to readThrough after the first read.
import { describe, expect, it } from "vitest";
import { sweepCore, sweepSummary, type SweepDeps, type SweepItemCore, type SweepOutcome } from "../src/main/sweepCore";
import * as main from "./fixtures/sweepCoreMain";

type Item = SweepItemCore & { id?: number };
type Through = (first: unknown) => Promise<SweepOutcome>;
type Deps = SweepDeps<Item> & { through?: Through };

const rnd = (n: number) => {
  let v = Math.imul(n ^ 0x5bd1e995, 2246822507);
  v = Math.imul(v ^ (v >>> 13), 3266489909);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
};
/** A worksheet with boxes: up to 14 questions, some that need two tries or never take, long empty stretches, quiz pages. */
function sheet(seed: number) {
  let k = 0;
  const r = () => rnd(seed * 1009 + k++), int = (n: number) => Math.floor(r() * n);
  const pageCount = r() < 0.15 ? 2 + int(2) : 1;
  let id = 0;
  const pages = Array.from({ length: pageCount }, () => {
    let y = 40 + int(200), number = 0;
    return Array.from({ length: 1 + int(pageCount > 1 ? 5 : 14) }, () => {
      number += r() < 0.07 ? 2 : 1;
      const q = { id: ++id, y, label: String(number), kind: (r() < 0.06 ? "none" : r() < 0.75 ? "type" : "choose") as Item["kind"], fails: [0, 0, 0, 0, 1, 2, 99][int(7)] };
      // now and then more empty screens than the showing loop would wait through
      y += 70 + int(380) + (r() < 0.04 ? 3500 : 0);
      return q;
    });
  });
  const startAt = r() < 0.6 ? 0 : int(1500), step = 300 + int(200), from = 1 + int(3);
  const opt = { ...(r() < 0.1 ? { start: "top" as const } : {}), ...(r() < 0.06 ? { noScroll: true } : {}), ...(r() < 0.15 ? { range: { from, to: from + int(7) } } : {}) };
  return { pages, startAt, step, opt, hasUp: r() < 0.7 };
}
function fake(w: ReturnType<typeof sheet>) {
  let page = 0, top = 0;
  const max = () => Math.max(0, Math.max(...w.pages[page].map((q) => q.y)) + 100 - 800);
  top = Math.min(w.startAt, max());
  const trace: string[] = [], filled = new Set<number>(), tries = new Map<number, number>();
  const move = (to: number) => {
    const moved = to !== top;
    top = to;
    return moved;
  };
  const deps: Deps = {
    plan: async (skip) => {
      trace.push(`plan ${page}:${top} [${skip}]`);
      const items = w.pages[page].filter((q) => q.y >= top && q.y < top + 800 && !filled.has(q.id)).map((q) => ({ id: q.id, label: q.label, answer: `a${q.id}`, kind: q.kind, later: q.kind !== "none" && q.y - top > 730 }));
      return { ok: true, items, more: top < max(), next: page < w.pages.length - 1 ? { x: 1, y: 1 } : undefined };
    },
    fill: async (i, items) => {
      trace.push(`fill ${i.id} ${i.label} of [${items.map((x) => x.label)}]`);
      if (i.kind === "none") return false;
      const q = w.pages[page].find((x) => x.id === i.id)!, t = (tries.get(q.id) ?? 0) + 1;
      tries.set(q.id, t);
      if (t <= q.fails) return true;
      filled.add(q.id);
      return true;
    },
    scroll: async () => (trace.push("scroll"), move(Math.min(top + w.step, max()))),
    ...(w.hasUp ? { up: async () => (trace.push("up"), move(Math.max(0, top - w.step))) } : {}),
    top: async () => void (trace.push("top"), (top = 0)),
    next: async () => void (trace.push("next"), page++, (top = 0)),
    stopped: () => false,
  };
  return { deps, trace };
}
/** Page 0 read a second time with nothing in between is the one difference already allowed (S5). */
const onceEach = (t: string[]) => t.filter((e, i) => !(e.startsWith("plan ") && t[i - 1] === e));

describe("fill mode: the same calls as main", () => {
  it.each([["without", false], ["with", true]])("600 worksheets with boxes, %s the fast loop", async (_n, has) => {
    const bad: string[] = [], nowhere: number[] = [];
    let kept = 0, gaps = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const w = sheet(seed), base = fake(w), now = fake(w);
      let handed = 0, readOnly = false;
      const was = await (main.sweepCore as unknown as typeof sweepCore)<Item>({ ...base.deps, onReadOnly: () => void (readOnly = true) }, { fill: true, ...w.opt });
      if (readOnly) continue; // nowhere to type: that is showing answers
      // B1: a first screen with nowhere to type is handed to the fast loop by design, whatever comes further down
      let last: Item[] = [], first: Item[] | null = null;
      const plan = now.deps.plan;
      now.deps.plan = async (skip) => {
        const p = await plan(skip);
        if (p.ok) last = p.items;
        return p;
      };
      const o = await sweepCore<Item>({ ...now.deps, ...(has ? { through: async () => ((first = last), handed++, { results: [], missed: [] }) } : {}) } as Deps, { fill: true, ...w.opt });
      if (first) {
        const none = (first as Item[]).filter((i) => i.kind === "none").length;
        expect(none, `seed ${seed}: handed over, so 70% of its first screen has nowhere to type`).toBeGreaterThanOrEqual(Math.ceil((first as Item[]).length * 0.7));
        expect((first as Item[]).length).toBeGreaterThan(0);
        nowhere.push(seed);
        continue;
      }
      kept++;
      gaps += Number(w.pages.some((p) => p.some((q, i) => i && q.y - p[i - 1].y > 3000)));
      const a = onceEach(base.trace), b = onceEach(now.trace), at = a.findIndex((e, i) => e !== b[i]);
      if (handed || at >= 0 || a.length !== b.length || JSON.stringify([was.results, was.missed, was.unseen]) !== JSON.stringify([o.results, o.missed, o.unseen])) bad.push(`seed ${seed}: handed ${handed}, step ${at}: main ${a[at]} now ${b[at]}`);
    }
    expect(bad.slice(0, 5), `${bad.length} of ${kept} differ`).toEqual([]);
    expect(kept).toBeGreaterThanOrEqual(300);
    expect(nowhere.length, `left out for a first screen with nowhere to type: seeds ${nowhere}`).toBeLessThanOrEqual(0.02 * (kept + nowhere.length));
    if (!has) expect(nowhere).toEqual([]);
    expect(gaps, "sheets with a long empty stretch").toBeGreaterThanOrEqual(30);
  }, 60_000);
});

describe("showing answers is handed over after the first read", () => {
  const items = (kind: Item["kind"], n = 3): Item[] => Array.from({ length: n }, (_, i) => ({ label: String(i + 1), answer: `a${i + 1}`, kind }));
  const run = async (first: Item[], fill: boolean) => {
    const trace: string[] = [], given: unknown[] = [];
    const out: SweepOutcome = { results: [{ label: "9", answer: "from the loop", filled: false }], missed: [], readOnly: true };
    let plans = 0;
    const o = await sweepCore<Item>(
      {
        plan: async () => (trace.push("plan"), { ok: true, items: plans++ ? [] : first.map((i) => ({ ...i })), more: true }),
        fill: async () => (trace.push("fill"), true),
        scroll: async () => (trace.push("scroll"), false),
        up: async () => (trace.push("up"), false),
        top: async () => void trace.push("top"),
        stopped: () => false,
        through: async (f: unknown) => (trace.push("through"), given.push(f), out),
      } as Deps,
      { fill }
    );
    return { o, out, trace, given };
  };
  it.each([["a page with nowhere to type", "none", true], ["asked to be shown", "none", false], ["asked to be shown, a page with boxes", "type", false]] as const)("%s: one read, then the loop", async (_n, kind, fill) => {
    const r = await run(items(kind), fill);
    expect(r.trace).toEqual(["plan", "through"]);
    expect(r.o.results).toEqual(r.out.results);
    for (const a of ["a1", "a2", "a3"]) expect(JSON.stringify(r.given[0]), "the first read counts").toContain(a);
  });
  it.each([["nowhere to type", true], ["asked to be shown", false]] as const)("in the middle of a page (%s): the loop walks up, not sweepCore", async (_n, fill) => {
    const r = await run(items("none").map((i, n) => ({ ...i, label: String(n + 5) })), fill);
    expect(r.trace).toEqual(["plan", "through"]);
  });
  it("70% of the questions with nowhere to type is enough; fewer is a page to fill", async () => {
    expect((await run([...items("none", 7), ...items("type", 3)], true)).trace).toContain("through");
    expect((await run([...items("none", 6), ...items("type", 4)], true)).trace).not.toContain("through");
  });
});

describe("A4: showing answers, 6 looks in a row without a question and he is done", () => {
  const go = async (fill: boolean, pages: (n: number) => Item[]) => {
    let n = 0, at = 0;
    const o = await sweepCore<Item>(
      { plan: async () => (n++, { ok: true, items: pages(at), more: true }), fill: async () => true, scroll: async () => (at++, true), top: async () => void (at = 0), stopped: () => false },
      { fill, start: "top" }
    );
    return { o, n };
  };
  it("after at least one was found", async () => {
    const r = await go(false, (at) => (at === 0 ? [{ label: "1", answer: "x", kind: "none" }] : []));
    expect(r.n).toBeLessThanOrEqual(7);
    expect(r.o.results).toHaveLength(1);
  });
  it("5 empty looks are not the end", async () => {
    const r = await go(false, (at) => (at === 0 || at === 6 ? [{ label: at ? "2" : "1", answer: "x", kind: "none" }] : []));
    expect(r.o.results.map((x) => x.label)).toEqual(["1", "2"]);
  });
  it("never in fill mode", async () => {
    const r = await go(true, (at) => (at === 0 || at === 12 ? [{ label: at ? "2" : "1", answer: "x", kind: "type" }] : []));
    expect(r.o.results.map((x) => x.label)).toContain("2");
  });
});

describe("a part he could not read is said plainly", () => {
  it("names the question it comes after; no em dash", () => {
    const o = { results: ["1", "2", "3"].map((l) => ({ label: l, answer: "x", filled: false })), missed: [], readOnly: true, unread: ["3"] } as SweepOutcome;
    const s = sweepSummary(o, false);
    expect(s).toMatch(/(couldn't|could not) read/i);
    expect(s).toMatch(/after (number |question )?3\b/i);
    expect(s).not.toContain("—");
  });
});
