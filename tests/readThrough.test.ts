// B (Dec 22, 11:36 pm): a 4-page homework took 239 s to reach the card: scroll, wait for the AI, hop, scroll, wait...
// and 23 reads of an empty end of page 4. src/main/readThrough.ts takes the pictures while scrolling and reads them
// at most 4 at a time (that queue, and the retries, live in SweepLooks: round 2). Fake page, fake AI, fake clock: $0, no screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readThrough, type RTDeps, type RTItem, type RTRead, type RTStep } from "../src/main/readThrough";
import * as main from "./fixtures/sweepCoreMain";
import { sweepSummary, type SweepResult } from "../src/main/sweepCore";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Item = RTItem & { id?: number };
type Q = { y: number; label: string; h?: number; page?: number; printed?: boolean; place?: number; answer?: string; fuller?: boolean };
const item = (q: Q, id: number, top = 0): Item => ({ label: q.label, answer: q.answer ?? `A${id}`, kind: "none", printed: q.printed ?? true, place: q.place ?? id, fuller: q.fuller ?? false, box: { x: 40, y: q.y - top, width: 400, height: q.h ?? 60 } });
const VIEW = 600, STEP = 330, STEP_MS = 900;
/** Jake's reads, seconds, from his log. */
const JAKE = [5.0, 4.6, 9.3, 4.6, 12.0, 6.6, 13.7, 9.6, 5.7, 6.4].map((s) => s * 1000);

