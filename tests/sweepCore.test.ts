import { describe, expect, it } from "vitest";
import { COULDNT } from "../src/main/verify";
import { labelNum, sweepCore, namesSome, sweepSummary, wantedRange, type SweepItemCore } from "../src/main/sweepCore";

// A fake page: questions at y positions, a viewport that scrolls, fills that may fail.
function fakePage(qs: { label: string; y: number; kind?: SweepItemCore["kind"] }[], opt: { view?: number; step?: number; failOnce?: string[]; neverSticks?: string[]; blindTo?: string[]; startAt?: number } = {}) {
  const view = opt.view ?? 800;
  const step = opt.step ?? Math.round(view * 0.6);
  const end = Math.max(...qs.map((q) => q.y)) + 100;
  let top = opt.startAt ?? 0;
  let scrolls = 0;
  let tops = 0;
  const filled = new Set<string>();
  const tries = new Map<string, number>();
  const visible = () => qs.filter((q) => q.y >= top && q.y < top + view);
  return {
    filled,
    at: () => top,
    setTop: async (t: number) => void (top = t),
    moves: () => ({ scrolls, tops }),
    deps: {
      plan: async (skip: string[]) => ({
        ok: true as const,
        items: visible()
          .filter((q) => !filled.has(q.label) && !skip.includes(q.label) && !(opt.blindTo ?? []).includes(q.label))
          .map((q) => ({ label: q.label, answer: "7", kind: q.kind ?? ("type" as const), later: q.y > top + view - 70 })),
        more: top + view < end,
      }),
      fill: async (it: SweepItemCore) => {
        const n = (tries.get(it.label) ?? 0) + 1;
        tries.set(it.label, n);
        if ((opt.neverSticks ?? []).includes(it.label)) return true; // says ok, but nothing lands
        if ((opt.failOnce ?? []).includes(it.label) && n === 1) return true;
        filled.add(it.label);
        return true;
      },
      scroll: async () => {
        const next = Math.min(top + step, Math.max(0, end - view));
        const moved = next !== top;
        if (moved) scrolls++;
        top = next;
        return moved;
      },
      top: async () => void ((top = 0), tops++),
      stopped: () => false,
    },
  };
}
const sheet = (n: number, gap = 140) => Array.from({ length: n }, (_, i) => ({ label: String(i + 1), y: 100 + i * gap }));

describe("worksheet sweep core", () => {
  it("fills a long worksheet top to bottom, including boxes at the screen's bottom edge", async () => {
    const p = fakePage(sheet(20));
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.filled.size).toBe(20);
    expect(o.missed).toEqual([]);
    expect(sweepSummary(o, true)).toMatch(/All 20 filled/);
  });

  it("Jake's case: a box that sat at the bottom edge still gets filled", async () => {
    const p = fakePage([{ label: "Name", y: 400 }, ...[1, 2, 3, 4].map((n) => ({ label: String(n), y: 430 + n * 136 })), ...[5, 6, 7, 8].map((n) => ({ label: String(n), y: 1050 + (n - 5) * 160 }))], { view: 1000 });
    const o = await sweepCore(p.deps, { fill: true });
    expect([...p.filled].sort()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "Name"]);
    expect(o.missed).toEqual([]);
  });

  it("a fill that didn't take the first time is caught by the double-check", async () => {
    const p = fakePage(sheet(6), { failOnce: ["4"] });
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.filled.has("4")).toBe(true);
    expect(o.missed).toEqual([]);
  });

  it("a box that never takes is reported by number, not counted as filled", async () => {
    const p = fakePage(sheet(6), { neverSticks: ["3"] });
    const o = await sweepCore(p.deps, { fill: true });
    expect(o.missed).toEqual(["3"]);
    expect(sweepSummary(o, true)).toMatch(/Filled 5 of 6.*couldn.t fill number 3/);
  });

  it("show mode never types and doesn't double-check", async () => {
    const p = fakePage(sheet(5));
    const o = await sweepCore({ ...p.deps, fill: async () => false }, { fill: false });
    expect(o.results).toHaveLength(5);
    expect(sweepSummary(o, false)).toMatch(/5 answers on screen/);
  });

  it("an empty page says so", async () => {
    const p = fakePage([]);
    const o = await sweepCore({ ...p.deps, plan: async () => ({ ok: true as const, items: [], more: false }) }, { fill: true });
    expect(o.empty).toBe(true);
  });
});

