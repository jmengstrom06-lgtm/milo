// Round 2, R1 (blocker): one failed read never holds up the others. The AI queue lives in ONE place, SweepLooks, where the
// order of the looks is known; readThrough asks for every picture at once and gets one final answer for each.
// R8 (Stop) and R9 (today's limit) with the same two real parts together. Fake page, fake AI, fake clock: $0.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readThrough, type RTDeps, type RTItem, type RTRead, type RTStep } from "../src/main/readThrough";
import { sweepSummary } from "../src/main/sweepCore";
import { LIMIT, page, rig, run, stairs, STEP, type Fault, type Out, type Rig } from "./fixtures/fastRun";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const answers = (o: Out) => o.results.map((r) => r.answer);
const A = (ns: number[]) => ns.map((n) => `A${n}`);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const notRead = (o: Out) => sweepSummary(o, false).match(/(couldn't|could not) read/gi)?.length ?? 0;
const MS = 6000, PAUSE = 300;

type Kind = "once" | "twice" | "always" | "hangs" | "hangs once" | "busy once" | "busy always";
const FAULT: Record<Kind, (attempt: number) => Fault | undefined> = {
  once: (a) => (a === 1 ? { fail: true } : undefined),
  twice: (a) => (a <= 2 ? { fail: true } : undefined),
  always: () => ({ fail: true }),
  hangs: () => ({ hang: true }),
  "hangs once": (a) => (a === 1 ? { hang: true } : undefined),
  "busy once": (a) => (a === 1 ? { busy: true } : undefined),
  "busy always": () => ({ busy: true }),
};
const LOST: Kind[] = ["always", "hangs", "busy always"];
/** what the failure's own retries may cost, ms */
const OWN: Record<Kind, number> = { once: MS + PAUSE, twice: 2 * (MS + PAUSE), always: 2 * (MS + PAUSE), hangs: 90_000 + PAUSE, "hangs once": 45_000 + PAUSE + MS, "busy once": Infinity, "busy always": Infinity };

/** `below` screens under the student's; the faults are on screens (1 = the first one below). */
async function faulty(below: number, faults: Record<number, Kind>, ms = MS) {
  const r = rig(stairs(below), { ms, fault: (top, a) => (faults[top / STEP] ? FAULT[faults[top / STEP]](a) : undefined) });
  const done = await run(r);
  return { r, ...done };
}
/** What must hold at the end, whatever failed. */
function check(x: { r: Rig; out: Out; wrong: string | null }, below: number, faults: Record<number, Kind>, what: string) {
  expect(x.wrong, what).toBeNull();
  const gone = Object.entries(faults).filter(([, k]) => LOST.includes(k)).map(([s]) => Number(s));
  // (question i+1 is on screen i and on no other)
  expect(answers(x.out), `${what}: every question of every look that was read`).toEqual(A(upTo(below + 1).filter((n) => !gone.includes(n - 1))));
  expect(x.out.stopped ?? false, what).toBe(false);
  expect(x.out.error, what).toBeUndefined();
  expect(notRead(x.out), `${what}: told ${gone.length ? "once" : "nothing"} (${sweepSummary(x.out, false)})`).toBe(gone.length ? 1 : 0);
  if (!gone.length) expect(x.out.unread ?? [], what).toEqual([]);
  for (const [s, k] of Object.entries(faults)) {
    const n = x.r.calls.filter((c) => c.top === Number(s) * STEP).length;
    const want = { once: 2, twice: 3, always: 3, hangs: 2, "hangs once": 2, "busy once": 2, "busy always": 3 }[k];
    expect(n, `${what}: AI calls for screen ${s} (${k})`).toBe(want);
  }
}

describe("R1: any one look fails, with 1 to 12 looks open", () => {
  const clean = new Map<number, number>();
  const cleanTook = async (below: number) => {
    if (!clean.has(below)) {
      const x = await faulty(below, {});
      check(x, below, {}, `${below} looks, nothing fails`);
      clean.set(below, x.took);
    }
    return clean.get(below)!;
  };
  it.each(Object.keys(FAULT) as Kind[])("fails: %s", async (kind) => {
    for (const below of [1, 2, 4, 5, 8, 12]) {
      const base = await cleanTook(below);
      for (let s = 1; s <= below; s++) {
        const what = `${below} looks, screen ${s} fails ${kind}`;
        const x = await faulty(below, { [s]: kind });
        check(x, below, { [s]: kind }, what);
        expect(x.took - base, `${what}: adds at most its own retry time (${base} ms clean, now ${x.took})`).toBeLessThanOrEqual(OWN[kind] + 1000);
      }
    }
  }, 120_000);
  it("a look up the page fails too (he started mid page)", async () => {
    for (const kind of Object.keys(FAULT) as Kind[]) {
      const r = rig(stairs(9), { start: 5 * STEP, ms: MS, fault: (top, a) => (top === 2 * STEP ? FAULT[kind](a) : undefined) });
      const x = await run(r);
      expect(x.wrong, kind).toBeNull();
      expect(r.calls.some((c) => c.top === 2 * STEP), `${kind}: that screen was read`).toBe(true);
      expect(answers(x.out), kind).toEqual(A(upTo(10).filter((n) => !LOST.includes(kind) || n !== 3)));
      expect(notRead(x.out), kind).toBe(LOST.includes(kind) ? 1 : 0);
    }
  }, 60_000);
});

describe("R1: any two looks fail", () => {
  const PAIRS: [Kind, Kind][] = [["once", "once"], ["always", "once"], ["once", "always"], ["always", "always"], ["hangs", "once"], ["once", "hangs"], ["hangs", "hangs"], ["busy once", "always"], ["twice", "hangs"]];
  it.each(PAIRS)("%s and %s", async (a, b) => {
    const below = 6;
    for (let s = 1; s <= below; s++)
      for (let t = s + 1; t <= below; t++) {
        const faults = { [s]: a, [t]: b };
        check(await faulty(below, faults), below, faults, `screen ${s} ${a}, screen ${t} ${b}`);
      }
  }, 120_000);
  it("12 looks open, slow AI (20 s): the first and the last one fail", async () => {
    for (const k of ["once", "always", "hangs"] as const) check(await faulty(12, { 1: k, 12: k }, 20_000), 12, { 1: k, 12: k }, `12 looks, ${k}`);
  }, 60_000);
});

describe("R1: the queue itself", () => {
  it("a look that hangs holds one place of the four: the others are all sent while it hangs, never more than 4", async () => {
    const x = await faulty(12, { 1: "hangs" });
    const t = x.r.calls.find((c) => c.top === STEP)!.t0;
    const early = new Set(x.r.calls.filter((c) => c.t0 < t + 40_000 && c.top !== STEP).map((c) => c.top));
    expect(early.size, "screens sent while the first one hangs").toBe(11);
  }, 30_000);
  it("oldest look first", async () => {
    const x = await faulty(12, {}, 20_000);
    const order = x.r.calls.map((c) => c.top);
    expect(order).toEqual([...order].sort((p, q) => p - q));
    expect(Math.max(...x.r.calls.map((c) => x.r.calls.filter((d) => d.t0 <= c.t0 && d.t1! > c.t0).length)), "4 at once").toBe(4);
  }, 30_000);
  it("after a given up look the ones after it have their places at once", async () => {
    const x = await faulty(6, { 1: "always" });
    const last = x.r.calls.filter((c) => c.top === STEP).at(-1)!.t1!;
    for (const [look, k] of x.r.kept) if (k.dropped === undefined && x.r.tops.get(look)! > STEP && k.asked! < last) expect(k.done!, `look ${look}`).toBeLessThanOrEqual(Math.max(last, ...x.r.calls.filter((c) => c.top <= x.r.tops.get(look)!).map((c) => c.t1!)) + 100);
  }, 30_000);
  it("the pause before the next try: 300 ms, 1 s after busy", async () => {
    for (const [kind, lo, hi] of [["once", 300, 700], ["busy once", 1000, 1100]] as const) {
      const x = await faulty(3, { 1: kind });
      const [a, b] = x.r.calls.filter((c) => c.top === STEP);
      expect(b.t0 - a.t1!, kind).toBeGreaterThanOrEqual(lo);
      expect(b.t0 - a.t1!, kind).toBeLessThanOrEqual(hi);
    }
  }, 30_000);
  it("a call that takes 45 s is a failed try, not before", async () => {
    const x = await faulty(3, { 1: "hangs once" });
    const [a, b] = x.r.calls.filter((c) => c.top === STEP);
    expect(b.t0 - a.t0).toBeGreaterThanOrEqual(45_000);
    expect(b.t0 - a.t0).toBeLessThanOrEqual(46_100);
  }, 30_000);
  it("after busy: 2 at once, and 4 again after 3 good answers", async () => {
    const x = await faulty(12, { 1: "busy once" }, 8000);
    const busy = x.r.calls.find((c) => c.busy)!.t1!;
    const good = x.r.calls.filter((c) => c.ok && c.t1! > busy).map((c) => c.t1!).sort((p, q) => p - q);
    const liveAt = (t: number) => x.r.calls.filter((c) => c.t0 <= t && (c.t1 ?? Infinity) > t).length;
    // (the oldest look may always go: the others wait for its place)
    for (const c of x.r.calls) if (c.t0 > busy && c.t0 < good[0] && c.top !== STEP) expect(liveAt(c.t0), `a call started at ${c.t0}`).toBeLessThanOrEqual(2);
    expect(Math.max(...x.r.calls.filter((c) => c.t0 >= good[2]).map((c) => liveAt(c.t0))), "back up to 4").toBe(4);
    check(x, 12, { 1: "busy once" }, "busy once");
  }, 30_000);
});

describe("R1: readThrough no longer counts reads or retries", () => {
  /** a page of `n` screens, one question each; the AI is `answer` */
  function fake(n: number, answer: (look: number) => Promise<RTRead<RTItem>>) {
    let pos = 0, k = 0, open = 0, most = 0;
    const reads: number[] = [], stepAt = new Map<number, number>(), readAt = new Map<number, number>(), waiting: number[] = [];
    const item = (i: number): RTItem => ({ label: String(i + 1), answer: `A${i + 1}`, kind: "none", printed: true, place: i + 1, box: { x: 8, y: 100, width: 300, height: 14 } });
    const deps: RTDeps<RTItem> = {
      step: async (to): Promise<RTStep> => {
        await new Promise((r) => setTimeout(r, 900));
        if (to === "back") return { ok: true, look: ++k, ended: false, travelled: -pos * STEP + ((pos = 0), 0), nothingNew: true, home: true };
        if ((to === "up" && pos === 0) || (to === "down" && pos === n)) return { ok: true, look: -1, ended: true, travelled: 0, nothingNew: true };
        pos += to === "up" ? -1 : 1;
        stepAt.set(++k, Date.now());
        waiting.push(open);
        return { ok: true, look: k, ended: false, travelled: STEP, nothingNew: false };
      },
      read: async (look) => {
        reads.push(look);
        readAt.set(look, Date.now());
        most = Math.max(most, ++open);
        const r = await answer(look);
        open--;
        return r;
      },
      drop: () => {},
      show: () => {},
      stopped: () => false,
    };
    const first = { look: 0, read: { ok: true as const, items: [item(0)], more: true } };
    return { deps, first, item, reads, stepAt, readAt, waiting, get most() { return most; } };
  }
  async function go(w: ReturnType<typeof fake>, ms = 600_000) {
    let out: Out | undefined;
    void readThrough<RTItem>(w.deps, w.first, {}).then((x) => (out = x));
    await vi.advanceTimersByTimeAsync(ms);
    return out;
  }
  it.each([false, true])("one answer per look, also when it says it could not be read (busy: %s)", async (busy) => {
    const w: ReturnType<typeof fake> = fake(6, async (look) => (await new Promise((r) => setTimeout(r, 2000)), look === 3 ? { ok: false, text: "x", busy } : { ok: true, items: [w.item(look)], more: true }));
    const out = (await go(w))!;
    expect(out, "the run ends").toBeDefined();
    expect(w.reads.length).toBe(new Set(w.reads).size);
    expect(out.unread).toHaveLength(1);
  });
  it("every picture is asked for as soon as it is there, at most 12 waiting", async () => {
    const w = fake(20, () => new Promise<never>(() => {}));
    await go(w, 120_000);
    for (const [look, t] of w.stepAt) if (w.readAt.has(look)) expect(w.readAt.get(look)! - t, `look ${look}`).toBeLessThanOrEqual(100);
    expect(w.most, "waiting pictures").toBe(12);
  });
});

describe("speed and limits stay", () => {
  // 15 questions on 4 pages; he started mid page
  const home = () => page(2000, [40, 160, 290, 420, 540, 660, 790, 920, 1040, 1160, 1290, 1420, 1600, 1720, 1860].map((y, i) => ({ y, n: i + 1 })));
  const JAKE = [5.0, 4.6, 9.3, 4.6, 12.0, 6.6, 13.7, 9.6, 5.7, 6.4].map((s) => s * 1000);
  it("Jake's run: every answer within 30 s of the first look (his AI times)", async () => {
    let k = 1;
    const r = rig(home(), { start: 4 * STEP, ms: () => JAKE[k++ % JAKE.length] });
    const x = await run(r);
    expect(x.wrong).toBeNull();
    expect(answers(x.out)).toEqual(A(upTo(15)));
    expect(JAKE[0] + x.took, "ms from the first look").toBeLessThanOrEqual(30_000);
  }, 30_000);
  it("a long page and an AI that hiccups on every call: never more than 30 looks and 90 calls", async () => {
    const r = rig(stairs(60), { ms: 500, fault: () => ({ fail: true }) });
    const x = await run(r);
    expect([...r.kept.values()].filter((k) => k.dropped === undefined).length).toBeLessThanOrEqual(30);
    expect(r.calls.length).toBeLessThanOrEqual(90);
    expect(x.wrong).toBeNull();
  }, 60_000);
});

// ---------- R9: "You've hit today's limit" is final -----------------------------------------------------------------
describe("R9: today's limit", () => {
  const limited = async (s: number, below = 12) => {
    const r = rig(stairs(below), { ms: (top) => (top === s * STEP ? 3000 : 2000), fault: (top) => (top >= s * STEP ? { limit: true } : undefined) });
    return { r, ...(await run(r)) };
  };
  it.each([1, 4, 9])("from screen %i on: no more tries, no more pictures, the sentence once, what was read stays", async (s) => {
    const x = await limited(s);
    const at = x.r.calls.find((c) => c.limit)!.t1!;
    expect(x.r.calls.filter((c) => c.t0 > at), "AI calls after the limit").toEqual([]);
    expect(x.r.calls.filter((c) => c.top === s * STEP), "no second try").toHaveLength(1);
    expect(x.r.steps.filter((q) => q.t > at + 100 && q.to !== "back"), "steps after the limit").toEqual([]);
    expect(x.out.error).toBe(LIMIT);
    expect(x.out.unread ?? [], "said once: not also as a part he could not read").toEqual([]);
    expect(answers(x.out)).toEqual(A(upTo(s)));
    expect(x.wrong).toBeNull();
  }, 30_000);
  it("a new run may ask again", async () => {
    let over = true;
    const r = rig(stairs(2), { ms: 100, fault: () => (over ? { limit: true } : undefined) });
    await run(r);
    over = false;
    const n = r.calls.length;
    expect(answers((await run(r)).out)).toEqual(A(upTo(3)));
    expect(r.calls.length).toBeGreaterThan(n);
  }, 30_000);
});

// ---------- R8: Stop, a new command, a second run -------------------------------------------------------------------
describe("R8: Stop at every moment of a run", () => {
  // one look fails twice and one is busy once (pauses), one up the page; pictures take 80 ms to make small
  const make = () => rig(stairs(7), { start: 3 * STEP, ms: 1500, shrinkMs: 80, fault: (top, a) => (top === STEP && a < 3 ? { fail: true } : top === 5 * STEP && a === 1 ? { busy: true } : undefined) });
  const moments = async () => {
    const took = (await run(make())).took;
    const list = Array.from({ length: Math.ceil(took / 100) }, (_, i) => i * 100);
    // ...and right around the moments where a call or a wheel was about to go
    const r = make();
    await run(r);
    for (const c of r.calls) list.push(c.t0 - 50, c.t0 - 100);
    for (const w of r.wheel) list.push(w.t - 50);
    return [...new Set(list.filter((t) => t >= 0))].sort((a, b) => a - b);
  };
  it("the Stop button: no AI call starts after it, no scroll after the one in flight, the pictures go at once", async () => {
    const bad: string[] = [];
    for (const t of await moments()) {
      const r = make();
      let at: { calls: number; wheel: number; kept: number; held: number; home: boolean; t: number } | null = null;
      const x = await run(r, { at: (now) => void (!at && now >= t && (r.stop("button"), (at = { calls: r.calls.length, wheel: r.wheel.length, kept: r.pictures(), held: r.places.held, home: !!r.L.home, t: now }))) });
      if (!at) continue;
      const s = at as { calls: number; wheel: number; kept: number; held: number; home: boolean; t: number };
      await vi.advanceTimersByTimeAsync(60_000);
      const why = [
        r.calls.length > s.calls && `${r.calls.length - s.calls} AI calls after it`,
        r.wheel.length > s.wheel && `${r.wheel.length - s.wheel} scrolls after it`,
        (s.kept || s.held || s.home) && `pictures kept: ${s.kept} looks, ${s.held} places, home ${s.home}`,
        x.took - s.t > 500 && `the run ended ${x.took - s.t} ms later`,
      ].filter(Boolean);
      if (why.length) bad.push(`${s.t} ms: ${why.join(", ")}`);
    }
    expect(bad.slice(0, 6), `${bad.length} moments`).toEqual([]);
  }, 120_000);
  it("the loop alone is told (a new command): it asks for no step and no read after it", async () => {
    for (let t = 0; t < 14_000; t += 250) {
      const r = make();
      let at: { steps: number; asked: number } | null = null;
      const asked = () => [...r.kept.values()].filter((k) => k.asked !== undefined).length;
      await run(r, { at: (now) => void (!at && now >= t && (r.stop("loop"), (at = { steps: r.steps.length, asked: asked() }))) });
      if (!at) break;
      await vi.advanceTimersByTimeAsync(60_000);
      expect({ steps: r.steps.length, asked: asked() }, `stop at ${t}`).toEqual(at);
    }
  }, 120_000);
  it("a second run: nothing of the first one is sent once it has begun", async () => {
    const r = rig(stairs(6), { ms: 1500, fault: () => ({ fail: true }) });
    vi.setSystemTime(0);
    void readThrough<RTItem>(r.deps, r.first(), {});
    await vi.advanceTimersByTimeAsync(4000);
    const n = r.calls.length;
    expect(n).toBeGreaterThan(0);
    r.L.end(); // (milo:sweep-plan of the next run)
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.calls.length).toBe(n);
  }, 30_000);
  it("a look that is dropped while it waits for its next try is not sent again", async () => {
    const r = rig(stairs(3), { ms: 1000, fault: () => ({ fail: true }) });
    r.first();
    const s = await (async () => { const p = r.step("down"); await vi.advanceTimersByTimeAsync(3000); return p; })();
    expect(s.ok).toBe(true);
    let got: { ok: boolean } | undefined;
    void r.deps.read((s as { look: number }).look).then((x) => (got = x));
    await vi.advanceTimersByTimeAsync(1100); // (the first call is back, the second is not due)
    r.drop((s as { look: number }).look);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.calls).toHaveLength(1);
    expect(got?.ok, "and the read is answered").toBe(false);
  });
});
