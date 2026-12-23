// TEST ONLY. The REAL SweepLooks (with the real PlaceMemory and pageMove) and, on top, the REAL readThrough, on a drawn
// page with a fake AI and fake timers: no fake that ignores the order of the looks. Made-up words only.
// One picture = a bar that stays (40 px) and the scrolled area under it (400 x 400). Points = pixels.
import { expect, vi } from "vitest";
import { SweepLooks } from "../../src/main/sweepLooks";
import { PlaceMemory } from "../../src/main/samePlace";
import { readThrough, type RTDeps, type RTItem, type RTRead } from "../../src/main/readThrough";
import { text, type Gray } from "./pixelPage";

export const W = 400, TOP = 40, VIEW = 400, STEP = 220; // (STEP = 0.55 of the area, as pageMove.STEP)
export const AREA = { x: 0, y: TOP, width: W, height: VIEW };
export const LIMIT = "You've hit today's limit. It resets at midnight.";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const rnd = (n: number) => {
  let v = Math.imul(n ^ 0x5bd1e995, 2246822507);
  v = Math.imul(v ^ (v >>> 13), 3266489909);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
};
export const words = (seed: number, chars = 24) => Array.from({ length: chars }, (_, i) => (i % 6 === 5 ? " " : "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(rnd(seed * 97 + i) * 26)])).join("");

export type PageQ = { y: number; n: number; label?: string };
export type Page = { height: number; qs: PageQ[]; g: Gray };
/** `lines`: text that is no question (a passage, a table), one line at each of these heights. */
export function page(height: number, qs: PageQ[], lines: number[] = []): Page {
  const g: Gray = { w: W, h: height, d: new Uint8Array(W * height).fill(255) };
  for (const q of qs) text(g, `${q.n}. ${words(q.n * 13 + q.y, 22)}`, 8, q.y, 1, 0);
  for (const y of lines) text(g, words(y * 7 + 1, 28), 8, y, 1, 0);
  return { height, qs, g };
}
/** One question a step: question i+1 is on the screen at i*STEP and on no other. `below` = how many screens under the first. */
export const stairs = (below: number) => page(VIEW + below * STEP, Array.from({ length: below + 1 }, (_, i) => ({ y: 200 + i * STEP, n: i + 1 })));

export type Fault = { fail?: boolean; hang?: boolean; busy?: boolean; limit?: boolean; ms?: number };
export type Call = { top: number; t0: number; t1?: number; ok?: boolean; busy?: boolean; limit?: boolean; /** really cancelled: the request is not open any more */ aborted?: boolean; signal?: AbortSignal };
export type PageOpt = {
  start?: number;
  /** ms one AI call takes */ ms?: number | ((top: number, attempt: number) => number);
  /** what goes wrong with the call number `attempt` (1, 2, ...) for the screen at `top` */
  fault?: (top: number, attempt: number) => Fault | undefined;
  /** text at or below this height comes `after` ms after it was first on the screen */
  lazy?: { from: number; after: number };
  /** a clock inside the scrolled area: the words shown right now */
  clock?: () => string;
  shrinkMs?: number;
};
type Shot = { top: number };

export function rig(p: Page, o: PageOpt = {}) {
  const max = Math.max(0, p.height - VIEW);
  let pos = o.start ?? 0, seenLate: number | null = null, stopped = false;
  const places = new PlaceMemory();
  const calls: Call[] = [], wheel: { t: number; dy: number }[] = [], steps: { t: number; to: string }[] = [];
  const tops = new Map<number, number>(); // look -> where its picture was taken
  const kept = new Map<number, { at: number; dropped?: number; done?: number; asked?: number }>();
  const tries = new Map<number, number>();
  const shown: { t: number; answers: string[] }[] = [];

  const late = () => {
    if (!o.lazy) return false;
    if (seenLate === null && pos + VIEW > o.lazy.from) seenLate = Date.now();
    return seenLate === null || Date.now() - seenLate < o.lazy.after;
  };
  const screen = (): Gray => {
    const g: Gray = { w: W, h: TOP + VIEW, d: new Uint8Array(W * (TOP + VIEW)).fill(70) };
    const from = Math.round(pos), hide = late() ? o.lazy!.from : Infinity;
    g.d.fill(255, TOP * W);
    for (let r = 0; r < VIEW; r++) if (from + r < p.height && from + r < hide) g.d.set(p.g.d.subarray((from + r) * W, (from + r + 1) * W), (TOP + r) * W);
    if (o.clock) text(g, o.clock(), 300, TOP + 4, 1, 0);
    return g;
  };
  /** the questions a picture taken at `top` shows */
  const itemsAt = (top: number) =>
    p.qs
      .filter((q) => q.y >= top && q.y + 14 <= top + VIEW && !(o.lazy && q.y >= o.lazy.from && late()))
      .map((q) => ({ label: q.label ?? String(q.n), work: "", answer: `A${q.n}`, kind: "none" as const, printed: true, box: { x: 8, y: TOP + q.y - top, width: 340, height: 14 } }));
  const shot = () => ({ shot: { top: pos }, gray: screen(), scale: 1, mask: null });

  const L = new SweepLooks<Shot, Shot, { ok: true; items: (RTItem & { place?: number })[]; more: boolean }>({
    places,
    look: async () => ({ ok: true, pic: shot() }),
    wait: sleep,
    scroll: async (dy) => {
      wheel.push({ t: Date.now(), dy });
      pos = Math.max(0, Math.min(max, pos + Math.round(dy)));
      return true;
    },
    click: async () => {},
    shrink: async (s) => (o.shrinkMs ? (await sleep(o.shrinkMs), s) : s),
    log: () => {},
    // (`signal`, Z3: SweepLooks cancels a request. One that nothing cancels stays open, as a hung one does.)
    ask: (async (s: Shot, _extra: string, _name: string, signal?: AbortSignal) => {
      const attempt = (tries.get(s.top) ?? 0) + 1;
      tries.set(s.top, attempt);
      const c: Call = { top: s.top, t0: Date.now(), signal };
      calls.push(c);
      const f = o.fault?.(s.top, attempt);
      const cancelled = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => (c.t1 === undefined && ((c.t1 = Date.now()), (c.aborted = true), (c.ok = false)), reject(new Error("aborted")))));
      if (f?.hang) return cancelled;
      await Promise.race([sleep(f?.ms ?? (typeof o.ms === "function" ? o.ms(s.top, attempt) : o.ms ?? 4000)), cancelled]);
      c.t1 = Date.now();
      c.ok = !(f?.fail || f?.busy || f?.limit);
      if (f?.limit) return (c.limit = true), { ok: false, text: LIMIT, limit: true };
      if (f?.busy) return (c.busy = true), { ok: false, text: "My brain is overloaded for a second. Try again in a moment.", busy: true };
      if (f?.fail) return { ok: false, text: "My brain service is having a hiccup. Try again in a moment." };
      const items = itemsAt(s.top) as unknown as (RTItem & { place?: number; printed?: boolean })[];
      return {
        ok: true,
        placed: items.map((i) => ({ label: i.label, answer: i.answer, printed: i.printed, box: { ...i.box } })),
        reply: { ok: true, items, more: s.top < max },
        put: (at: object[]) => at.forEach((x, i) => Object.assign(items[i], x)),
      };
    }) as never,
  });

  /** what milo:sweep-plan does: the first picture, read already */
  function first() {
    places.start("run");
    const pic = shot(), items = itemsAt(pos) as unknown as RTItem[];
    places.look(pic.gray, items.map((i) => ({ label: i.label, answer: i.answer, printed: true, box: { ...i.box } })), 1, null).forEach((x, i) => Object.assign(items[i], x));
    return { look: L.begin(pic), read: { ok: true as const, items, more: pos < max } };
  }
  const area = { box: AREA, pixels: () => AREA };
  async function step(to: "up" | "down" | "back" | "next") {
    steps.push({ t: Date.now(), to });
    const r = await L.step(to, undefined, area);
    if (r.ok && !r.ended) tops.set(r.look, Math.round(pos)), kept.set(r.look, { at: Date.now() });
    return r;
  }
  const drop = (n: number) => {
    const k = kept.get(n);
    if (k) k.dropped ??= Date.now();
    L.drop(n);
  };
  const deps: RTDeps<RTItem> = {
    step,
    read: async (n) => {
      const k = kept.get(n)!;
      k.asked ??= Date.now();
      const r = await L.read(n, "", "");
      k.done = Date.now();
      return r as RTRead<RTItem>;
    },
    drop,
    show: (lines) => void shown.push({ t: Date.now(), answers: lines.map((l) => l.answer) }),
    stopped: () => stopped,
  };
  const stop = (how: "button" | "loop") => {
    stopped = true;
    if (how === "button") L.end(), places.end(); // (milo:task-stop)
  };
  return {
    L, places, deps, first, step, drop, stop, itemsAt, screen, calls, wheel, steps, tops, kept, shown,
    get pos() { return pos; },
    /** (a look into SweepLooks: the pictures it still has) */
    pictures: () => (L as unknown as { looks: unknown[] }).looks.length,
  };
}
export type Rig = ReturnType<typeof rig>;

