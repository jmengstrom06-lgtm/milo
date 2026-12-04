// "Look at problem 37", fast (Dec 4 2026: 17 to 30 s from the ask to the first word of the lesson). One capture,
// then two calls at once: a small fast call that only finds the problem and its printed parts (the purple box goes
// up the moment it answers, with one short line), and the lesson itself, streamed, so part A is spoken while B and
// C are still being written. Same problem on the same screen within 10 minutes reuses the lesson.
// Fallbacks: the stream fails -> today's full lesson; the locate call fails -> the lesson's own whole-problem box.
// Never worse than today. Pure: every call and the clock are passed in (tests/lookFast.test.ts).

import { completedItems } from "./toolStream";
import type { PBox, PStep, RawPart } from "./lessonParts";

/** What the fast locate call found (boxes in overlay points). */
export type Located = { found: boolean; box: PBox | null; label: string; problemText: string; parts: RawPart[] };
/** The first fields of the streamed lesson, as soon as they are complete. */
export type Head = { found?: boolean; target?: PBox | null; label?: string };

export type LookEvent =
  | { kind: "located"; box: PBox; label: string; problemText: string; parts: RawPart[]; from: "locate" | "lesson" }
  | { kind: "step"; index: number; step: PStep }
  | { kind: "restart"; why: string } // what was shown can't stand: the final answer replaces it (today's way)
  | { kind: "done" };

export type FastDeps<R> = {
  emit: (ev: LookEvent) => void;
  /** the small fast call: the problem's box and its printed parts only (null = the call failed) */
  locate: () => Promise<Located | null>;
  /** the lesson, streamed: onHead once its first fields are complete, onStep for each complete line.
   *  Resolves to the whole lesson (null = the stream failed). */
  stream: (onHead: (h: Head) => void, onStep: (s: PStep) => void) => Promise<unknown | null>;
  /** today's whole lesson, the slow way (the fallback) */
  full: () => Promise<R>;
  /** turn the streamed lesson into the result (checks, plan, boxes); extra lines it adds are sent as steps */
  finish: (lesson: unknown, located: Located | null) => Promise<{ result: R; extra: PStep[] }>;
  log?: (ev: string, data: Record<string, unknown>) => void;
};