type Call = { t: number; what: string; look: number; at?: unknown };
type World = ReturnType<typeof world>;
type Screen = { items: Item[]; next?: unknown; top: number; page: number };
/** A page (or several, behind Next buttons). `screens` instead of `qs`: each screen's reading is given. */
function world(o: {
  qs?: Q[]; height?: number; start?: number; step?: number; pages?: number;
  screens?: Q[][];
  /** ms the AI takes for a look */
  time?: (look: number, s: Screen) => number;
  /** what the AI says instead of the reading (undefined = the reading) */
  fail?: (s: Screen, attempt: number, inFlight: number) => "error" | "busy" | "hang" | undefined;
  stepFails?: number;
}) {
  const qs = o.qs ?? [], step = o.step ?? STEP;
  const height = o.height ?? Math.max(VIEW, ...qs.map((q) => q.y + 100));
  const max = o.screens ? (o.screens.length - 1) * step : Math.max(0, height - VIEW);
  const pages = o.pages ?? 1;
  let pos = o.start ?? 0, page = 0, n = 0, inFlight = 0, steps = 0;
  const home = pos;
  const at = new Map<number, { top: number; page: number }>([[0, { top: pos, page: 0 }]]);
  const w = {
    calls: [] as Call[], stepTo: [] as { t: number; to: string; ended: boolean; at?: unknown; look: number }[],
    reads: [] as { t: number; done: number; look: number; top: number; page: number; letGo?: number /* shows so far, when it was dropped before its answer */ }[],
    askedAfterDrop: [] as number[],
    drops: [] as number[], shows: [] as { t: number; lines: SweepResult[]; p: { looks: number; read: number; phase: string } }[],
    logs: [] as unknown[], most: 0, stop: false,
    get pos() { return pos; },
    screen(look: number): Screen {
      const { top, page: pg } = at.get(look)!;
      const next = pg < pages - 1 && top >= max ? { x: 10 + pg, y: 20 } : undefined;
      if (o.screens) return { top, page: pg, next, items: o.screens[top / step].map((q, i) => item(q, q.place ?? (top / step) * 100 + i + 1)) };
      return { top, page: pg, next, items: qs.flatMap((q, i) => ((q.page ?? 0) === pg && q.y >= top && q.y + (q.h ?? 60) <= top + VIEW ? [item(q, i + 1, top)] : [])) };
    },
    reading(look: number): RTRead<Item> {
      const s = w.screen(look);
      return { ok: true, items: s.items, more: s.top < max, ...(s.next ? { next: s.next } : {}) };
    },
    deps: null as unknown as RTDeps<Item>,
  };
  const attempts = new Map<number, number>();
  w.deps = {
    step: async (to, nextAt): Promise<RTStep> => {
      w.calls.push({ t: Date.now(), what: `step ${to}`, look: -1, at: nextAt });
      await sleep(STEP_MS);
      if (o.stepFails === ++steps) return { ok: false, text: "I couldn't see the screen." };
      let target = pos;
      if (to === "up") target = Math.max(0, pos - step);
      if (to === "down") target = Math.min(max, pos + step);
      if (to === "back") target = home;
      if (to === "next") (page = Math.min(pages - 1, page + 1)), (target = 0);
      const ended = (to === "up" || to === "down") && target === pos;
      const travelled = to === "next" ? 0 : target - pos;
      pos = target;
      const look = ended ? -1 : ++n;
      if (!ended) at.set(look, { top: pos, page });
      w.stepTo.push({ t: Date.now(), to, ended, at: nextAt, look });
      // A5: the newly shown strip has nothing on it
      const strip = to === "down" ? [pos + VIEW - travelled, pos + VIEW] : [pos, pos - travelled];
      const nothingNew = to === "back" || (!o.screens && !ended && to !== "next" && !qs.some((q) => (q.page ?? 0) === page && q.y < strip[1] && q.y + (q.h ?? 60) > strip[0]));
      return { ok: true, look, ended, travelled, nothingNew };
    },
    read: async (look) => {
      const s = w.screen(look), key = s.page * 1e6 + s.top, attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt);
      if (w.drops.includes(look)) w.askedAfterDrop.push(look);
      w.calls.push({ t: Date.now(), what: "read", look });
      const rec = { t: Date.now(), done: Infinity, look, top: s.top, page: s.page };
      w.reads.push(rec);
      w.most = Math.max(w.most, ++inFlight);
      const how = o.fail?.(s, attempt, inFlight);
      if (how === "hang") return new Promise<never>(() => {});
      await sleep(o.time?.(look, s) ?? 5000);
      inFlight--;
      rec.done = Date.now();
      if (how) return { ok: false, text: how === "busy" ? "The AI is busy." : "Something went wrong.", ...(how === "busy" ? { busy: true } : {}) };
      return w.reading(look);
    },
    drop: (look) => {
      w.drops.push(look);
      const rec = w.reads.find((r) => r.look === look);
      if (rec && rec.done === Infinity) rec.letGo = w.shows.length;
    },
    show: (lines, p) => void w.shows.push({ t: Date.now(), lines: lines.map((l) => ({ ...l })), p: { ...p } }),
    stopped: () => w.stop,
    log: (ev, data) => void w.logs.push([ev, data]),
  };
  return w;
}
type Opt = Parameters<typeof readThrough<Item>>[2];
type Out = Awaited<ReturnType<typeof readThrough<Item>>>;
/** Run it on the fake clock. `firstMs`: the first read had already taken this long. */
async function go(w: World, o: Opt = {}, stopAt?: number): Promise<{ out: Out; took: number }> {
  let out: Out | undefined, err: unknown, took = 0;
  void readThrough<Item>(w.deps, { look: 0, read: w.reading(0) }, o).then((r) => ((out = r), (took = Date.now())), (e) => (err = e));
  for (let i = 0; i < 6000 && !out && !err; i++) {
    if (stopAt !== undefined && Date.now() >= stopAt) w.stop = true;
    await vi.advanceTimersByTimeAsync(100);
  }
  if (err) throw err;
  expect(out, "the run ends").toBeDefined();
  return { out: out!, took };
}
const card = (o: { results: SweepResult[] }) => o.results.map((r) => r.label);
const answers = (o: { results: SweepResult[] }) => o.results.map((r) => r.answer);
const A = (n: number) => Array.from({ length: n }, (_, i) => `A${i + 1}`);
const ups = (w: World) => w.stepTo.filter((s) => s.to === "up" && !s.ended).length;
const downs = (w: World) => w.stepTo.filter((s) => s.to === "down" && !s.ended).length;
/** What holds in every finished run. */
function sound(w: World) {
  expect(w.most, "at most 12 waiting pictures (the 4 at a time are SweepLooks': homeworkFast2Queue.test.ts)").toBeLessThanOrEqual(12);
  const read = w.reads.map((r) => r.look);
  expect(read.length, "no look read twice").toBe(new Set(read).size);
  const places = w.reads.map((r) => `${r.page}:${r.top}`);
  expect(places.length, "no screen read twice").toBe(new Set(places).size);
  // Every picture is asked for at once (R1), so one that turns out not to be needed is let go while the AI may have it.
  // (That SweepLooks then makes no call for one whose call had not begun: homeworkFast2Fuzz.test.ts, on the real one.)
  expect(w.askedAfterDrop, "asked for after it was dropped").toEqual([]);
  const answersOf = (l: number) => w.screen(l).items.map((i) => i.answer);
  const given = new Set([0, ...w.reads.filter((r) => r.letGo === undefined).map((r) => r.look)].flatMap(answersOf)); // (what another picture says too may be there)
  for (const r of w.reads.filter((x) => x.letGo !== undefined)) {
    const late = w.shows.slice(r.letGo).flatMap((x) => x.lines.map((l) => l.answer));
    expect(late.filter((a) => answersOf(r.look).includes(a) && !given.has(a)), `look ${r.look} was dropped before its answer: it is not on the card`).toEqual([]);
  }
  for (const s of w.stepTo) if (!s.ended) expect(read.includes(s.look) || w.drops.includes(s.look) || s.to === "back", `look ${s.look} (${s.to}) read or dropped`).toBe(true);
  expect(read).not.toContain(-1);
  for (const dir of ["up", "down"]) {
    const list = w.stepTo.filter((s) => s.to === dir || s.to === "next" || (dir === "down" && s.to === "back"));
    list.forEach((s, i) => s.ended && expect(list[i + 1]?.to, `no ${dir} step after its end`).not.toBe(dir));
  }
}

