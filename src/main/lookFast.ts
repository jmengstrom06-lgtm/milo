// "Look at problem 37", fast (Dec 4 2026: 17 to 30 s from the ask to the first word of the lesson). One capture,
// then two calls at once: a small fast call that only finds the problem and its printed parts (the purple box goes
// up the moment it answers, with one short line), and the lesson itself, streamed, so part A is spoken while B and
// C are still being written. Same problem on the same screen within 10 minutes reuses the lesson.
// Fallbacks: the stream fails -> today's full lesson; the locate call fails -> the lesson's own whole-problem box.
// Never worse than today. Pure: every call and the clock are passed in (tests/lookFast.test.ts).

import { arrayClosed, completedItems } from "./toolStream";
import type { PBox, PStep, RawPart } from "./lessonParts";

/** What the fast locate call found (boxes in overlay points). which = the "Which one?" question (two windows
 *  could hold the problem): nothing is shown, the student picks. */
export type Located = { found: boolean; box: PBox | null; label: string; problemText: string; parts: RawPart[]; which?: unknown; /** the student drew this box: it is the place, whatever the lesson says */ sure?: boolean };
/** The first fields of the streamed lesson, as soon as the lines begin. */
export type Head = { found?: boolean; target?: PBox | null; label?: string; parts?: RawPart[]; /** other questions in the box they drew (Snap: written before the lines) */ others?: number };

export type LookEvent =
  | { kind: "located"; box: PBox; label: string; problemText: string; parts: RawPart[]; from: "locate" | "lesson" }
  /** the lesson's OWN printed parts (written before its lines), sent before the first line: when the locate call
   *  found no usable parts, these give each part its box (Dec 7: a 5-part problem was taught as one box) */
  | { kind: "parts"; parts: RawPart[] }
  | { kind: "step"; index: number; step: PStep }
  | { kind: "steps_done" } // the lesson has written all its lines (only checks may add one more)
  | { kind: "restart"; why: string } // what was shown can't stand: the final answer replaces it (today's way)
  | { kind: "done" };

/** Why a lesson call beyond the first one was made (logged, so the cost can be measured). */
export type ExtraWhy = "stream_failed" | "not_found";

export type FastDeps<R> = {
  emit: (ev: LookEvent) => void;
  /** the small fast call: the problem's box and its printed parts only (null = the call failed) */
  locate: () => Promise<Located | null>;
  /** the lesson, streamed: onHead once its lines begin, onStep for each complete line.
   *  Resolves to the whole lesson (null = the stream failed). */
  stream: (onHead: (h: Head) => void, onStep: (s: PStep) => void, onStepsEnd?: () => void) => Promise<unknown | null>;
  /** stop the lesson stream (nothing more is paid for once it is no longer wanted) */
  abort?: () => void;
  /** today's whole lesson, the slow way (the fallback): one extra lesson call at most */
  full: (why: ExtraWhy) => Promise<R>;
  /** "Which one?": the student picks (nothing else runs) */
  whichOne?: (which: unknown) => Promise<R>;
  /** turn the streamed lesson into the result (checks, plan, boxes); extra lines it adds are sent as steps.
   *  agree = the lesson is about the problem the box is on. */
  finish: (lesson: unknown, located: Located | null) => Promise<{ result: R; extra: PStep[]; agree: boolean }>;
  log?: (ev: string, data: Record<string, unknown>) => void;
};

/** "37", "Q5", "#3b" -> "37" / "5" / "3b": the label as compared. (pure) */
export const normLabel = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/^(?:#|no\.?|number|problem|question|exercise|q)\s*/, "")
    .replace(/[^a-z0-9]/g, "");

const goodBox = (b: PBox | null | undefined): b is PBox =>
  !!b && [b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n)) && b.width > 4 && b.height > 4;
/** How much two boxes are the same place: their overlap over the smaller one (0..1). (pure) */
export function overlapRatio(a: PBox | null | undefined, b: PBox | null | undefined): number {
  if (!goodBox(a) || !goodBox(b)) return 0;
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.width * a.height, b.width * b.height);
}
export const SAME_PLACE = 0.5;
/** Are the lesson and the box about the same problem? Both printed labels when both have one; otherwise the
 *  lesson's own box must sit on the located box. Can't tell = no. (pure) */