/** R1's invariant and its limit, right now. Returns what is wrong, or null. */
export function broken(r: Rig): string | null {
  const now = Date.now();
  const live = r.calls.filter((c) => c.t1 === undefined && now - c.t0 < 45_000);
  if (live.length > 4) return `${live.length} AI calls at once`;
  if (r.calls.some((c) => c.limit)) return null; // (R9: after today's limit nothing is sent any more)
  const open = [...r.kept].filter(([, k]) => k.dropped === undefined && k.done === undefined).sort((a, b) => a[0] - b[0])[0];
  if (!open) return null;
  const [look, k] = open, top = r.tops.get(look), mine = r.calls.filter((c) => c.top === top);
  if (mine.some((c) => c.t1 === undefined && now - c.t0 <= 45_100)) return null;
  const since = Math.max(k.at, ...mine.map((c) => c.t1 ?? c.t0 + 45_000));
  return now - since > 1100 ? `look ${look} (screen ${top}) has no place, and no AI call for ${now - since} ms (after ${mine.length} calls)` : null;
}

export type Out = Awaited<ReturnType<typeof readThrough<RTItem>>>;
/** readThrough on the fake clock, the invariant looked at every 50 ms. */
export async function run(r: Rig, o: { at?: (t: number) => void; opts?: Parameters<typeof readThrough<RTItem>>[2]; max?: number } = {}) {
  vi.setSystemTime(0);
  const first = r.first();
  let out: Out | undefined, err: unknown, took = 0, wrong: string | null = null;
  void readThrough<RTItem>(r.deps, first, o.opts ?? {}).then((x) => ((out = x), (took = Date.now())), (e) => (err = e));
  for (let i = 0; i < (o.max ?? 8000) && !out && !err; i++) {
    o.at?.(Date.now());
    await vi.advanceTimersByTimeAsync(50);
    if (!out) wrong ??= broken(r) && `at ${Date.now()} ms: ${broken(r)}`;
  }
  if (err) throw err;
  expect(out, "the run ends").toBeDefined();
  return { out: out!, took, wrong };
}