// ---------- Jake's run ---------------------------------------------------------------------------
// 4 pages, 15 questions, he started mid page (4 scrolls below the top), an empty end of page 4.
const HOMEWORK: Q[] = [40, 230, 420, 620, 830, 1040, 1250, 1460, 1680, 1900, 2120, 2330, 2520, 2700, 2830].map((y, i) => ({ y, label: String(i + 1) }));
const jake = (time: (look: number) => number = (l) => JAKE[l % JAKE.length]) => world({ qs: HOMEWORK, height: 3400, start: 1320, time });
const FIRST = JAKE[0]; // the first read, before readThrough is called

describe("Jake's run, replayed", () => {
  it("every answer on the card within 40 s of the first look, the first ones at once", async () => {
    const w = jake();
    const { out, took } = await go(w);
    sound(w);
    expect(answers(out)).toEqual(A(15));
    expect(card(out)).toEqual(HOMEWORK.map((q) => q.label));
    const full = w.shows.find((s) => s.lines.length === 15)!;
    expect(FIRST + full.t, "ms from the first look to a full card").toBeLessThanOrEqual(40_000);
    expect(FIRST + took).toBeLessThanOrEqual(40_000);
    // the first answers: before any picture is taken
    expect(w.shows[0].t).toBe(0);
    expect(w.shows[0].lines.map((l) => l.answer)).toEqual(w.screen(0).items.map((i) => i.answer));
    // up to the top (4), then down to the end (5); the empty last strip is not read
    expect([ups(w), downs(w)]).toEqual([4, 5]);
    expect(w.reads.length).toBeLessThanOrEqual(8);
    expect(w.reads.map((r) => r.look), "the first screen was read already").not.toContain(0);
    expect(w.reads.map((r) => r.top), "the student's own screen is not read again").not.toContain(1320);
    expect(w.pos, "back where the student was").toBe(1320);
    expect(w.stepTo.filter((s) => s.to === "next")).toEqual([]);
    const timeline = [`0.0 first look; ${FIRST / 1000} s read, ${w.shows[0].lines.length} answers on the card`, ...w.calls.map((c) => `${((FIRST + c.t) / 1000).toFixed(1)} ${c.what}${c.look > 0 ? ` ${c.look}` : ""}`), ...w.shows.slice(1).map((s) => `${((FIRST + s.t) / 1000).toFixed(1)} card: ${s.lines.length} (${s.p.phase})`)];
    process.stdout.write(`NEW ${((FIRST + took) / 1000).toFixed(1)} s\n${timeline.sort((a, b) => parseFloat(a) - parseFloat(b)).join("\n")}\n`);
    // the same page, the old way (main's loop: one read, a hop per question, a scroll, the next read)
    vi.setSystemTime(0);
    let pos = 1320, n = 0;
    const old = main.sweepCore<main.SweepItemCore>(
      {
        plan: async () => (await sleep(JAKE[n++ % 10]), { ok: true, more: pos < 2800, items: HOMEWORK.flatMap((q, i) => (q.y >= pos && q.y + 60 <= pos + VIEW ? [{ label: q.label, answer: `A${i + 1}`, kind: "none" as const }] : [])) }),
        fill: async () => (await sleep(2000), false),
        scroll: async () => (await sleep(1500), pos < 2800 ? ((pos = Math.min(2800, pos + STEP)), true) : false),
        up: async () => (await sleep(1500), pos > 0 ? ((pos = Math.max(0, pos - STEP)), true) : false),
        top: async () => void (pos = 0),
        stopped: () => false,
      },
      { fill: false }
    );
    let end = 0;
    void old.then(() => (end = Date.now()));
    await vi.advanceTimersByTimeAsync(600_000);
    process.stdout.write(`OLD ${(end / 1000).toFixed(1)} s (main's loop, same page and AI times, ${n} reads)\n`);
    expect(end).toBeGreaterThan(2 * (FIRST + took));
  });
  it("the card grows in page order, and no line that is on it goes away", async () => {
    const w = jake();
    const { out } = await go(w);
    const final = answers(out);
    let before: string[] = [];
    expect(w.shows.length).toBeGreaterThanOrEqual(3);
    for (const s of w.shows) {
      const now = s.lines.map((l) => l.answer);
      expect(now, "page order").toEqual(final.filter((a) => now.includes(a)));
      expect(before.filter((a) => !now.includes(a))).toEqual([]);
      expect(s.p.read).toBeLessThanOrEqual(s.p.looks);
      before = now;
    }
  });
  it("says it is reading while he scrolls, then that he is checking; no more scrolling down after that", async () => {
    const w = jake();
    await go(w);
    const at = w.shows.findIndex((s) => s.p.phase === "checking");
    expect(at, "a checking phase while the last reads are out").toBeGreaterThan(0);
    expect(w.shows.slice(at).every((s) => s.p.phase === "checking")).toBe(true);
    expect(w.calls.filter((c) => c.what === "step down" && c.t > w.shows[at].t)).toEqual([]);
  });
  it("the pictures do not wait for the AI", async () => {
    const w = jake(() => 30_000);
    await go(w);
    expect(Math.max(...w.stepTo.filter((s) => s.to !== "back").map((s) => s.t))).toBeLessThan(15_000);
  });
  it("answers coming back in any order give the same card", async () => {
    for (let seed = 1; seed <= 40; seed++) {
      vi.setSystemTime(0);
      const w = jake((l) => 500 + ((Math.imul(seed * 31 + l, 2654435761) >>> 8) % 14_000));
      const { out } = await go(w);
      sound(w);
      expect(answers(out), `seed ${seed}`).toEqual(A(15));
      expect(card(out), `seed ${seed}`).toEqual(HOMEWORK.map((q) => q.label));
    }
  });
  it("the first screen's questions come back for the tags, labelled as on the card", async () => {
    const w = jake();
    const { out } = await go(w);
    expect(out.here.map((i) => [i.label, i.answer, i.box])).toEqual(w.screen(0).items.map((i) => [i.label, i.answer, i.box]));
    expect(out.unread ?? []).toEqual([]);
  });
  it("from the top of a page that fits on the screen: the card at once, nothing read again (B7)", async () => {
    const w = world({ qs: [{ y: 60, label: "1" }, { y: 300, label: "2" }], height: 600 });
    const { out, took } = await go(w);
    expect(answers(out)).toEqual(A(2));
    expect(w.reads).toEqual([]);
    expect(w.shows[0].t).toBe(0);
    expect(took).toBeLessThanOrEqual(2 * STEP_MS + 200); // at most: nothing above, nothing below
  });
});

