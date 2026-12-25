// The real readThrough on the real SweepLooks (fixtures/fastRun.ts), on drawn pages: two runs that went wrong, and many
// made-up ones from a seed (where the questions are, where he stands, the range asked for, what the AI does).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, rig, run, VIEW, type Fault, type PageQ, type Rig } from "./fixtures/fastRun";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

/** No call starts for a look that was let go (one that was with the AI already is left to end). */
const calledAfterDrop = (w: Rig) =>
  [...w.kept].flatMap(([look, k]) => {
    const top = w.tops.get(look), shared = [...w.kept].some(([l, other]) => l !== look && w.tops.get(l) === top && other.dropped === undefined);
    return k.dropped !== undefined && !shared && w.calls.some((c) => c.top === top && c.t0 > k.dropped!) ? [`look ${look} (screen ${top})`] : [];
  });

describe("two runs that went wrong", () => {
  it("'1 through 4': the last screen is let go while he waits for it, and the run ends", async () => {
    // one question a screen; the one with question 4 takes 30 s, the last one of the page 60 s
    const p = page(VIEW + 6 * 220, Array.from({ length: 7 }, (_, i) => ({ y: 200 + i * 220, n: i + 1 })));
    const w = rig(p, { ms: (top) => (top === 3 * 220 ? 30_000 : top === 6 * 220 ? 60_000 : 1000) });
    const { out, took } = await run(w, { opts: { range: { from: 1, to: 4 } } });
    const last = [...w.kept].find(([l]) => w.tops.get(l) === 6 * 220)![1];
    expect(last.dropped, "the last screen of the page was let go").toBeDefined();
    expect(out.results.map((r) => r.label)).toEqual(["1", "2", "3", "4"]);
    expect(took, "he does not wait for the screen he let go").toBeLessThan(45_000);
  });

  it.each([
    [1044, 215],
    [1194, 265],
  ])("a blank end of the page (height %i): the way back never goes above his place (%i)", async (height, start) => {
    // three questions, then nothing: the last scrolls down show an empty page and may not have moved it at all
    const w = rig(page(height, [60, 320, 580].map((y, i) => ({ y, n: i + 1 }))), { start, ms: 500 });
    const { out } = await run(w);
    const back = w.steps.find((s) => s.to === "back")!.t;
    let at = start, highest = start;
    for (const q of w.wheel) {
      at = Math.max(0, Math.min(height - VIEW, at + Math.round(q.dy)));
      if (q.t >= back) highest = Math.min(highest, at);
    }
    expect(out.results.map((r) => r.label)).toEqual(["1", "2", "3"]);
    expect(start - highest, "points above his place").toBeLessThanOrEqual(2);
    expect(w.pos).toBe(start);
  });
});

const SEEDS = 60; // (about 14 s on two busy cores)

/** One made-up run. */
function made(seed: number) {
  let v = seed * 7919 + 17;
  const r = () => (v = (v * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  r(), r();
  const n = 3 + Math.floor(r() * 16), low = r() < 0.6 ? 1 : 2 + Math.floor(r() * 30);
  let y = 40;
  const qs: PageQ[] = Array.from({ length: n }, (_, i) => {
    const q = { y, n: low + i };
    y += 50 + Math.floor(r() * (r() < 0.1 ? 900 : 260));
    return q;
  });
  const start = Math.floor(r() * Math.max(0, y - 350)), a = low + Math.floor(r() * n);
  const range = r() < 0.5 ? { from: a, to: a + Math.floor(r() * n) } : undefined;
  const often = r() < 0.4 ? 0 : 0.35, plan = new Map<string, Fault | undefined>(), took = new Map<number, number>();
  const w = rig(page(y + 250, qs), {
    start,
    shrinkMs: r() < 0.3 ? 80 : 0,
    ms: (top) => took.get(top) ?? (took.set(top, 300 + r() * 14_000), took.get(top)!),
    fault: (top, k) => {
      const id = `${top}:${k}`;
      if (!plan.has(id)) {
        const x = r();
        plan.set(id, r() < often ? (x < 0.4 ? { fail: true } : x < 0.7 ? { busy: true } : { hang: true }) : undefined);
      }
      return plan.get(id);
    },
  });
  const inRange = (q: number) => !range || (q >= range.from && q <= range.to);
  return { w, qs, start, range, inRange };
}

describe("made-up runs", () => {
  it(`${SEEDS} of them: every run ends, the oldest look is never left waiting, nothing read is missing from the card`, async () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      vi.clearAllTimers();
      const { w, qs, start, range, inRange } = made(seed);
      if (!w.itemsAt(start).length) continue; // (he starts where there is no question)
      try {
        const x = await run(w, { opts: { range } });
        const got = x.out.results.map((l) => l.answer);
        // (R1's invariant; a gap of 25 ms is the reader saying which looks an answer made needless)
        const at = Number(x.wrong?.match(/at (\d+) ms/)?.[1]);
        if (x.wrong && !w.calls.some((c) => c.t0 >= at && c.t0 <= at + 25)) bad.push(`${seed}: ${x.wrong}`);
        // screens he asked for, kept, and never got a reading of
        const lost = [...w.kept].filter(([, k]) => k.dropped === undefined && k.asked !== undefined).map(([l]) => w.tops.get(l)!).filter((top) => !w.calls.some((c) => c.top === top && c.ok));
        // every question in the range is on the card, unless a screen was lost or he says there may be more above
        const want = qs.filter((q) => inRange(q.n)).map((q) => `A${q.n}`), missing = want.filter((q) => !got.includes(q));
        if (!lost.length && !x.out.from && missing.length) bad.push(`${seed}: missing ${missing}`);
        if (lost.length && !x.out.unread && !x.out.error && !x.out.from && missing.length) bad.push(`${seed}: ${missing} not on the card and nothing said (lost ${lost})`);
        if (new Set(got).size !== got.length) bad.push(`${seed}: repeats ${got}`);
        if (w.pos !== start && !x.out.error) bad.push(`${seed}: left at ${w.pos}, was ${start}`);
        const after = calledAfterDrop(w);
        if (after.length) bad.push(`${seed}: called after it was let go: ${after}`);
      } catch (e) {
        bad.push(`${seed}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    expect(bad.slice(0, 12), `${bad.length} bad`).toEqual([]);
  }, 120_000);
});