export function sameProblem(lesson: { label?: string; target?: PBox | null }, located: { label?: string; box: PBox | null }): boolean {
  if (lesson.label && located.label) return normLabel(lesson.label) === normLabel(located.label);
  return overlapRatio(lesson.target ?? null, located.box) >= SAME_PLACE;
}

/** Run the fast look. live = the box and lines that went out stand (the lesson is about that problem). */
export async function runFastLook<R>(d: FastDeps<R>): Promise<{ result: R; how: "stream" | "full"; live: boolean }> {
  let located: Located | null = null;
  let locateDone = false;
  let shown = false; // the "located" event went out
  let checked = false; // the lesson's first fields were checked against the box (no line is sent before)
  let restarted = false;
  let head: Head | null = null;
  const pending: PStep[] = []; // lines held until the box is up and the check has run
  let sent = 0;
  let stepsEnded = false;
  let endSent = false;
  let partsSent = false;
  const flush = () => {
    if (!shown || !checked || restarted) return;
    if (!partsSent && pending.length && sent === 0) {
      partsSent = true;
      if (head?.parts && head.parts.length > 1) d.emit({ kind: "parts", parts: head.parts });
    }
    while (pending.length) d.emit({ kind: "step", index: sent++, step: pending.shift()! });
    if (stepsEnded && !endSent) {
      endSent = true;
      d.emit({ kind: "steps_done" });
    }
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
    pending.length = 0;
    d.log?.("fast_restart", { why });
    if (shown) d.emit({ kind: "restart", why });
  };
  // the box and the lesson must be about the SAME problem before a single line is spoken
  const verify = () => {
    if (checked || restarted || !head || !locateDone) return;
    if (located?.sure) {
      if (head.found === false) return restart("nothing_there");
      if (head.others) return restart("several"); // (the app asks: all of them, or one at a time)
      checked = true;
      return flush();
    }
    if (located?.box) {
      if (!sameProblem(head, located)) return restart(head.label && located.label ? "label_mismatch" : "box_mismatch");
      checked = true;
      return flush();
    }
    // the locate call failed: today's whole-problem box, from the lesson itself
    if (head.found !== false && goodBox(head.target)) {
      checked = true;
      show({ kind: "located", box: head.target, label: head.label ?? "", problemText: "", parts: [], from: "lesson" });
    }
  };
  const onHead = (h: Head) => {
    head = { ...head, ...h };
    verify();
  };
  const onStep = (s: PStep) => {
    if (!s || typeof s.say !== "string" || !s.say.trim() || restarted) return; // (a broken line is skipped, never spoken)
    pending.push({ say: s.say, write: typeof s.write === "string" ? s.write : "", ...(typeof s.part === "string" && s.part ? { part: s.part } : {}) });
    flush();
  };

  const onStepsEnd = () => {
    stepsEnded = true;
    flush();
  };
  const streamP = d.stream(onHead, onStep, onStepsEnd).catch(() => null);
  located = await d.locate().catch(() => null);
  locateDone = true;
  if (located?.which && d.whichOne) {
    // two windows could hold it: ask which, and don't pay for a lesson on a guess
    d.abort?.();
    restart("which_one");
    return { result: await d.whichOne(located.which), how: "full", live: false };
  }
  if (located && (!located.found || !located.box)) {
    // nothing found where the student pointed: today's way (it may ask "which one?")
    d.abort?.();
    restart("not_found");
    return { result: await d.full("not_found"), how: "full", live: false };
  }
  verify(); // (the lesson's first fields may be in already: a mismatch then shows nothing at all)
  if (located?.box) show({ kind: "located", box: located.box, label: located.label, problemText: located.problemText, parts: located.parts, from: "locate" });

  const lesson = await streamP;
  if (!lesson) {
    restart("stream_failed");
    return { result: await d.full("stream_failed"), how: "full", live: false };
  }
  const { result, extra, agree } = await d.finish(lesson, located);
  if (!agree) restart("finish_disagree"); // the finished lesson is about another problem: shown the usual way
  if (!shown || !checked) restart("no_box"); // neither call gave a box that could be checked
  for (const s of extra) onStep(s);
  flush();
  if (!restarted) d.emit({ kind: "done" });
  return { result, how: "stream", live: !restarted };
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

/** The lesson's own parts, if it wrote them before its lines (each with its flat pixel box). Never throws. */
function flatParts(partial: string): RawPart[] | undefined {
  try {
    if (!arrayClosed(partial, "parts")) return undefined;
    const items = completedItems<{ label?: unknown; starts?: unknown; x?: unknown; y?: unknown; width?: unknown; height?: unknown }>(partial, "parts");
    const out = items
      .filter((p) => p && [p.x, p.y, p.width, p.height].every((n) => typeof n === "number" && Number.isFinite(n)))
      .map((p) => ({ label: String(p.label ?? "").slice(0, 8), starts: String(p.starts ?? "").slice(0, 80), box: { x: p.x as number, y: p.y as number, width: p.width as number, height: p.height as number } }));
    return out.length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Feed it the growing JSON text of the lesson; it hands out the head once, and each new complete line once.
 *  Partial, cut-off or malformed text never throws and never hands out a half line. */
export class StepReader {
  private seen = 0;
  private headSent = false;
  private partsChecked = false;
  private ended = false;
  constructor(private onHead: (h: Head) => void, private onStep: (s: PStep) => void, private onEnd?: () => void) {}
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
        const others = stepsStarted ? completedItems(partial.slice(0, partial.search(/"steps"\s*:\s*\[/)), "others").length : 0;
        this.onHead({ ...(others ? { others } : {}), found: foundM ? foundM[1] === "true" : undefined, target: target ?? null, label: label ?? "" });
      }
    }
    if (!this.partsChecked && /"steps"\s*:\s*\[/.test(partial)) {
      // the lines begin: the parts it wrote before them (if any) go out now, once, ahead of the first line
      this.partsChecked = true;
      const parts = flatParts(partial.slice(0, partial.search(/"steps"\s*:\s*\[/)));
      if (parts) this.onHead({ parts });
    }
    let items: PStep[] = [];
    try {
      items = completedItems<PStep>(partial, "steps");
    } catch {
      return;
    }
    while (this.seen < items.length) this.onStep(items[this.seen++]);
    if (!this.ended && this.seen > 0 && arrayClosed(partial, "steps")) {
      this.ended = true;
      this.onEnd?.();
    }
  }
  get count() {
    return this.seen;
  }
}

// ---- reuse: same problem, same screen, within 10 minutes ------------------------------------------------------

export const CACHE_MS = 10 * 60_000;

/** What a request is about, for reuse: only a problem said by its number ("problem 37", "question 4 part b").
 *  "This one" could be any problem on the page, so it is never reused (""). (pure) */
export function problemKey(mode: string, request: string): string {
  const t = String(request ?? "").toLowerCase();
  const n = t.match(/\b(?:problem|question|number|exercise|#|q)\s*#?\s*(\d{1,3}[a-z]?)\b/);
  if (!n) return "";
  const part = t.match(/\bpart\s+([a-z]|\d)\b/);
  return `${mode}|p${n[1]}${part ? `-${part[1]}` : ""}`;
}

export type CacheEntry<R> = { key: string; at: number; box: PBox; print: Uint8Array | null; result: R };

/** The last few lessons, each with a fingerprint of its problem's patch of screen. */
export class LessonCache<R> {
  private list: CacheEntry<R>[] = [];
  constructor(private now: () => number = () => Date.now(), private ttl = CACHE_MS, private max = 6) {}
  /** A lesson for this key whose problem's patch still looks the same (same(print, box) says so), or null. */
  get(key: string, same: (print: Uint8Array | null, box: PBox) => boolean): R | null {
    if (!key) return null;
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
    if (!key) return;
    this.list = [{ key, at: this.now(), box, print, result }, ...this.list.filter((x) => x.key !== key)].slice(0, this.max);
  }
  clear() {
    this.list = [];
  }
  get size() {
    return this.list.length;
  }
}
