// Round 2, R2 (blocker): a question above is never lost silently. The real SweepLooks and the real readThrough on a drawn
// page: a passage, a table or a long answer space between two questions, a second set above, numbers from 4 and from 12.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepSummary } from "../src/main/sweepCore";
import { page, rig, run, STEP, type Out, type PageQ } from "./fixtures/fastRun";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const labels = (o: Out) => o.results.map((r) => r.label);
const nums = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
const set = (a: number, b: number, y: number, gap = 150): PageQ[] => Array.from({ length: b - a + 1 }, (_, i) => ({ y: y + i * gap, n: a + i }));
const lines = (from: number, to: number, gap: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / gap)) }, (_, i) => from + i * gap);
const said = (o: Out) => sweepSummary(o, false);
/** (Q1) said only when he stopped going up without reaching the top of the page */
const MORE = (n: number) => `I started at ${n}. There may be more above it.`;
const times = (o: Out) => said(o).match(/may be more above/gi)?.length ?? 0;

/** The student at question `low` + `skip`, `between` points under the last question above. */
async function go(above: PageQ[], low: number, between: number, fill: "passage" | "table" | "blank", o: { skip?: number; ms?: number; range?: { from: number; to: number } } = {}) {
  const a = above.at(-1)?.y ?? 0, b = a + between;
  const below = set(low, low + 5, b);
  const ink = fill === "passage" ? lines(a + 40, b - 30, 22) : fill === "table" ? lines(a + 60, b - 30, 90) : [];
  const r = rig(page(b + 6 * 150 + 200, [...above, ...below], ink), { start: b - 100 + (o.skip ?? 0) * 150, ms: o.ms ?? 2000 });
  const x = await run(r, { opts: { range: o.range } });
  return { r, ...x };
}

describe("R2: something long between two questions (lowest number seen is above 1: 6 empty screens, not 2)", () => {
  // 1096: 3 or 4 screens without a whole question; 1400: 4 or 5
  it.each(["passage", "table"] as const)("a %s: questions 1 to 3 above it are on the card", async (fill) => {
    for (const between of [1096, 1250, 1400])
      for (const skip of [0, 2]) {
        const x = await go(set(1, 3, 40, 100), 4, between, fill, { skip });
        expect(labels(x.out), `${between} points, student at ${4 + skip}`).toEqual(nums(1, 9));
        expect(x.out.missed).toEqual([]);
        expect(times(x.out)).toBe(0);
        expect(x.wrong).toBeNull();
      }
  }, 60_000);
  // (two blank looks in a row may end the walk, A2 of SPEC.md and ruling Q2: then it is said, never silent)
  it("a blank answer space, 2.7 to 18 areas: the questions above are on the card, or he says there may be more", async () => {
    for (const between of [1096, 1400, 4000]) {
      const x = await go(set(1, 3, 40, 100), 4, between, "blank");
      const found = labels(x.out).includes("1");
      expect(labels(x.out), `${between} points`).toEqual(found ? nums(1, 9) : nums(4, 9));
      expect(x.out.missed, `${between} points`).toEqual([]);
      if (!found) expect(said(x.out), `${between} points`).toContain(MORE(4));
      expect(times(x.out), `${between} points: ${said(x.out)}`).toBe(found ? 0 : 1);
    }
  }, 60_000);
  it("a passage of 18 screens: 6 empty screens end the walk, and he says there may be more", async () => {
    const x = await go(set(1, 3, 40, 100), 4, 4000, "passage");
    expect(labels(x.out)).toEqual(nums(4, 9));
    expect(x.out.missed).toEqual([]);
    expect(said(x.out)).toContain(MORE(4));
    expect(times(x.out)).toBe(1);
    expect(said(x.out)).not.toContain("—");
  }, 30_000);
  it("10 screens up and still not at the top: said, with the lowest number he has", async () => {
    const r = rig(page(3900, set(100, 115, 200, STEP)), { start: 14 * STEP, ms: 1000 });
    const { out } = await run(r);
    expect(labels(out)[0]).toBe("104");
    expect(out.missed).toEqual([]);
    expect(said(out)).toContain(MORE(104));
    expect(times(out)).toBe(1);
  }, 30_000);
});

describe("R2: the top of the page was reached: nothing to say (Q1)", () => {
  it.each([4, 12, 33, 2])("the page itself starts at %i", async (low) => {
    const r = rig(page(1500, set(low, low + 5, 40)), { start: 2 * STEP, ms: 1000 });
    const { out } = await run(r);
    expect(labels(out)).toEqual(nums(low, low + 5));
    expect(out.missed).toEqual([]);
    expect(said(out)).not.toMatch(/started at|above it/);
  }, 30_000);
  it("\"5 to 10\" and the page starts at 7", async () => {
    const r = rig(page(1500, set(7, 12, 40)), { start: 2 * STEP, ms: 1000 });
    const { out } = await run(r, { opts: { range: { from: 5, to: 10 } } });
    expect(labels(out)).toEqual(nums(7, 10));
    expect(out.missed).toEqual([]);
    expect(said(out)).not.toMatch(/started at|above it/);
  }, 30_000);
  it("from 1, and a picked area (he never goes up)", async () => {
    const whole = await run(rig(page(1500, set(1, 6, 40)), { start: 2 * STEP, ms: 1000 }));
    const picked = await run(rig(page(1500, set(4, 9, 40)), { ms: 1000 }), { opts: { noScroll: true } });
    for (const o of [whole.out, picked.out]) {
      expect(o.missed).toEqual([]);
      expect(said(o)).not.toMatch(/started at|above it/);
    }
  }, 30_000);
});

describe("R2: a screen up that was read and holds questions is on the card, unless it is another set", () => {
  it.each([1000, 30_000])("8 and 9 above 12, three empty screens between (reads of %i ms)", async (ms) => {
    const x = await go(set(8, 9, 40, 100), 12, 1100, "passage", { ms });
    expect(labels(x.out)).toEqual(["8", "9", ...nums(12, 17)]);
    expect(said(x.out), "the page starts at 8 and he was at the top").not.toMatch(/started at|above it/);
  }, 60_000);
  it.each([2000, 30_000])("another set above (1 to 5 above a new 1) stays out (reads of %i ms)", async (ms) => {
    for (const between of [500, 1100]) {
      const x = await go(set(1, 5, 40), 1, between, "passage", { skip: 2, ms });
      expect(labels(x.out), `${between} points between`).toEqual(nums(1, 6));
      expect(x.out.missed).toEqual([]);
    }
  }, 60_000);
  it("no number anywhere: 2 empty screens end the way up, as before", async () => {
    const q = (y: number, label: string, n: number): PageQ => ({ y, n, label });
    const r = rig(page(3000, [q(40, "c", 1), q(140, "d", 2), q(2000, "a", 3), q(2150, "b", 4)], lines(200, 1960, 22)), { start: 1900, ms: 100 });
    await run(r);
    expect(r.steps.filter((s) => s.to === "up").length).toBeLessThanOrEqual(4);
  }, 30_000);
});