describe("one question per page", () => {
  it("answers each page, presses Next, never past the last", async () => {
    const N = 5;
    let page = 0;
    const filled = new Set<number>();
    let nexts = 0;
    const o = await sweepCore(
      {
        plan: async () => ({
          ok: true as const,
          items: filled.has(page) ? [] : [{ label: String(page + 1), answer: "x", kind: "choose" as const }],
          more: false,
          next: page < N - 1 ? { x: 1, y: 1 } : undefined, // the last page shows Finish, not Next
        }),
        fill: async () => (filled.add(page), true),
        scroll: async () => false,
        top: async () => {},
        next: async () => {
          nexts++;
          page++;
        },
        stopped: () => false,
      },
      { fill: true }
    );
    expect(filled.size).toBe(N);
    expect(nexts).toBe(N - 1);
    expect(o.missed).toEqual([]);
  });
  it("nothing found is never 'all filled'", () => {
    expect(sweepSummary({ results: [], missed: [] }, true)).toMatch(/didn't find any/);
  });
});

describe("never claims all done when it skipped a number", () => {
  it("1, 2, 4, 5 seen: says to check 3", async () => {
    const qs = ["1", "2", "4", "5"];
    let done = false;
    const o = await sweepCore(
      {
        plan: async () => ({ ok: true as const, items: done ? [] : qs.map((l) => ({ label: l, answer: "7", kind: "type" as const })), more: false }),
        fill: async () => ((done = true), true),
        scroll: async () => false,
        top: async () => {},
        stopped: () => false,
      },
      { fill: true }
    );
    expect(o.unseen).toEqual(["3"]);
    expect(sweepSummary(o, true)).toMatch(/never saw number 3/);
    expect(sweepSummary(o, true)).not.toMatch(/All/);
  });
});

describe("split answers count as seen", () => {
  it("'2 top' and '2 bottom' mean question 2 was seen", async () => {
    let done = false;
    const qs = ["1", "2 top", "2 bottom", "3"];
    const o = await sweepCore(
      {
        plan: async () => ({ ok: true as const, items: done ? [] : qs.map((l) => ({ label: l, answer: "7", kind: "type" as const })), more: false }),
        fill: async () => ((done = true), true),
        scroll: async () => false,
        top: async () => {},
        stopped: () => false,
      },
      { fill: true }
    );
    expect(o.unseen).toEqual([]);
    expect(sweepSummary(o, true)).toMatch(/^Done\. All 4/);
  });
});

describe("Nov 30: the geology study guide", () => {
  // a long doc: notes on top, a 27-question practice final at the end, read in a viewer (nowhere to type)
  const guide = [...Array.from({ length: 27 }, (_, i) => ({ label: String(i + 1), y: 5000 + i * 60, kind: "none" as const }))];
  it("starts where the student is (the practice final), never jumps to the top of the doc", async () => {
    const p = fakePage(guide, { startAt: 4950, view: 900 });
    const o = await sweepCore(p.deps, { fill: true, range: wantedRange("do one through thirteen please") });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]);
    expect(p.moves().tops).toBe(0);
  });
  it("a page with nowhere to type: answers shown, never 'couldn't fill'", async () => {
    const p = fakePage(guide, { startAt: 4950, view: 900 });
    let ro = false;
    const o = await sweepCore({ ...p.deps, onReadOnly: () => void (ro = true) }, { fill: true, range: { from: 1, to: 13 } });
    expect(ro).toBe(true);
    expect(o.readOnly).toBe(true);
    expect(o.missed).toEqual([]);
    expect(sweepSummary(o, true)).toBe("This page can't be typed into, so all 13 answers are on the card.");
  });
  it("a picked area never scrolls or jumps to the top", async () => {
    const p = fakePage(guide, { startAt: 4950, view: 900 });
    const o = await sweepCore(p.deps, { fill: true, noScroll: true });
    expect(p.moves()).toEqual({ scrolls: 0, tops: 0 });
    expect(o.results.length).toBeGreaterThan(5);
  });
  it("a range stops scrolling once it's past the last one asked for", async () => {
    const p = fakePage(guide, { startAt: 4950, view: 500 });
    const o = await sweepCore(p.deps, { fill: false, range: { from: 1, to: 10 } });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(p.at()).toBeLessThan(5000 + 12 * 60);
  });
  it("nothing where they are: then it starts from the top", async () => {
    const p = fakePage(sheet(5), { startAt: 3000, view: 800 });
    const o = await sweepCore(p.deps, { fill: true });
    expect(o.results.filter((r) => r.filled).length).toBe(5);
    expect(p.moves().tops).toBeGreaterThan(0);
  });
});