// ---------- where the set starts -----------------------------------------------------------------
describe("the start of the set", () => {
  const set = (first: number, y0: number, n: number): Q[] => Array.from({ length: n }, (_, i) => ({ y: y0 + i * 300, label: String(first + i) }));
  it("notes above that number their own lines are not part of it: screens above the start are dropped", async () => {
    const notes = set(1, 40, 4), test = set(1, 2000, 8);
    const w = world({ qs: [...notes, ...test], start: 3200, time: () => 3000 });
    const { out } = await go(w);
    sound(w);
    expect(answers(out)).toEqual(A(12).slice(4));
    expect(card(out)).toEqual(test.map((q) => q.label));
  });
  it.each([5, 7])("a range from %i: up only as far as that one", async (from) => {
    const w = world({ qs: set(1, 40, 16), start: 3600 });
    const { out } = await go(w, { range: { from, to: 16 } });
    sound(w);
    expect(card(out)).toEqual(Array.from({ length: 17 - from }, (_, i) => String(from + i)));
    expect(out.unseen ?? []).toEqual([]);
  });
  it("letters alone are parts, not a start: he goes up to the number", async () => {
    const w = world({ screens: [[{ y: 100, label: "1", place: 1 }], [{ y: 100, label: "7", place: 2 }], [{ y: 100, label: "a", place: 3 }, { y: 300, label: "b", place: 4 }]], start: 2 * STEP });
    const { out } = await go(w);
    expect(ups(w)).toBe(2);
    expect(card(out)).toEqual(["1", "7", "a", "b"]);
  });
  it("12 is the lowest seen and 1 is wanted: 3 empty screens are not the start (R2)", async () => {
    const w = world({ qs: [...set(8, 900, 2), ...set(12, 2600, 3)], start: 2600, time: () => 2000 });
    const { out } = await go(w);
    sound(w);
    expect(card(out)).toEqual(["8", "9", "12", "13", "14"]);
  });
  it("... 6 empty screens in a row are, and he says there may be more above", async () => {
    const w = world({ qs: [...set(8, 40, 2), ...set(12, 4000, 3)], start: 4000, time: () => 2000 });
    const { out } = await go(w);
    sound(w);
    expect(card(out)).toEqual(["12", "13", "14"]);
    expect(out.missed).toEqual([]);
    expect(sweepSummary(out, false)).toContain("I started at 12. There may be more above it.");
  });
  it("10 screens up at most", async () => {
    const w = world({ qs: set(100, 40, 30), start: 8000 });
    const { out } = await go(w, { maxLooks: 40 });
    sound(w);
    expect(ups(w)).toBeLessThanOrEqual(10);
    expect(card(out).at(-1)).toBe("129");
  });
});

