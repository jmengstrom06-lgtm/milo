import { describe, expect, it } from "vitest";
import { labelNum, sweepCore, sweepSummary, wantedRange, type SweepItemCore } from "../src/main/sweepCore";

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
    moves: () => ({ scrolls, tops }),
    deps: {
      plan: async (skip: string[]) => ({
        ok: true as const,
        items: visible()
          .filter((q) => !filled.has(q.label) && !skip.includes(q.label) && !(opt.blindTo ?? []).includes(q.label))
          .map((q) => ({ label: q.label, answer: "x", kind: q.kind ?? ("type" as const), later: q.y > top + view - 70 })),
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
        plan: async () => ({ ok: true as const, items: done ? [] : qs.map((l) => ({ label: l, answer: "x", kind: "type" as const })), more: false }),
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
        plan: async () => ({ ok: true as const, items: done ? [] : qs.map((l) => ({ label: l, answer: "x", kind: "type" as const })), more: false }),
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
    expect(wantedRange("twenty one through twenty seven")).toEqual({ from: 21, to: 27 });
    expect(wantedRange("do this for me")).toBeNull();
    expect(wantedRange("it has twenty seven questions")).toBeNull();
  });
  it("question numbers from labels", () => {
    expect([labelNum("3"), labelNum("Q12"), labelNum("2 top"), labelNum("5a")]).toEqual([3, 12, 2, 5]);
    expect(labelNum("Name")).toBeNaN();
  });
});