describe("what they asked for", () => {
  it("ranges in words and numbers", () => {
    expect(wantedRange("I'd like you to do one through thirteen, please")).toEqual({ from: 1, to: 13 });
    expect(wantedRange("questions 4 to 9")).toEqual({ from: 4, to: 9 });
    expect(wantedRange("do 1-10")).toEqual({ from: 1, to: 10 });
    expect(wantedRange("go through each of the first ten questions")).toEqual({ from: 1, to: 10 });
    expect(wantedRange("do twenty one through twenty seven")).toEqual({ from: 21, to: 27 });
    expect(wantedRange("problems 1-10")).toEqual({ from: 1, to: 10 });
    expect(wantedRange("I want you to do questions one through thirteen, please")).toEqual({ from: 1, to: 13 });
    expect(wantedRange("do this for me")).toBeNull();
    expect(wantedRange("it has twenty seven questions")).toBeNull();
    // the review's list: everyday numbers that are not a set of questions
    for (const t of ["answer number 4 in 2-3 sentences", "explain this in one to two sentences", "solve the integral from 1 to 4", "what is 7-9", "it's from 2 to 3 pm", "do number 4, it's worth 10 to 15 points", "skip the first two and do the rest", "skip the first two questions", "the first ten minutes", "do the problems on pages 10-12", "do 2 to 3 sentences for each"])
      expect(wantedRange(t), t).toBeNull();
  });
  it("question numbers from labels", () => {
    expect([labelNum("3"), labelNum("Q12"), labelNum("2 top"), labelNum("5a")]).toEqual([3, 12, 2, 5]);
    expect(labelNum("Name")).toBeNaN();
  });
});