// ---------- range, picked area, Next, Stop, the backstop ------------------------------------------
describe("the same promises as today", () => {
  const long: Q[] = Array.from({ length: 40 }, (_, i) => ({ y: 40 + i * 300, label: String(i + 1) }));
  it("\"1 through 3\": only those, and he stops soon after", async () => {
    const w = world({ qs: long, time: () => 2000 });
    const { out } = await go(w, { range: { from: 1, to: 3 } });
    sound(w);
    expect(card(out)).toEqual(["1", "2", "3"]);
    expect(downs(w)).toBeLessThanOrEqual(8);
  });
  it("a number of the range that is not there is said", async () => {
    const w = world({ qs: [{ y: 40, label: "1" }, { y: 300, label: "3" }], height: 600 });
    const { out } = await go(w, { range: { from: 1, to: 3 } });
    expect(out.unseen).toEqual(["2"]);
  });
  it("a picked area never scrolls", async () => {
    const w = world({ qs: long, start: 900 });
    const { out } = await go(w, { noScroll: true });
    expect(w.calls).toEqual([]);
    expect(answers(out)).toEqual(w.screen(0).items.map((i) => i.answer));
  });
  it("Next is pressed only after the last screen's read says there is one", async () => {
    const w = world({ qs: [0, 1, 2].map((page) => ({ page, y: 100, label: String(page + 1) })), pages: 3, height: 600, time: () => 7000 });
    const { out } = await go(w);
    expect(card(out)).toEqual(["1", "2", "3"]);
    const next = w.stepTo.filter((s) => s.to === "next");
    expect(next.map((s) => s.at)).toEqual([{ x: 10, y: 20 }, { x: 11, y: 20 }]);
    next.forEach((s, i) => expect(s.t - STEP_MS, `Next ${i + 1} waits for the read`).toBeGreaterThanOrEqual(i ? w.reads.find((r) => r.page === i)!.done : 0));
    expect(w.most).toBeLessThanOrEqual(4);
  });
  it("Stop at any moment: nothing more is read or scrolled, the card keeps what it has", async () => {
    for (const stopAt of [300, 1000, 2500, 4000, 6000, 9500, 12_000, 17_000, 22_000]) {
      vi.setSystemTime(0);
      const w = jake();
      const { out } = await go(w, {}, stopAt);
      if (!out.stopped) continue; // it was done first
      expect(w.calls.filter((c) => c.t > stopAt + 100), `stop at ${stopAt}`).toEqual([]);
      const had = w.shows.filter((s) => s.t <= stopAt).at(-1)!.lines.map((l) => l.answer);
      expect(had.filter((a) => !answers(out).includes(a)), `stop at ${stopAt}`).toEqual([]);
    }
    const w = jake();
    vi.setSystemTime(0);
    expect((await go(w, {}, 3000)).out.stopped).toBe(true);
  });
  it.each([["told there is nothing new", 80], ["the AI finds nothing on them", 0]])("the backstop: 6 looks without a question and he is done (%s)", async (_n, extra) => {
    const qs: Q[] = [{ y: 40, label: "1" }, { y: 300, label: "2" }];
    // a page that never says it ended
    const w = world({ qs, height: 100_000, time: () => 300 });
    if (!extra) {
      const step = w.deps.step;
      w.deps.step = async (...a) => { const r = await step(...a); return r.ok && a[0] !== "back" ? { ...r, nothingNew: false } : r; };
    }
    const { out } = await go(w);
    expect(card(out)).toEqual(["1", "2"]);
    expect(downs(w)).toBeLessThanOrEqual(extra ? 10 : 16);
  });
  it("4 empty screens between two questions are not the end", async () => {
    const w = world({ qs: [{ y: 40, label: "1" }, { y: 2050, label: "2" }], height: 2400 });
    const { out } = await go(w);
    expect(card(out)).toEqual(["1", "2"]);
  });
  it("never more than 30 looks", async () => {
    const w = world({ qs: Array.from({ length: 200 }, (_, i) => ({ y: 40 + i * 300, label: String(i + 1) })), time: () => 1000 });
    await go(w);
    expect(w.stepTo.filter((s) => !s.ended && s.to !== "back").length).toBeLessThanOrEqual(30);
  });
});