/** "37", "Q5", "#3b" -> "37" / "5" / "3b": the label as compared. (pure) */
export const normLabel = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/^(?:#|no\.?|number|problem|question|exercise|q)\s*/, "")
    .replace(/[^a-z0-9]/g, "");

/** Run the fast look. Resolves to the result (fast or fallback). */
export async function runFastLook<R>(d: FastDeps<R>): Promise<{ result: R; how: "stream" | "full" }> {
  let located: Located | null = null;
  let shown = false; // the "located" event went out
  let restarted = false;
  let head: Head | null = null;
  const pending: PStep[] = []; // lines that arrived before the box
  let sent = 0;
  const flush = () => {
    if (!shown || restarted) return;
    while (pending.length) d.emit({ kind: "step", index: sent++, step: pending.shift()! });
  };
  const show = (ev: Extract<LookEvent, { kind: "located" }>) => {
    if (shown || restarted) return;
    shown = true;
    d.emit(ev);
    flush();
  };
  const restart = (why: string) => {
    if (restarted) return;
    restarted = true;
    d.log?.("fast_restart", { why });
    if (shown) d.emit({ kind: "restart", why });
  };

  let locateDone = false;
  const headBox = () => (head?.found !== false && head?.target ? head.target : null);
  const onHead = (h: Head) => {
    head = { ...head, ...h };
    // the two calls must agree on WHICH problem: a different printed label means one of them is wrong
    if (located?.found && head.label && located.label && normLabel(head.label) !== normLabel(located.label)) restart("label_mismatch");
    // the locate call failed: today's whole-problem box, from the lesson itself
    const hb = headBox();
    if (locateDone && !located && hb) show({ kind: "located", box: hb, label: head.label ?? "", problemText: "", parts: [], from: "lesson" });
  };
  const onStep = (s: PStep) => {
    if (!s || typeof s.say !== "string" || !s.say.trim()) return; // (a broken line is skipped, never spoken)
    pending.push({ say: s.say, write: typeof s.write === "string" ? s.write : "", ...(typeof s.part === "string" && s.part ? { part: s.part } : {}) });
    flush();
  };

  const streamP = d.stream(onHead, onStep).catch(() => null);
  const locP = d.locate().catch(() => null);
  located = await locP;
  locateDone = true;
  if (located && (!located.found || !located.box)) {
    // nothing found where the student pointed: today's way (it may ask "which one?")
    d.log?.("fast_not_found", {});
    restart("not_found");
    return { result: await d.full(), how: "full" };
  }
  if (located?.box) {
    const h = head as Head | null;
    if (h?.label && located.label && normLabel(h.label) !== normLabel(located.label)) restart("label_mismatch");
    else show({ kind: "located", box: located.box, label: located.label, problemText: located.problemText, parts: located.parts, from: "locate" });
  } else {
    const hb = headBox();
    if (hb) show({ kind: "located", box: hb, label: (head as Head | null)?.label ?? "", problemText: "", parts: [], from: "lesson" });
  }

  const lesson = await streamP;
  if (!lesson) {
    restart("stream_failed");
    return { result: await d.full(), how: "full" };
  }
  const { result, extra } = await d.finish(lesson, located);
  if (!shown && !restarted) {
    // neither call gave a box in time (or nothing was found): the result is shown the usual way
    restart("no_box");
  }
  for (const s of extra) onStep(s);
  flush();
  if (!restarted) d.emit({ kind: "done" });
  return { result, how: "stream" };
}

// ---- reading the streamed lesson ------------------------------------------------------------------------------

/** The complete string value of a top-level-ish field in partial JSON, or undefined. (pure) */
function strField(partial: string, key: string): string | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(partial);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return undefined;
  }
}
/** The complete flat object value of a field ({ "x": 1, ... }), or undefined. (pure) */
function objField(partial: string, key: string): PBox | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*(\\{[^{}]*\\})`).exec(partial);
  if (!m) return undefined;
  try {
    const o = JSON.parse(m[1]) as PBox;
    return [o.x, o.y, o.width, o.height].every((n) => typeof n === "number" && Number.isFinite(n)) ? o : undefined;
  } catch {
    return undefined;
  }
}

/** Feed it the growing JSON text of the lesson; it hands out the head once, and each new complete line once.
 *  Partial, cut-off or malformed text never throws and never hands out a half line. */
export class StepReader {
  private seen = 0;
  private headSent = false;
  constructor(private onHead: (h: Head) => void, private onStep: (s: PStep) => void) {}
  feed(partial: string) {
    if (typeof partial !== "string") return;
    if (!this.headSent) {
      // the head is ready once the steps begin (or the label and box are both there)
      const label = strField(partial, "target_label");
      const target = objField(partial, "target");
      const foundM = /"found"\s*:\s*(true|false)/.exec(partial);
      const stepsStarted = /"steps"\s*:\s*\[/.test(partial);
      if (stepsStarted || (label !== undefined && target)) {
        this.headSent = true;
        this.onHead({ found: foundM ? foundM[1] === "true" : undefined, target: target ?? null, label: label ?? "" });
      }
    }
    let items: PStep[] = [];
    try {
      items = completedItems<PStep>(partial, "steps");
    } catch {
      return;
    }
    while (this.seen < items.length) this.onStep(items[this.seen++]);
  }
  get count() {
    return this.seen;
  }
}

// ---- reuse: same problem, same screen, within 10 minutes ------------------------------------------------------

export const CACHE_MS = 10 * 60_000;

/** What a request is about, for reuse: the problem's number when one is said ("problem 37", "number thirty
 *  seven" stays words), else the words. (pure) */
export function problemKey(mode: string, request: string): string {
  const t = String(request ?? "").toLowerCase();
  const n = t.match(/\b(?:problem|question|number|exercise|#|q)\s*#?\s*(\d{1,3}[a-z]?)\b/);
  const part = t.match(/\bpart\s+([a-z]|\d)\b/);
  const what = n ? `p${n[1]}${part ? `-${part[1]}` : ""}` : t.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${mode}|${what}`;
}

export type CacheEntry<R> = { key: string; at: number; box: PBox; print: Uint8Array | null; result: R };

/** The last few lessons, each with a fingerprint of its problem's patch of screen. */
export class LessonCache<R> {
  private list: CacheEntry<R>[] = [];
  constructor(private now: () => number = () => Date.now(), private ttl = CACHE_MS, private max = 6) {}
  /** A lesson for this key whose problem's patch still looks the same (same(print, box) says so), or null. */
  get(key: string, same: (print: Uint8Array | null, box: PBox) => boolean): R | null {
    const t = this.now();
    this.list = this.list.filter((e) => t - e.at < this.ttl);
    const e = this.list.find((x) => x.key === key);
    if (!e) return null;
    if (!e.print || !same(e.print, e.box)) {
      this.list = this.list.filter((x) => x !== e); // the page moved: that lesson is gone for good
      return null;
    }
    return e.result;
  }
  put(key: string, box: PBox, print: Uint8Array | null, result: R) {
    this.list = [{ key, at: this.now(), box, print, result }, ...this.list.filter((x) => x.key !== key)].slice(0, this.max);
  }
  clear() {
    this.list = [];
  }
  get size() {
    return this.list.length;
  }
}