describe("the review's cases", () => {
  // the study guide: lab notes with numbered steps near the top, the practice final much lower
  const doc = [
    ...Array.from({ length: 5 }, (_, i) => ({ label: String(i + 1), y: 400 + i * 60, kind: "none" as const })), // lab steps (the AI may call them questions)
    ...Array.from({ length: 27 }, (_, i) => ({ label: String(i + 1), y: 5000 + i * 60, kind: "none" as const })),
  ];
  const withUp = (p: ReturnType<typeof fakePage>, step = 480) => ({
    ...p.deps,
    up: async () => {
      const before = p.at();
      await p.setTop(Math.max(0, before - step));
      return p.at() !== before;
    },
  });
  it("scrolled down to 20-27, 'do 1 through 13': goes up to the practice final's #1, not the lab steps at the top", async () => {
    const p = fakePage(doc, { startAt: 5000 + 19 * 60, view: 600 });
    const o = await sweepCore(withUp(p), { fill: true, start: "here", range: { from: 1, to: 13 } });
    expect(o.results.map((r) => r.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]);
    expect(p.moves().tops).toBe(0);
    expect(p.at()).toBeGreaterThan(4000); // never went back to the lab notes
  });
  it("a normal worksheet scrolled to #11 in show mode still gets 1 to 20", async () => {
    const p = fakePage(sheet(20), { startAt: 100 + 10 * 140, view: 800 });
    const o = await sweepCore(withUp(p), { fill: false, start: "here" });
    expect(o.results.map((r) => Number(r.label)).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it("a range number never seen is said, even when just showing answers", async () => {
    const p = fakePage(doc.slice(5, 5 + 10), { startAt: 4950, view: 2000 });
    const o = await sweepCore(p.deps, { fill: false, start: "here", range: { from: 1, to: 13 } });
    expect(o.unseen).toEqual(["11", "12", "13"]);
    expect(sweepSummary(o, false)).toMatch(/couldn't find numbers 11, 12 and 13/);
  });
  it("blanks that look typeable but nothing takes: read-only, answers on the card", async () => {
    const qs = Array.from({ length: 6 }, (_, i) => ({ label: String(i + 1), y: 100 + i * 100, kind: "type" as const }));
    const p = fakePage(qs, { view: 900 });
    const o = await sweepCore({ ...p.deps, fill: async () => false }, { fill: true, start: "here" });
    expect(o.readOnly).toBe(true);
    expect(o.missed).toEqual([]);
  });
  it("a range keeps the Name field and doesn't change the caller's deps", async () => {
    const p = fakePage([{ label: "Name", y: 50 }, ...sheet(6)], { view: 2000 });
    const deps = p.deps;
    const plan = deps.plan;
    const o = await sweepCore(deps, { fill: true, start: "here", range: { from: 2, to: 4 } });
    expect(o.results.map((r) => r.label).sort()).toEqual(["2", "3", "4", "Name"]);
    expect(deps.plan).toBe(plan);
  });
});

// RC4: the read-back that checks the answers landed fails closed
describe("the sweep's read-back can't run", () => {
  const withBrokenReadBack = (failFrom: number) => {
    const page = fakePage(sheet(3));
    let plans = 0;
    const plan = page.deps.plan;
    return { ...page.deps, plan: async (skip: string[]) => (++plans >= failFrom ? { ok: false as const, text: "couldn't see the page" } : plan(skip)) };
  };
  it("the page can't be read back: never 'all filled', it says it couldn't check", async () => {
    const o = await sweepCore(withBrokenReadBack(3), { fill: true }); // plans 1-2 read the page; 3+ are the read-back
    expect(o.unchecked).toBe(true);
    expect(sweepSummary(o, true)).toBe(`Filled 3. ${COULDNT.readBack}`);
  });
  it("a blank refilled, then the re-read fails: it says it couldn't check", async () => {
    const page = fakePage(sheet(3), { failOnce: ["2"] });
    let plans = 0;
    const plan = page.deps.plan;
    // plan 1 reads the page (once: nothing scrolled), 2-3 are the read-back (2 is still blank), 4 is the re-read after refilling it
    const o = await sweepCore({ ...page.deps, plan: async (skip: string[]) => (++plans >= 4 ? { ok: false as const, text: "couldn't see" } : plan(skip)) }, { fill: true });
    expect(o.unchecked).toBe(true);
  });
  it("the re-read works and shows other things that aren't blanks: no false warning", async () => {
    const page = fakePage(sheet(3), { failOnce: ["2"] });
    const plan = page.deps.plan;
    const note = { label: "Name", answer: "", kind: "none" as const };
    const o = await sweepCore({ ...page.deps, plan: async (skip: string[]) => { const p = await plan(skip); return p.ok ? { ...p, items: [...p.items, note] } : p; } }, { fill: true });
    expect(o.unchecked).toBeUndefined();
    expect(sweepSummary(o, true)).not.toContain(COULDNT.readBack);
  });
  it("read back fine: done, no warning", async () => {
    const o = await sweepCore(fakePage(sheet(3)).deps, { fill: true });
    expect(o.unchecked).toBeUndefined();
    expect(sweepSummary(o, true)).toBe("Done. All 3 filled in. Give it a quick look before you submit.");
  });
  it("only showing answers (no fill): no read-back, no warning", async () => {
    const o = await sweepCore(withBrokenReadBack(2), { fill: false });
    expect(o.unchecked).toBeUndefined();
  });
});

describe("only some, typed in (Dec 25)", () => {
  const out = (unseen: string[]) => ({ results: [{ label: "2", answer: "5", filled: true }], missed: [], unseen });
  it("what he was told to leave is not something he never saw", () => {
    expect(sweepSummary(out(["3"]), true, "do this but skip number 3")).toBe("Filled 1. I left number 3 empty.");
    expect(sweepSummary(out(["3", "4", "5", "6", "7"]), true, "only do 2 and 14")).toBe("Filled 1. I left the others empty.");
    expect(sweepSummary(out(["3"]), true, "do this worksheet")).toMatch(/I never saw number 3/);
    for (const s of ["fill in this worksheet", "do my homework please", "just fill it in", "fill in the worksheet and don't forget the name is Jake", "do my homework, i'm leaving in 5", "fill in everything, not just the first page", "just do it in 10 minutes"]) {
      expect(namesSome(s), s).toBe(false);
      expect(sweepSummary(out(["3"]), true, s), s).toMatch(/I never saw number 3, so check it's answered/);
    }
    for (const s of ["only do 2 and 14", "just 3", "skip the last one", "do 16 but only part b", "everything except number five", "don't do 4", "just problems 2, 5 and 9"]) expect(namesSome(s), s).toBe(true);
  });
  it("\"don't skip 3\" is no wish to leave it", () => expect(sweepSummary(out(["3"]), true, "fill it in and don't skip 3")).toMatch(/I never saw number 3/));
  it("a real miss beside a wanted gap is still said", () => {
    expect(sweepSummary(out(["3", "7"]), true, "do this but skip number 3")).toBe("Filled 1. I left number 3 empty. I never saw number 7, so check it's answered.");
    expect(sweepSummary(out(["3", "4"]), true, "only do problems 2 through 4")).toMatch(/^Filled 1. I never saw numbers 3 and 4/);
    expect(sweepSummary(out(["8"]), true, "do it, skip problem five and number eight")).toBe("Filled 1. I left number 8 empty.");
  });
});

describe("no room this month to go on (docs/jobs-and-budgets.md)", () => {
  const short = "There isn't enough left of this month's AI for all of the rest. It starts again January 1.", it1 = (label: string, o: object = {}) => ({ label, answer: `a${label}`, kind: "type" as const, ...o });
  const go = async (over: object = {}, checks: unknown = { ok: true, items: [], more: true, short }) => {
    let looks = 0, moved = 0;
    const o = await sweepCore({ plan: async () => (looks++ ? checks : { ok: true, items: [it1("5"), it1("6"), it1("7", { later: true })], more: true, short }) as never, fill: async () => true, scroll: async () => (moved++, true), up: async () => (moved++, true), top: async () => void moved++, stopped: () => false, ...over }, { fill: true });
    return { o, looks, moved, said: sweepSummary(o, true) };
  };
  it("what he sees goes in and is read back once, he goes nowhere, and he says it", async () => {
    const r = await go();
    expect([r.o.results.map((x) => [x.label, x.filled]), r.looks, r.moved]).toEqual([[["5", true], ["6", true]], 2, 0]);
    expect(r.said).toBe(`I filled in 2. ${short}`);
  });
  it("one that didn't take, or a check that didn't run, is never called filled in", async () => {
    expect((await go({}, { ok: true, items: [it1("6")], more: true, short })).said).toMatch(/^Filled 1 of 2\. I couldn't fill number 6\..* It starts again January 1\.$/);
    expect((await go({}, { ok: false, text: "x" })).o.unchecked).toBe(true);
  });
});

describe("a stand-in is no answer (noAnswer.ts)", () => {
  const screen = (items: SweepItemCore[], short?: string) => {
    const typed: string[] = [];
    return { typed, deps: { plan: async () => ({ ok: true as const, items: items.filter((i) => !typed.includes(i.label)), more: false, ...(short ? { short } : {}) }), fill: async (it: SweepItemCore) => (typed.push(it.label), true), scroll: async () => false, top: async () => {}, stopped: () => false } };
  };
  it("x with real work is typed; a choice called N/A is the page's own word", async () => {
    const p = screen([{ label: "1", answer: "x", work: "the derivative of x^2/2", kind: "type" }, { label: "2", answer: "x", work: "x", kind: "type" }, { label: "3", answer: "N/A", kind: "choose" }, { label: "4", answer: "None given", kind: "select" }]);
    const o = await sweepCore(p.deps, { fill: true });
    expect(p.typed).toEqual(["1", "3", "4"]);
    expect(o.missed).toEqual(["2"]);
    expect(sweepSummary(o, true)).not.toMatch(/on the card/); // (there is no answer to find there)
  });
  it("no room to go on: what had no answer is still said", async () => {
    const o = await sweepCore(screen([{ label: "1", answer: "7", kind: "type" }, { label: "2", answer: "?", kind: "type" }], "That's it for this month.").deps, { fill: true });
    expect(o.missed).toEqual(["2"]);
    expect(sweepSummary(o, true)).toMatch(/Filled 1 of 2\. I couldn't fill number 2.*That's it for this month\./);
  });
});