// ---------- reads that fail ----------------------------------------------------------------------
describe("a read that fails", () => {
  // one question per screen, no overlap: a screen that is not read is a question missing
  const six = (o: Partial<Parameters<typeof world>[0]> = {}) => world({ qs: Array.from({ length: 6 }, (_, i) => ({ y: i * 600 + 100, label: String(i + 1) })), height: 3600, step: 600, time: () => 3000, ...o });
  const at4 = (s: Screen) => s.top === 1800;
  it.each(["error", "busy"] as const)("\"could not be read\" (%s) is final here: asked once, the others on the card", async (how) => {
    const w = six({ fail: (s) => (at4(s) ? how : undefined) });
    await go(w);
    expect(w.reads.filter((r) => r.top === 1800)).toHaveLength(1);
    expect(w.reads).toHaveLength(5);
  });
  it.each(["error", "busy"] as const)("every time (%s): the others stay, and he knows after which question", async (how) => {
    const w = six({ fail: (s) => (at4(s) ? how : undefined) });
    const { out } = await go(w);
    expect(card(out)).toEqual(["1", "2", "3", "5", "6"]);
    expect(out.unread).toEqual(["3"]);
    expect(w.reads.filter((r) => r.top === 1800)).toHaveLength(1);
  });
  it("Stop while a read hangs: he stops", async () => {
    const w = six({ fail: (s) => (at4(s) ? "hang" : undefined) });
    const { out, took } = await go(w, {}, 8000);
    expect(out.stopped).toBe(true);
    expect(took).toBeLessThanOrEqual(12_000);
  });
  it("the page cannot be moved or seen: the error, and the card keeps what it has", async () => {
    const w = six({ stepFails: 3 });
    const { out } = await go(w);
    expect(out.error).toBe("I couldn't see the screen.");
    expect(card(out)).toContain("1");
  });
});

// ---------- names --------------------------------------------------------------------------------
describe("names on the card", () => {
  const q = (label: string, place: number, y: number, more: Partial<Q> = {}): Q => ({ label, place, y, answer: `p${place}`, ...more });
  const lines = async (screens: Q[][], o: Parameters<typeof world>[0] = {}) => {
    const w = world({ screens, ...o });
    const { out } = await go(w);
    return { out, w, card: out.results.map((r) => `${r.label}=${r.answer}`) };
  };
  it("a lone letter right under its number takes it: 38a, b, c", async () => {
    const r = await lines([[q("38a", 1, 40), q("b", 2, 200), q("c", 3, 360)]]);
    expect(r.card).toEqual(["38a=p1", "38b=p2", "38c=p3"]);
    expect(r.out.here.map((i) => i.label)).toEqual(["38a", "38b", "38c"]);
  });
  it("\"33 b\" is \"33b\"", async () => {
    expect((await lines([[q("33 a", 1, 40), q("33 b", 2, 200)]])).card).toEqual(["33a=p1", "33b=p2"]);
  });
  it.each([["a", "38a"], ["38a", "a"]])("read as %s then %s: the fuller name, one line", async (x, y) => {
    expect((await lines([[q(x, 1, 400)], [q(y, 1, 70)]])).card).toEqual(["38a=p1"]);
  });
  it("Jake's parts: the number seen on one screen, the letters on the next", async () => {
    const r = await lines([[q("33a", 1, 400)], [q("a", 1, 70), q("b", 2, 250), q("c", 3, 430)]]);
    expect(r.card).toEqual(["33a=p1", "33b=p2", "33c=p3"]);
  });
  it.each([
    ["not the next letter", [q("38a", 1, 40), q("c", 2, 200)], ["38a", "c"]],
    ["another question in between", [q("38a", 1, 40), q("12", 2, 200), q("b", 3, 360)], ["38a", "12", "b"]],
    ["the letter is not printed", [q("38a", 1, 40), q("b", 2, 200, { printed: false })], ["38a", "b"]],
    ["nothing above it", [q("b", 1, 40)], ["b"]],
  ] as const)("never a wrong number: %s", async (_n, screen, want) => {
    expect((await lines([screen.slice()])).out.results.map((r) => r.label)).toEqual(want);
  });
  it("never a wrong number: the next page of a quiz", async () => {
    const w = world({ qs: [{ page: 0, y: 100, label: "38a" }, { page: 1, y: 100, label: "b" }], pages: 2, height: 600 });
    expect(card((await go(w)).out)).toEqual(["38a", "b"]);
  });
  it("\"a (2)\" only when the number is unknown", async () => {
    expect((await lines([[q("a", 1, 40)], [q("a", 2, 400)]])).card).toEqual(["a=p1", "a (2)=p2"]);
  });
  it("two different questions with the same name are shown under different names", async () => {
    expect((await lines([[q("5", 1, 40)], [q("5", 2, 400)]])).card).toEqual(["5=p1", "5 (2)=p2"]);
    expect((await lines([[q("1", 1, 40), q("4", 2, 300)], [q("1", 3, 400, { printed: false })]])).card).toEqual(["1=p1", "4=p2", "5=p3"]);
  });
  it("a question that was cut off and is then seen whole: the new answer, one line", async () => {
    expect((await lines([[q("1", 1, 500, { answer: "half" })], [q("1", 1, 170, { answer: "whole", fuller: true })]])).card).toEqual(["1=whole"]);
  });
  it("page order by where it is, not by the order he read", async () => {
    const r = await lines([[q("2", 2, 300), q("1", 1, 40)], [q("4", 4, 300), q("3", 3, 40)]], { start: STEP });
    expect(r.card).toEqual(["1=p1", "2=p2", "3=p3", "4=p4"]);
  });
});

// The way back could not be measured: main says so (home: false) and where it is has not been read yet.
describe("the way back that does not land on the student's place", () => {
  const twelve: Q[] = Array.from({ length: 12 }, (_, i) => ({ y: 40 + i * 260, label: String(i + 1) }));
  it.each([STEP, 2 * STEP])("%i points above it: that screen is read too, and no question is lost (5 to 8 of 12 once were)", async (above) => {
    const w = world({ qs: twelve, start: 1320, time: () => 4000 });
    const step = w.deps.step;
    let landed = -1;
    w.deps.step = async (to, ...rest) => {
      if (to !== "back") return step(to, ...rest);
      // one trip that ends `above` his place
      const r = await step("back", ...rest);
      for (let y = 0; y < above; y += STEP) await step("up");
      landed = w.pos;
      const last = w.stepTo.at(-1)!;
      return r.ok ? { ...r, look: last.look, nothingNew: false, home: false, travelled: r.travelled - above } : r;
    };
    const { out } = await go(w);
    expect(landed).toBe(1320 - above);
    expect(card(out)).toEqual(twelve.map((q) => q.label));
    expect(answers(out)).toEqual(A(12));
  });
});

describe("what the loop logs", () => {
  it("counts only: no answer and no label of the page", async () => {
    const w = world({ qs: [{ y: 40, label: "38a", answer: "SECRETANSWER" }, { y: 900, label: "39", answer: "SECRETTOO" }], height: 1500 });
    await go(w);
    const all = JSON.stringify(w.logs);
    expect(w.logs.length).toBeGreaterThan(0);
    expect(all).not.toMatch(/SECRET|38a/);
  });
});
