// A homework lesson as an ordered list of parts (A, B, C…), each with its own place on screen and its own lines.
// Pure logic (no Electron, no AI): the plan, the box that follows Milo's voice, the voice controls, the opening
// line, and "explain it differently". The renderer and the main process both use it; tests/lessonParts.test.ts.
import { sideTalk } from "./sideTalk";

export type PBox = { x: number; y: number; width: number; height: number };
export type PStep = { say: string; write: string; part?: string };
/** A part as the model returned it (box already in the same units as the problem's box). */
export type RawPart = { label?: string; starts?: string; answer?: string; box?: PBox | null };
export type LessonLike = { steps: PStep[]; problem_text?: string; target_label?: string };
export type PlanPart = {
  /** "A", "B"… or "" for a single-part problem (no label is ever shown then) */
  label: string;
  box: PBox;
  /** indexes into lesson.steps, in speaking order */
  steps: number[];
  answer: string;
};
export type LessonPlan = {
  parts: PlanPart[];
  /** indexes into lesson.steps in the order Milo says them (problem order: A, B, C) */
  order: number[];
  /** the problem's number as printed ("37"), or "" */
  problem: string;
  /** how many parts are printed in the problem (3 for "just do part B" of a, b, c: the label reads "Part B of 3") */
  total: number;
  /** always "" now: when parts can't be found it is quietly one problem (kept so older callers still read it) */
  note: string;
  /** why the parts were kept or dropped (for the log, never spoken) */
  why: string;
};

/** Milo purple: the "where Milo is looking" box. */
export const BOX_PURPLE = "#A77BFF";
/** Teach mode: the breath after a part before "Ready for part B?" */
export const PART_PAUSE_MS = 600;
export const WHICH_PROBLEM = "Which problem? Point me to it or say its number.";
export const WORKED_EXAMPLE_OFFER = "Want me to show it with a fully worked example?";

// ---- part labels: a/b/c, A)/B), (a), i/ii/iii, 1/2/3 --------------------------------------------------------
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
type Family = "letter" | "roman" | "number";
/** A label as the model (or a step tag) wrote it, stripped to its core: "(a)" -> "a", "Part II." -> "ii", "3)" -> "3". */
const core = (s: unknown) => {
  const m = String(s ?? "").toLowerCase().match(/^\s*(?:part\s+)?\(?([a-z]{1,4}|\d{1,2})\)?[.:)]?\s*$/);
  return m ? m[1] : "";
};
/** Which style a set of labels is in: every one a roman numeral in the i, ii, iii run; or single letters; or numbers. */
function familyOf(labels: string[]): Family | null {
  if (labels.length < 1 || labels.some((l) => !l)) return null;
  if (labels.every((l) => /^\d{1,2}$/.test(l))) return "number";
  // "i" on its own could be a letter (h, i, j): roman only when a label is unmistakably roman (ii, iv…)
  if (labels.every((l) => ROMAN.includes(l)) && labels.some((l) => l.length > 1)) return "roman";
  if (labels.every((l) => /^[a-z]$/.test(l))) return "letter";
  return null;
}
/** Where a label sits in its run: a=0, b=1 / i=0, ii=1 / 1=0, 2=1. */
const rank = (l: string, f: Family) => (f === "letter" ? l.charCodeAt(0) - 97 : f === "roman" ? ROMAN.indexOf(l) : Number(l) - 1);
const MARK: Record<Family, RegExp> = {
  letter: /(?:^|[\s;])\(?([a-z])[.):](?=\s)/gi,
  roman: /(?:^|[\s;])\(?(x?i{1,3}|i?[vx]|vi{1,3}|xi{1,2})[.):](?=\s)/gi,
  number: /(?:^|[\s;])\(?(\d{1,2})[.)](?=\s)/g,
};
/** The part labels really printed in the problem's text, in one style, as a run that starts at the first one
 *  (a, b, c / i, ii, iii / 1, 2, 3) and climbs one at a time. A stray "e." mid-sentence is not a part. */
export function printedParts(text: string, family: Family = "letter"): string[] {
  const out: string[] = [];
  const re = new RegExp(MARK[family].source, MARK[family].flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(` ${text ?? ""} `))) {
    const l = m[1].toLowerCase();
    if (rank(l, family) === out.length) out.push(l);
  }
  return out.length >= 2 ? out : [];
}

const area = (b: PBox) => Math.max(0, b.width) * Math.max(0, b.height);
function overlap(a: PBox, b: PBox) {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}
const okBox = (b: PBox | null | undefined): b is PBox =>
  !!b && [b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n)) && b.width > 4 && b.height > 4;

/**
 * The lock-on result is kept only if it is still the same question: it overlaps the first guess AND it did not
 * shrink to a sliver of it (Dec 4: a 437pt problem "locked on" to one 36pt line, part c, while he said "part a").
 */
export function acceptRefine(refined: PBox, first: PBox): boolean {
  if (!okBox(refined) || !okBox(first)) return false;
  const inter = overlap(refined, first);
  return inter > 0.3 * Math.min(area(refined), area(first)) && area(refined) >= 0.5 * area(first);
}

/**
 * The claimed parts that are really there: every label printed in the problem's own text (a run a, b, c…), each
 * with its own place inside the problem's box, no two in the same place. Sorted in problem order. (pure)
 */
export function checkParts(problemText: string, box: PBox, rawParts: RawPart[] = []): { ok: true; sorted: { p: RawPart; l: string }[] } | { ok: false; why: string } {
  const claimed = (Array.isArray(rawParts) ? rawParts : []).filter(Boolean);
  if (claimed.length < 2) return { ok: false, why: claimed.length ? "one_part" : "no_parts" };
  const labels = claimed.map((p) => core(p.label));
  const family = familyOf(labels);
  if (!family) return { ok: false, why: "bad_label" };
  if (new Set(labels).size !== labels.length) return { ok: false, why: "repeated_label" };
  // really in the problem: each label is printed in the problem's own text
  const printed = printedParts(problemText, family);
  if (!printed.length) return { ok: false, why: "no_markers_in_text" };
  if (labels.some((l) => !printed.includes(l))) return { ok: false, why: "label_not_in_text" };
  // problem order (A, B, C), whatever order the model listed them in
  const sorted = claimed.map((p, i) => ({ p, l: labels[i] })).sort((a, b) => printed.indexOf(a.l) - printed.indexOf(b.l));
  // each has its own place on screen, inside the problem
  const pad = { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 };
  for (const { p } of sorted) {
    if (!okBox(p.box)) return { ok: false, why: "bad_box" };
    if (overlap(p.box, pad) < 0.6 * area(p.box)) return { ok: false, why: "box_outside_problem" };
  }
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i].p.box!;
      const b = sorted[j].p.box!;
      if (overlap(a, b) > 0.8 * Math.min(area(a), area(b))) return { ok: false, why: "boxes_same_place" };
    }
  return { ok: true, sorted };
}

/**
 * Turn a lesson into its plan. Parts are kept only when every one of them is really printed in the problem's
 * text, has its own place inside the problem's box, and has something to say. Anything else is ONE problem.
 */
/** When the parts' own labels stand in for a missing problem text, nothing printed backs them up. So they must at
 *  least look like a real run of parts: a, b, c / i, ii, iii / 1, 2, 3 from the first one with no gaps, laid out
 *  down the page (or across a row) in that order. (pure) */
export function ownPartsRun(parts: RawPart[]): boolean {
  const labels = parts.map((p) => core(p.label));
  const family = familyOf(labels);
  if (!family || parts.length < 2) return false;
  if (labels.some((l, i) => rank(l, family) !== i)) return false;
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1].box, b = parts[i].box;
    if (!a || !b) return false;
    if (!(b.y >= a.y + a.height * 0.5 || (Math.abs(b.y - a.y) < a.height * 0.5 && b.x > a.x))) return false;
  }
  return true;
}
export function planLesson(lesson: LessonLike, box: PBox, rawParts: RawPart[] = []): LessonPlan {
  const steps = Array.isArray(lesson.steps) ? lesson.steps : [];
  const all = steps.map((_, i) => i);
  const problem = String(lesson.target_label ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim().slice(0, 8);
  const single = (why: string): LessonPlan => ({ parts: [{ label: "", box, steps: all, answer: "" }], order: all, problem, total: 1, note: "", why });

  // parts that can't be found are never shown and never announced: it is simply one problem
  const fail = (why: string) => single(why);
  let checked = checkParts(String(lesson.problem_text ?? ""), box, rawParts);
  // The problem's text was not copied at all: the parts' own labels and first words are the text. Dec 7, Jake's Mac, every lesson: "claimed 3, kept 1, no_markers_in_text" for a lesson whose steps were
  // tagged a, b, b, b, c, c. The lesson on screen had three parts (the live plan took them) and the finished
  // plan had one. The same rule as adoptLessonParts, so the two always agree.
  // Only when the text is missing altogether: a problem text that IS there and has no such labels still means
  // the parts were made up (never shown).
  if (!checked.ok && checked.why === "no_markers_in_text" && !String(lesson.problem_text ?? "").trim() && ownPartsRun(rawParts)) {
    checked = checkParts(rawParts.map((p) => `(${String(p.label ?? "").trim()}) ${String(p.starts ?? "").trim()}`).join("\n"), box, rawParts);
  }
  if (!checked.ok) return fail(checked.why);
  const sorted = checked.sorted;

  // every step belongs to a part: its own tag, else the part of the step before it (the first part to begin with)
  const parts: PlanPart[] = sorted.map(({ p, l }) => ({ label: l.toUpperCase(), box: p.box!, steps: [], answer: String(p.answer ?? "").trim() }));
  let cur = -1;
  let tagged = 0;
  let first = -1;
  steps.forEach((s, i) => {
    const l = core(s?.part);
    const at = l ? parts.findIndex((p) => p.label === l.toUpperCase()) : -1;
    if (at >= 0) {
      cur = at;
      tagged++;
      if (first < 0) first = at;
    }
    // lines before the first tag go with the first part that IS tagged ("just do part B": everything is part B)
    parts[Math.max(0, cur)].steps.push(i);
  });
  if (!tagged) return fail("steps_not_tagged");
  if (first > 0 && parts[0].steps.length && !steps.some((s) => core(s?.part).toUpperCase() === parts[0].label)) {
    parts[first].steps = [...parts[0].steps, ...parts[first].steps];
    parts[0].steps = [];
  }
  const taught = parts.filter((p) => p.steps.length);
  // One part taught ("just do part b"): the box sits on that part and still reads "Part B of 3".
  if (taught.length < 2) return { parts: taught, order: taught.flatMap((p) => p.steps), problem, total: parts.length, note: "", why: "one_part_taught" };
  // A lesson on several parts keeps every printed part, with or without lines (W2, Dec 12: a part the AI wrote no
  // lines for was dropped here, so "next" from B went to D and "part C" got "I only see parts A to E"). A part with
  // no lines is worked out when he gets to it (runParts: fillPart, or the run ends naming it), never skipped.
  return { parts, order: parts.flatMap((p) => p.steps), problem, total: parts.length, note: "", why: taught.length < parts.length ? "part_without_lines" : "ok" };
}

export const isMulti = (plan: LessonPlan | null | undefined) => !!plan && plan.parts.length > 1;
/** Which part a step belongs to. */
export const partOfStep = (plan: LessonPlan, step: number) => Math.max(0, plan.parts.findIndex((p) => p.steps.includes(step)));

/** The small label on the box: "Part A of 3". Nothing for a single-part problem. */
export function partLabel(plan: LessonPlan | null | undefined, i: number): string {
  const total = plan ? Math.max(plan.total ?? 0, plan.parts.length) : 0;
  if (!plan || total < 2) return "";
  const p = plan.parts[i];
  return p?.label ? `Part ${p.label} of ${total}` : "";
}
/** The problem has printed parts, each with its own region (even when only one of them is being taught). */
export const hasParts = (plan: LessonPlan | null | undefined) => !!plan && Math.max(plan.total ?? 0, plan.parts.length) > 1 && !!plan.parts[0]?.label;

/** "parts A to C" / "parts A and B" / "" */
export function partsSpan(labels: string[]): string {
  const L = labels.map((l) => l.toUpperCase());
  if (L.length < 2) return "";
  return L.length === 2 ? `parts ${L[0]} and ${L[1]}` : `parts ${L[0]} to ${L[L.length - 1]}`;
}

// ---- the box follows the voice --------------------------------------------------------------------------------

/**
 * Where the box is. It starts on the whole problem and moves ONLY when the voice engine reports that the first
 * chunk of a step has started playing: never on a timer, never when a line is merely queued or being made.
 */
export class BoxDirector {
  /** -1 until Milo has started speaking a part */
  part = -1;
  box: PBox;
  constructor(readonly plan: LessonPlan, readonly whole: PBox) {
    this.box = whole;
  }
  /** The voice engine: chunk `chunk` of step `step` just started playing. True when the box moved. */
  chunkStart(step: number, chunk: number): boolean {
    if (chunk !== 0) return false; // only a step's FIRST chunk moves the box
    const at = this.plan.parts.findIndex((p) => p.steps.includes(step));
    if (at < 0 || at === this.part) return false;
    this.part = at;
    this.box = this.plan.parts[at].box;
    return true;
  }
  label() {
    return this.part < 0 ? "" : partLabel(this.plan, this.part);
  }
}

export type RunEnd =
  | { end: "done" } // every part said
  | { end: "waiting"; next: number } // teach: "Ready for part B?" asked, waiting for "next"
  | { end: "interrupted"; step: number } // they barged in: `step` is where to pick back up
  | { end: "missing"; part: number } // a printed part has no lines and fillPart could not work it out (or there is none): the caller says so or works it out
  | { end: "cancelled" };
export type RunDeps = {
  /** A lesson still being written (LiveLesson.waitFor): resolves true once step k of part p exists, false when
   *  that part has no more steps coming. Without it the plan is complete. */
  more?: (part: number, k: number) => Promise<boolean>;
  /** Speak one line. onChunk(i) fires when chunk i of this line STARTS playing (the voice engine's event). */
  say: (text: string, onChunk: (chunk: number) => void) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** false = this run was replaced or closed: stop quietly */
  alive: () => boolean;
  interrupted: () => boolean;
  /** a step's line goes on the notebook page (the page may lead; the BOX may not) */
  onStep: (step: number) => void;
  /** the box moved to a part (called from a chunk-start event only) */
  onPart: (part: number, box: PBox) => void;
  /** A printed part has no lines and none are coming: work it out (the lines are added to plan.parts[part].steps
   *  and to steps, in place). true = it now has lines. Without it, the run ends naming the part ("missing"). */
  fillPart?: (part: number) => Promise<boolean>;
};
export const readyLine = (label: string) => `Ready for part ${label}?`;
/** How long a part may be worked out in silence before he says he is still on it (and again after as long). */
export const FILL_NUDGE_MS = 7000;
/** What he says while a part is still being worked out: at FILL_NUDGE_MS, then at twice it. */
export const FILL_NUDGES = ["Still working on it.", "Almost there."];
/**
 * Work out a part out loud (W2 round 2: "Let me work out part C." and then nothing for up to 20 s). He says so right
 * away and looks like he is thinking; if the fill has not come back he says "Still working on it." at 7 s and
 * "Almost there." at 14 s, so he is never quiet for more than 8 s before the app's 20 s timeout (W2 round 3).
 * Once `alive()` is false (stopped, closed, replaced) he says nothing more. Returns what the fill returns (a failed
 * fill fails here too).
 */
export async function fillAloud<T>(label: string, fill: () => Promise<T>, h: { say: (text: string) => unknown; mood: (m: string) => void; alive?: () => boolean }, nudgeMs = FILL_NUDGE_MS): Promise<T> {
  let done = false;
  const live = () => {
    try {
      return !done && (h.alive ? h.alive() : true);
    } catch {
      return false;
    }
  };
  const say = (t: string) => {
    if (!live()) return;
    try {
      void Promise.resolve(h.say(t)).catch(() => {});
    } catch {
      /* a line that can't be said never stops the fill */
    }
  };
  say(`Let me work out part ${label}.`);
  if (live()) h.mood("thinking");
  const timers = FILL_NUDGES.map((line, i) => setTimeout(() => say(line), nudgeMs * (i + 1)));
  try {
    return await fill();
  } finally {
    done = true;
    for (const t of timers) clearTimeout(t);
  }
}

/** When the grade of his check question is slow: a short line, then he gives up (W2 round 4). */
export const GRADE_SLOW_MS = 2000;
export const GRADE_GIVE_UP_MS = 8000;
export const GRADE_SLOW_LINE = "Checking your answer.";
export const GRADE_GIVE_UP_LINE = "Sorry, I couldn't check that one. Try it again?";
/** The keep-alive while a grade is still slow (W2 round 5): between the ~2 s line and the ~8 s give-up, so he is never
 *  quiet much longer than GRADE_SLOW_MS. Said only through the hook that asks for it (the notebook's grading.say). */
export const GRADE_STILL_MS = 5000;
export const GRADE_STILL_LINE = "Still checking, one sec.";
/** His line when an answer comes in while the last one is still being graded (W2 round 5): acknowledged, not queued
 *  (one check at a time; the wait counts one grade per answer). */
export const GRADE_BUSY_LINE = "Hang on, I'm still checking your last answer.";
/**
 * Grade the student's answer with the timing a person expects (W2 round 4): the notebook shows "checking" and he
 * looks thoughtful at once; nothing is said in the first second; a short line at ~2 s if the grade is not back; at
 * ~8 s a spoken give-up, "checking" off and no grade (null). A grade that comes back after that, or after the lesson
 * changed (alive() false), is dropped and nothing is said. A check that fails: back to idle, no grade. "checking"
 * always ends off.
 */
export function gradeFlow<R>(
  check: () => Promise<R>,
  h: {
    say: (text: string) => unknown;
    mood: (m: string) => void;
    checking: (on: boolean) => void;
    alive: () => boolean;
    /** (W2 round 5) the keep-alive line at ~5 s goes through this hook, only when it is given */
    still?: (text: string) => unknown;
    /** (W2 round 5) the mic opens again: called once after the give-up line has been said, if the lesson is still up */
    listen?: () => void;
  },
  t: { slowMs?: number; giveUpMs?: number; stillMs?: number } = {}
): Promise<R | null> {
  const live = () => {
    try {
      return h.alive();
    } catch {
      return false;
    }
  };
  const say = (line: string) => {
    try {
      void Promise.resolve(h.say(line)).catch(() => {});
    } catch {
      /* a line that can't be said never stops the grade */
    }
  };
  h.checking(true);
  h.mood("thinking");
  return new Promise<R | null>((resolve) => {
    let done = false;
    const end = (v: R | null) => {
      if (done) return;
      done = true;
      clearTimeout(slow);
      clearTimeout(still);
      clearTimeout(giveUp);
      h.checking(false);
      resolve(v);
    };
    const slow = setTimeout(() => {
      if (!done && live()) say(GRADE_SLOW_LINE);
    }, t.slowMs ?? GRADE_SLOW_MS);
    // (W2 round 5: no 4.5 s of quiet between "Checking your answer." and the give-up. Never once the grade is back.)
    const keep = h.still;
    const still = keep
      ? setTimeout(() => {
          if (done || !live()) return;
          try {
            void Promise.resolve(keep(GRADE_STILL_LINE)).catch(() => {});
          } catch {
            /* a line that can't be said never stops the grade */
          }
        }, t.stillMs ?? GRADE_STILL_MS)
      : undefined;
    const giveUp = setTimeout(() => {
      if (done) return;
      if (live()) {
        // (the mic opens again once the line is said, W2 round 5: as after any line of his that asks something)
        let said: Promise<unknown>;
        try {
          said = Promise.resolve(h.say(GRADE_GIVE_UP_LINE));
        } catch {
          said = Promise.resolve();
        }
        h.mood("idle");
        const listen = h.listen;
        if (listen)
          void said
            .catch(() => {})
            .then(() => {
              if (live()) listen();
            });
        else void said.catch(() => {});
      }
      end(null);
    }, t.giveUpMs ?? GRADE_GIVE_UP_MS);
    let work: Promise<R>;
    try {
      work = Promise.resolve(check());
    } catch (e) {
      work = Promise.reject(e);
    }
    work.then(
      (v) => end(live() ? v : null),
      () => {
        if (!done && live()) h.mood("idle");
        end(null);
      }
    );
  });
}

/**
 * Say the lesson from a part on, in problem order. Teach and hint modes stop after each part and ask
 * "Ready for part B?"; do mode (and a nonstop set) flows on through the parts.
 */
export async function runParts(
  plan: LessonPlan,
  steps: PStep[],
  director: BoxDirector,
  o: { mode: "teach" | "help" | "do"; fromPart: number; fromStep?: number; only?: boolean; flow?: boolean },
  d: RunDeps
): Promise<RunEnd> {
  // A part with no lines is never skipped in silence when the lesson is on several parts (W2, Dec 12: B went
  // straight into D). A lesson for ONE part ("teach me part b") has nothing else to say: the other printed parts
  // were not asked for, as before.
  const asked = () => plan.parts.filter((q) => q.steps.length > 0).length >= 2;
  const tried = new Set<number>();
  /** Work out part p (once). true = it has lines now. */
  const fill = async (p: number): Promise<boolean> => {
    if (!d.fillPart || tried.has(p)) return false;
    tried.add(p);
    const ok = await d.fillPart(p).catch(() => false);
    return ok && (plan.parts[p]?.steps.length ?? 0) > 0;
  };
  for (let p = Math.max(0, o.fromPart); p < plan.parts.length; p++) {
    // (a lesson still being written: the next line of this part may not exist yet; wait for it, or for the part to
    // end. The part is read afresh each time: a live plan can drop parts the lesson never tagged.)
    for (let k = 0; k < (plan.parts[p]?.steps.length ?? 0) || (d.more && (await d.more(p, k))); k++) {
      if (!d.alive()) return { end: "cancelled" };
      const i = plan.parts[p]?.steps[k];
      if (i === undefined) break;
      if (o.fromStep !== undefined && p === o.fromPart && i < o.fromStep) continue;
      d.onStep(i);
      await Promise.all([
        d.say(steps[i].say, (chunk) => {
          if (d.alive() && director.chunkStart(i, chunk)) d.onPart(director.part, director.box);
        }),
        d.sleep(900),
      ]);
      if (!d.alive()) return { end: "cancelled" };
      if (d.interrupted()) return { end: "interrupted", step: nextStep(plan, i) };
    }
    const part = plan.parts[p];
    if (!part) break;
    if (!part.steps.length) {
      // a printed part with no lines (the part he was sent to, or one the lesson left out): worked out, or named
      if (!asked()) continue;
      const got = await fill(p);
      if (!d.alive()) return { end: "cancelled" };
      if (got) {
        p--; // (now it has lines: say them)
        continue;
      }
      return { end: "missing", part: p };
    }
    if (o.only) return { end: "done" };
    const next = plan.parts[p + 1];
    if (next && o.mode !== "do" && !o.flow) {
      // a lesson still being written: ask about part B only once part B really has a line (never about nothing)
      if (!next.steps.length && !(d.more && (await d.more(p + 1, 0)))) {
        if (!d.alive()) return { end: "cancelled" };
        if (!asked()) continue;
        // (W2 round 3: "Ready for part C?" first; C is worked out once they say next, by the run from C. With no
        // way to work it out, the run ends naming it: never B straight into D.)
        if (!d.fillPart) return { end: "missing", part: p + 1 };
      }
      if (!d.alive()) return { end: "cancelled" };
      await d.sleep(PART_PAUSE_MS);
      if (!d.alive()) return { end: "cancelled" };
      await d.say(readyLine(next.label), () => {}); // the box stays on this part until the next one is spoken
      if (!d.alive()) return { end: "cancelled" };
      return { end: "waiting", next: p + 1 };
    }
  }
  return { end: "done" };
}
/** The step said after this one (plan order), or -1 at the end. */
function nextStep(plan: LessonPlan, step: number) {
  const at = plan.order.indexOf(step);
  return at >= 0 && at + 1 < plan.order.length ? plan.order[at + 1] : -1;
}

// ---- steering: "next", "go back", "repeat that", "just do part B", arrow keys ---------------------------------

export type Nav = { kind: "next" } | { kind: "back" } | { kind: "repeat" } | { kind: "part"; label: string; only: boolean };
const clean = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:ok|okay|alright|all right|yeah|yes|yep|sure|cool|um|uh|and|so|now|then|please|can you|could you|let's|lets) /, "")
    .replace(/ (?:please|now|milo|for me)$/, "")
    .trim();
const PART_WORD: Record<string, string> = { one: "a", two: "b", three: "c", four: "d", five: "e", six: "f", first: "a", second: "b", third: "c", fourth: "d", fifth: "e", "1": "a", "2": "b", "3": "c", "4": "d", "5": "e", "6": "f", be: "b", bee: "b", see: "c", sea: "c", dee: "d", ay: "a", eh: "a" };

/** What the student said, as a lesson control. waiting = Milo just asked "Ready for part B?" (a bare "yes" counts). (pure) */
export function parseLessonNav(raw: string, ctx: { waiting?: boolean } = {}): Nav | null {
  const t = clean(raw);
  if (!t || t.split(" ").length > 8) return null;
  // "Do part B for me" / "solve part c for me" asks him to DO it, not to go there and keep teaching (Dec 7,
  // Jake's Mac: said twice, and both times he went on teaching part B). Not a move: the usual road decides.
  if (/\b(?:do|solve|finish|answer|complete)\b.*\bfor me\b|\bgive me the answer\b/.test(raw.toLowerCase())) return null;
  if (/^(?:next|next (?:part|one|step)|go (?:on )?to the next (?:part|one)|on to the next (?:part|one)|go next|move on|go forward|forward|skip this part)$/.test(t)) return { kind: "next" };
  // "skip this one" (Dec 9, Jake's clips) mid-part. Right after "Ready for part B?" it more likely means skip B, so
  // there it is not a move: the lesson decides. (Bare "skip it" is not a move at all: a roommate says it about a song.)
  if (!ctx.waiting && /^(?:skip this one|skip that one|skip ahead|skip this step)$/.test(t)) return { kind: "next" };
  // (after "Ready for part B?": the usual ways people say go on)
  if (ctx.waiting && /^(?:what'?s next|sounds good|let'?s move on)$/.test(t)) return { kind: "next" };
  // "keep going" / "continue" mean next only when he is waiting on "Ready for part B?" (mid-part they resume the line he was on)
  if (ctx.waiting && /^(?:go on|go ahead|continue|keep going|carry on)$/.test(t)) return { kind: "next" };
  if (ctx.waiting && /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright) )*(?:yes|yeah|yep|yup|sure|ready|i'?m ready|ok|okay|go|do it|let'?s go|go for it|i am ready|let'?s do it)$/.test(raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim())) return { kind: "next" };
  if (/^(?:go back|back|back up|go back one|go back a step|go back one step|back a step|previous step|the step before|go back a part|previous|previous (?:part|one)|the (?:part|one) before|last part again|go to the previous (?:part|one))$/.test(t)) return { kind: "back" };
  if (/^(?:repeat|repeat that|repeat (?:it|this|this part|that part)|say (?:that|it) again|again|one more time|come again|what was that|what did you say|can you repeat that|do that (?:part )?again|that part again)$/.test(t)) return { kind: "repeat" };
  const m = t.match(/^(just |only )?(?:(?:do|teach|explain|show|solve|go to|move to|move on to|back to|skip to|jump to|take me to|go back to|start (?:with|at|on)|let'?s do|i want|what about|how about) )?(just |only )?(?:me )?(?:the )?part (ii|iii|iv|vi|vii|viii|[a-z]|\d|one|two|three|four|five|six|be|bee|see|sea|dee|ay|eh)(?: only| alone)?$/) ?? t.match(/^(just |only )?()(?:do|teach|explain|show|solve|go to|skip to|jump to) (?:the )?(first|second|third|fourth|fifth) (?:part|one)$/);
  // "go back to A" / "skip to B" with no "part" (Dec 7, Jake's video: "go back to A" was not a lesson move, so it
  // sat on a "Keep going…" card and then the chat answered "I can't move the page from this reply"). A bare letter
  // counts only right after a go-to verb, never alone ("a" and "see" are ordinary words).
  const bare = m ? null : t.match(/^(?:go back to|back to|go to|skip to|jump to|take me to|move to) (?:letter )?([a-h]|be|bee|see|sea|dee|ay|eh)$/);
  if (bare) return { kind: "part", label: (PART_WORD[bare[1]] ?? bare[1]).toUpperCase(), only: false };
  if (m) {
    const w = m[3];
    const label = (PART_WORD[w] ?? w).toUpperCase();
    return { kind: "part", label, only: !!(m[1] || m[2]) || / (?:only|alone)$/.test(t) };
  }
  return null;
}

/** A specific part named in the first ask ("teach me part b of 37", "just do part c"). */
export function wantedPart(request: string): { label: string; only: boolean } | null {
  const t = clean(request);
  const m = t.match(/\bpart (ii|iii|iv|vi|vii|viii|[a-z]|\d|one|two|three|four|five|six)\b(?! (?:of the|one|two)\b)/);
  if (!m || /\bparts\b/.test(t)) return null;
  return { label: (PART_WORD[m[1]] ?? m[1]).toUpperCase(), only: /\b(?:just|only)\b/.test(t) };
}

export type NavMove =
  | { go: number; only: boolean } // start speaking this part from its first line
  | { edge: "first" | "last"; say: string }
  | { missing: string; say: string };
/** Where a control lands, with bounds: no going back from the first part, no going past the last. (pure) */
export function navMove(plan: LessonPlan, cur: number, nav: Nav): NavMove {
  const n = plan.parts.length;
  const at = Math.min(Math.max(cur, 0), n - 1);
  if (nav.kind === "repeat") return { go: at, only: false };
  if (nav.kind === "next") {
    if (cur < 0) return { go: 0, only: false };
    return at + 1 < n ? { go: at + 1, only: false } : { edge: "last", say: n > 1 ? "That was the last part." : "That's all of it." };
  }
  if (nav.kind === "back") return at > 0 ? { go: at - 1, only: false } : { edge: "first", say: n > 1 ? "This is the first part." : "This is the start." };
  const i = partIndex(plan, nav.label);
  if (i < 0) return { missing: nav.label, say: n > 1 ? `I only see ${partsSpan(plan.parts.map((p) => p.label))} here.` : "I don't see separate parts on this one." };
  return { go: i, only: nav.only };
}
/** Which part a spoken label means. "Part B" / "part two" is the second part on a problem labeled i, ii, iii or 1, 2, 3. */
export function partIndex(plan: LessonPlan, label: string): number {
  const exact = plan.parts.findIndex((p) => p.label === label);
  if (exact >= 0 || !/^[A-Z]$/.test(label) || plan.parts.every((p) => /^[A-Z]$/.test(p.label))) return exact;
  // the plan isn't lettered: a spoken letter/number is a position (B = the second printed part)
  const pos = label.charCodeAt(0) - 65;
  const f = familyOf(plan.parts.map((p) => p.label.toLowerCase()));
  return f ? plan.parts.findIndex((p) => rank(p.label.toLowerCase(), f) === pos) : -1;
}
/** Right Arrow = next, Left Arrow = back, while a lesson is up. */
export function keyNav(key: string): Nav | null {
  return key === "ArrowRight" ? { kind: "next" } : key === "ArrowLeft" ? { kind: "back" } : null;
}

// ---- homework guidance ---------------------------------------------------------------------------------------

/** Did they say HOW they want help (teach / hint / do)? "Help me with this" and "look at 37" did not. (pure) */
export function modeIsClear(text: string): boolean {
  const t = text.toLowerCase();
  return /\b(teach|explain|walk me|show me how|how do (?:i|you)|step by step|break (?:it|this) down|hint|nudge|i'?m stuck|do (?:it|this|that|them|these|number|problem|question|part|all|the)\b|for me|solve|answer (?:it|this|that|these|them|number|question)|finish|complete|work it out|just (?:give|tell)|the answers?)\b/.test(t);
}

export type HomeworkSeen = { homework?: boolean; problem?: string; parts?: { label?: string; starts?: string }[] };
/** The part letters a quick look reported, kept only if they run a, b, c… and each has words printed after it. */
export function seenParts(parts: HomeworkSeen["parts"]): string[] {
  const list = (Array.isArray(parts) ? parts : []).filter(Boolean);
  if (list.length < 2) return [];
  const labels = list.map((p) => core(p.label));
  const f = familyOf(labels);
  const ok = !!f && list.every((p, i) => rank(labels[i], f) === i && String(p.starts ?? "").trim().split(/\s+/).filter(Boolean).length >= 1);
  return ok ? labels.map((l) => l.toUpperCase()) : [];
}
/** Homework is on screen and they didn't say how to help: one line, then they choose. (pure) */
export function openingLine(seen: HomeworkSeen): string {
  const num = String(seen.problem ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim();
  const span = partsSpan(seenParts(seen.parts));
  const what = num ? `This is problem ${num}${span ? `, ${span}` : ""}.` : span ? `This one has ${span}.` : "I see the problem.";
  return `${what} Want me to teach it, or do it and show my work?`;
}
/** Their answer to the opening line. */
export function openingAnswer(raw: string): "teach" | "do" | null {
  const t = raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 10) return null;
  if (/^(?:the )?(?:first|top|left) (?:one|option|choice)$|^(?:option )?one$/.test(t)) return "teach"; // the buttons, in order
  if (/^(?:the )?(?:second|last|other|bottom|right) (?:one|option|choice)$|^(?:option )?two$/.test(t)) return "do";
  if (/\b(teach|explain|walk me|show me how|learn)\b/.test(t)) return "teach";
  if (/\b(do (?:it|this|that|them)|do the (?:problem|work)|for me|show (?:me )?(?:your|the) work|solve (?:it|this)|just the answers?)\b/.test(t)) return "do";
  return null;
}
/**
 * "Help me with this": what Milo says. Homework on screen = the opening line with two choices; something else on
 * screen = the usual offers; nothing found = he asks which problem. Never silence. (pure)
 */
export function helpOpening(seen: (HomeworkSeen & { seen?: string; options?: { label: string; say: string }[] }) | null): { kind: "homework" | "offers" | "ask"; say: string } {
  if (seen?.homework) return { kind: "homework", say: openingLine(seen) };
  const options = seen?.options ?? [];
  if (seen && options.length) return { kind: "offers", say: `${String(seen.seen ?? "").trim() ? `${String(seen.seen).trim()} ` : ""}Want me to ${options[0].label.toLowerCase()}?` };
  return { kind: "ask", say: WHICH_PROBLEM };
}

// ---- "explain it differently" --------------------------------------------------------------------------------

/** "Explain it differently", "I don't get it", "simpler", "that didn't make sense"… (pure) */
export function isReexplain(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:hey|ok|okay) )?milo /, "");
  if (!t || t.split(" ").length > 16) return false;
  return (
    /\b(?:explain|say|put|teach|show|try) (?:it|that|this|me)?\s*(?:to me )?(?:again )?(?:differently|another way|a different way|in a different way|in another way|some other way|in simpler (?:terms|words)|more simply|simpler|like i'?m (?:five|5|a kid|ten|10))\b/.test(t) ||
    /\b(?:a |another |different )(?:different |other )?(?:way|approach|explanation)\b.*\b(?:explain|please|try|show)\b|\b(?:try|use|give me) (?:a |an)?(?:different|another|other) (?:way|approach|explanation|example|analogy)\b/.test(t) ||
    /\bi (?:still |really |just )*(?:don'?t|do not|didn'?t|did not) (?:really |quite )?(?:get|understand|follow|see) (?:it|that|this|any of (?:it|that))\b|\bi (?:still |really |just )*(?:don'?t|do not|didn'?t) (?:really |quite )?(?:get|understand|follow)$/.test(t) ||
    // (W2, Dec 12: "explain that again", "go over that again", "still don't get it" needed the router, which could
    // pick repeat: the same words again)
    /^(?:(?:can|could|would) you |please )?(?:explain|go over|go through|walk me through) (?:that|it|this|this part|that part|this step|that step) (?:again|one more time)(?: please)?$/.test(t) ||
    /^(?:i )?still (?:don'?t|do not|didn'?t|did not) (?:really |quite )?(?:get|understand|follow)(?: it| that| this)?$/.test(t) ||
    /^(?:simpler|more simply|simpler please|make it simpler|can you (?:make|say) (?:it|that) simpler|dumb it down|break it down more|smaller steps|in english|eli5|i'?m (?:lost|confused)|i am (?:lost|confused)|that (?:didn'?t|doesn'?t|did not|does not) make (?:any )?sense|that makes no sense|huh i'?m lost|still (?:lost|confused)|what do you mean)$/.test(t)
  );
}

export const APPROACHES = [
  "a different analogy from everyday life",
  "smaller steps: one tiny move at a time, each with its reason",
  "a fully worked example with NEW numbers (not the problem's own), then tie it back to the problem",
  "a visual: describe a simple picture, number line or table and walk through it",
] as const;
export type Again = { previous: string; part?: string; tries: number; worked?: boolean };
/** The new approach to ask for on this retry (1 = first retry). A worked example when they said yes to one. */
export const approachFor = (a: Pick<Again, "tries" | "worked">) => (a.worked ? APPROACHES[2] : [APPROACHES[1], APPROACHES[0], APPROACHES[3], APPROACHES[2]][(Math.max(1, a.tries) - 1) % 4]);

/** What is added to the lesson prompt for a retry: the same problem and part, the old explanation, a new approach. (pure) */
export function reexplainPrompt(a: Again): string {
  const prev = String(a.previous ?? "").replace(/\s+/g, " ").trim().slice(0, 1800);
  return [
    `The student did NOT understand your last explanation and asked you to explain it differently. Stay on the SAME problem${a.part ? `, and ONLY part ${a.part} of it (write steps for part ${a.part} alone, each tagged with that part)` : ""}.`,
    `YOUR PREVIOUS EXPLANATION (do not reuse this approach, its wording, its analogy or its order of steps):\n"""${prev}"""`,
    `Explain it again with a DIFFERENT approach: ${approachFor(a)}. Other ways you may mix in: ${APPROACHES.filter((x) => x !== approachFor(a)).join("; ")}.`,
    `Start the intro by saying in a few words that you'll come at it another way. Never repeat a sentence from the previous explanation.`,
  ].join("\n");
}
/** What Milo already said for the part they're on (or the whole lesson when it has no parts). */
export function previousExplanation(steps: PStep[], plan: LessonPlan | null, part: number): string {
  const idx = plan && plan.parts[part] ? plan.parts[part].steps : steps.map((_, i) => i);
  return idx.map((i) => `${steps[i]?.say ?? ""} ${steps[i]?.write ? `[wrote: ${steps[i].write}]` : ""}`.trim()).join(" ");
}

/** Counts retries per problem and part. The third ask on the same step gets the worked-example offer instead. */
export class RetryCount {
  private n = new Map<string, number>();
  /** Call on each "explain it differently". offer=true: don't re-explain, ask WORKED_EXAMPLE_OFFER. */
  ask(key: string): { tries: number; offer: boolean } {
    const tries = (this.n.get(key) ?? 0) + 1;
    this.n.set(key, tries);
    return { tries, offer: tries === 3 };
  }
  reset(key?: string) {
    if (key === undefined) this.n.clear();
    else this.n.delete(key);
  }
}

/** Put a retry's new lines in place of the current part's lines; every other part stays as it was. (pure) */
export function spliceRetry<S extends PStep>(steps: S[], plan: LessonPlan, part: number, fresh: S[]): S[] {
  const p = plan.parts[part];
  if (!p || plan.parts.length < 2 || !fresh.length) return fresh.length ? (p?.label ? fresh.map((s) => ({ ...s, part: p.label.toLowerCase() })) : fresh) : steps;
  const tag = p.label.toLowerCase();
  const out: S[] = [];
  plan.parts.forEach((q, qi) => {
    if (qi === part) out.push(...fresh.map((s) => ({ ...s, part: tag })));
    else out.push(...q.steps.map((i) => ({ ...steps[i], part: q.label.toLowerCase() })));
  });
  return out;
}
/** The same parts and boxes, re-pointed at a spliced list of steps (see spliceRetry). */
export function replanAfterRetry(plan: LessonPlan, part: number, freshCount: number): LessonPlan {
  if (plan.parts.length < 2) {
    const all = Array.from({ length: freshCount }, (_, i) => i);
    return { ...plan, parts: [{ ...plan.parts[0], steps: all }], order: all, note: "" }; // (a single taught part keeps its label, box and total)
  }
  let at = 0;
  const parts = plan.parts.map((q, qi) => {
    const n = qi === part ? freshCount : q.steps.length;
    const steps = Array.from({ length: n }, (_, i) => at + i);
    at += n;
    return { ...q, steps };
  });
  return { ...plan, parts, order: parts.flatMap((p) => p.steps), note: "" };
}

// ---- one lesson being spoken: the wiring the app runs (App.tsx owns the React state, this owns the moves) ------

export type SessionHooks = Omit<RunDeps, "alive"> & {
  /** false = the lesson was closed or replaced */
  alive: () => boolean;
  /** stop whatever line is playing */
  hush: () => void;
  /** a nonstop set of problems flows on with no "Ready for part B?" */
  flow?: () => boolean;
};
/** A lesson's parts being spoken: where he is, whether he is waiting on "Ready for part B?", and each move. */
export class PartSession {
  readonly director: BoxDirector;
  /** the part he asked "Ready for…?" about, while he waits for "next" */
  waiting: number | null = null;
  /** the page moved since he looked (scrolled, another window): the regions are stale, so no box is shown */
  stale = false;
  private run = 0;
  /** a part being worked out right now: a newer go() (another "next") waits on the same fill, never starts a second */
  private filling = new Map<number, Promise<boolean>>();
  constructor(readonly plan: LessonPlan, readonly steps: PStep[], whole: PBox, readonly mode: "teach" | "help" | "do", private h: SessionHooks) {
    this.director = new BoxDirector(plan, whole);
  }
  get multi() {
    return this.plan.parts.length > 1;
  }
  get part() {
    return this.director.part;
  }
  /** The box to draw right now: nothing when the page moved since the capture (never a box in the wrong place). */
  get box(): PBox | null {
    return this.stale ? null : this.director.box;
  }
  get label() {
    return this.stale ? "" : this.director.label();
  }
  /** Speak from a part on. A newer go() (or cancel) ends this one quietly. */
  async go(part: number, only = false, fromStep?: number): Promise<RunEnd> {
    const tok = ++this.run;
    this.waiting = null;
    this.h.hush();
    const fillPart = this.h.fillPart ? (p: number) => this.fill(p) : undefined;
    const end = await runParts(this.plan, this.steps, this.director, { mode: this.mode, fromPart: part, fromStep, only, flow: this.h.flow?.() }, { ...this.h, fillPart, alive: () => this.h.alive() && tok === this.run });
    if (tok !== this.run || !this.h.alive()) return { end: "cancelled" };
    if (end.end === "waiting") this.waiting = end.next;
    return end;
  }
  /** Work out part p: THE one fill per part, shared by the run (runParts) and the app's nav ("next" while it is being
   *  worked out). A fill already running is shared; a part that already has lines needs none. (W2 round 3) */
  fill(p: number): Promise<boolean> {
    if ((this.plan.parts[p]?.steps.length ?? 0) > 0) return Promise.resolve(true);
    if (!this.h.fillPart) return Promise.resolve(false);
    return this.fillOnce(p);
  }
  /** One fill per part at a time: the one already running is shared. */
  private fillOnce(p: number): Promise<boolean> {
    let f = this.filling.get(p);
    if (!f) {
      const fill = this.h.fillPart!;
      f = (async () => fill(p))().finally(() => this.filling.delete(p));
      this.filling.set(p, f);
    }
    return f;
  }
  /** Where a control lands from where he is now (bounds included). */
  move(nav: Nav): NavMove {
    return navMove(this.plan, this.director.part, nav);
  }
  cancel() {
    this.run++;
    this.waiting = null;
  }
}

export type LessonGate = { lesson: boolean; multi: boolean; waiting: boolean; /** his check question waits on the student's answer (W2 round 5) */ answering?: boolean };
/**
 * What a spoken line means to the lesson that is up: a part control, "explain it differently", or nothing.
 * With no lesson up it is ALWAYS nothing: "next" and "what do you mean" go wherever they normally go, and
 * no new look is started. (pure)
 */
export function lessonRoute(text: string, g: LessonGate): { kind: "reexplain" } | { kind: "nav"; nav: Nav } | null {
  if (!g.lesson) return null;
  if (isReexplain(text)) return { kind: "reexplain" };
  const nav = g.multi ? parseLessonNav(text, { waiting: g.waiting }) : null;
  return nav ? { kind: "nav", nav } : null;
}

/** While a lesson's parts are up, the Mac listens for its controls with no "Milo" needed (see wakeGate's
 *  localCommand). Off when there is no lesson, or only one part to steer. (pure) */
/** With a lesson up. `single` = it has no parts to move between: "stop", "keep going", "repeat" and a question
 *  said over him still work; "next" / "go back" / "part B" are not commands there. (Dec 8, Jake's Mac: a lesson
 *  that came back with one part switched every lesson command off, and he could not be stopped or asked.) */
/** `answering` (W2 round 5): his check question waits on the answer, so "wait" / "hold on" is thinking, not a stop. */
export function commandCtx(g: LessonGate): { lesson: boolean; waiting: boolean; single?: boolean; answering?: boolean } | null {
  return g.lesson ? { lesson: true, waiting: !!g.waiting, ...(g.multi ? {} : { single: true }), ...(g.answering ? { answering: true } : {}) } : null;
}
/** A whole short line that is nothing but a lesson control ("Next.", "go back", "part B"), as a lesson move.
 *  For a line the live words gave back with no "Milo" in it while a lesson with parts is up. Anything longer, or
 *  with any other word in it, is not a control. The L2 side-talk rule holds here as on the Mac's own road
 *  (sideTalk.ts, one rule): everyday words ("back up", "again", "what was that", "yeah") move nothing unless he
 *  is waiting on his own question; while he waits, "huh" / "what" ask him to say it again. (pure) */
export function controlLine(text: string, waiting: boolean): Nav | null {
  if (sideTalk(text, { lesson: true, waiting })) return null;
  const t = String(text ?? "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 4) return null;
  if (waiting && /^(?:huh|what)$/.test(t)) return { kind: "repeat" };
  return parseLessonNav(t, { waiting });
}
/** A control heard on the Mac ("next", "back", "repeat", "part:B", "only:B") as a lesson move. (pure) */
export function commandNav(cmd: string): Nav | null {
  if (cmd === "next" || cmd === "back" || cmd === "repeat") return { kind: cmd };
  const m = /^(part|only):([A-Z0-9]{1,4})$/.exec(cmd);
  return m ? { kind: "part", label: m[2], only: m[1] === "only" } : null;
}

/** His answer to a "do it" he can't be sure was the student's (no "Milo", no push-to-talk). */
export const OPENING_SURE_DO = "To do it, tap Do it, or press the mic and say do it.";
/** How long the opening question stays open for a short answer. */
export const OPENING_WAIT_MS = 60e3;
/** While the opening question is pending, a short "do it" / "teach me" answers IT, ahead of what those words
 *  normally mean (a bare "do it" otherwise re-sends the last command). With no question pending: false. (pure) */
export const answersOpening = (text: string, ask: { at: number; said: string; line: string } | null, now: number) => afterOpening(text, ask, now)?.kind === "mode";
/** He asked "teach it, or do it?". What their next line means. Do mode starts ONLY from an explicit do phrase:
 *  saying the same ask again (they repeat themselves when he is slow) just gets the question again. (pure) */
export function afterOpening(text: string, ask: { at: number; said: string; line: string } | null, now: number): { kind: "mode"; mode: "teach" | "do" } | { kind: "repeat"; say: string } | null {
  if (!ask || now - ask.at > OPENING_WAIT_MS) return null;
  const mode = openingAnswer(text);
  if (mode) return { kind: "mode", mode };
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  return norm(text) === norm(ask.said) ? { kind: "repeat", say: ask.line } : null;
}

type KeyTarget = { addEventListener: (t: "keydown", fn: (e: KeyLike) => void) => void; removeEventListener: (t: "keydown", fn: (e: KeyLike) => void) => void };
type KeyLike = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; target?: unknown; preventDefault?: () => void };
/** Is the student typing somewhere (an input, a text box, anything contentEditable)? Arrow keys are theirs then. */
export function isTyping(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown; getAttribute?: (n: string) => string | null } | null;
  if (!el || typeof el !== "object") return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/i.test(String(el.tagName ?? ""))) return true;
  if (el.isContentEditable === true) return true;
  const ce = el.getAttribute?.("contenteditable");
  if (ce !== null && ce !== undefined && ce !== "false") return true;
  return !!el.closest?.('[contenteditable]:not([contenteditable="false"])');
}
/** Right / Left Arrow steer the lesson while it is up. Returns the function that takes the listener off again
 *  (call it when the lesson closes: after that the arrows do nothing). */
export function bindArrowKeys(target: KeyTarget, session: () => { multi: boolean } | null, onNav: (nav: Nav) => void): () => void {
  const onKey = (e: KeyLike) => {
    const nav = keyNav(e.key);
    if (!nav || e.metaKey || e.ctrlKey || e.altKey || !session()?.multi || isTyping(e.target)) return;
    e.preventDefault?.();
    onNav(nav);
  };
  target.addEventListener("keydown", onKey);
  return () => target.removeEventListener("keydown", onKey);
}

/** Speak one lesson line. When nothing will be heard (voice off, or quiet in class) the line counts as started the
 *  moment it shows; otherwise only the voice engine's chunk-start event says so. (pure) */
export function sayLine(say: (text: string, opts?: { onChunk?: (chunk: number) => void }) => Promise<void>, heard: boolean, text: string, onChunk: (chunk: number) => void): Promise<void> {
  if (heard) return say(text, { onChunk });
  onChunk(0);
  return say(text);
}

/** Did the problem's patch of screen change since he looked (the page scrolled, another window came up)? Two tiny
 *  RGBA fingerprints of the same rectangle. Typing an answer or a blinking caret is not a move. (pure) */
export function regionMoved(before: Uint8Array | null, after: Uint8Array | null): boolean {
  if (!before || !after) return false; // can't tell: leave the box alone
  if (before.length !== after.length) return true;
  let diff = 0;
  for (let i = 0; i < after.length; i += 4) diff += Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]);
  return diff / (after.length / 4) > 6; // average change per pixel, all three channels
}

/**
 * The pending "teach it, or do it?" question. Every line the student says passes through route(): an answer
 * picks the mode, a repeat of their ask gets the question again, and ANYTHING else ends the question, so a
 * later "do it" means what it normally means. Closing the lesson or the screen changing ends it too (clear()).
 */
export class OpeningAsk {
  private ask: { at: number; said: string; line: string } | null = null;
  private gen = 0;
  /** Take a ticket before looking at the screen; set() needs it (a request made meanwhile voids it). */
  ticket() {
    return this.gen;
  }
  set(said: string, line: string, now: number, ticket = this.gen): boolean {
    if (ticket !== this.gen) return false; // they asked for something else while he was looking
    this.ask = { at: now, said, line };
    return true;
  }
  clear() {
    this.gen++;
    this.ask = null;
  }
  pending(now: number) {
    return !!this.ask && now - this.ask.at <= OPENING_WAIT_MS;
  }
  /** When it was asked (0 = nothing asked). */
  askedAt() {
    return this.ask?.at ?? 0;
  }
  /** Would this line answer the question? (a look, nothing changes) */
  answers(text: string, now: number) {
    return answersOpening(text, this.ask, now);
  }
  /** trusted = the line is surely the student's (push-to-talk, "Milo" confirmed on this Mac, typed, a click). A "do
   *  it" that could be anyone near the mic (a go-ahead or follow-up line) never starts do mode: the question stays
   *  and he asks for a sure answer instead. "Teach it" changes nothing on screen, so any line may pick it. */
  route(text: string, now: number, trusted = true): { kind: "mode"; mode: "teach" | "do"; said: string } | { kind: "repeat"; say: string } | null {
    const a = afterOpening(text, this.ask, now);
    const said = this.ask?.said ?? "";
    if (a?.kind === "mode" && a.mode === "do" && !trusted) {
      this.ask = { ...this.ask!, at: now };
      return { kind: "repeat", say: OPENING_SURE_DO };
    }
    if (a?.kind === "repeat") {
      this.ask = { ...this.ask!, at: now };
      return a;
    }
    this.clear(); // answered, or an unrelated request: either way the question is over
    return a ? { ...a, said } : null;
  }
}

// ---- a lesson still being written (Dec 4: the whole lesson used to be written before he said a word) ----------

/** The plan for a problem whose place is known but whose lines are still coming: the parts (A, B, C) with their
 *  own boxes, kept only when really printed in the problem (checkParts); else one problem. No steps yet. (pure) */
export function livePlan(problemText: string, box: PBox, rawParts: RawPart[] = [], label = ""): LessonPlan {
  const problem = String(label ?? "").replace(/^(?:#|no\.?|number|problem|question|q)\s*/i, "").trim().slice(0, 8);
  const c = checkParts(problemText, box, rawParts);
  if (!c.ok) return { parts: [{ label: "", box, steps: [], answer: "" }], order: [], problem, total: 1, note: "", why: c.why };
  const parts = c.sorted.map(({ p, l }) => ({ label: l.toUpperCase(), box: p.box!, steps: [] as number[], answer: String(p.answer ?? "").trim() }));
  return { parts, order: [], problem, total: parts.length, note: "", why: "ok" };
}

/**
 * The lesson's own parts arrive (before its first line) and the locate call gave none that could be used: give each
 * part its box from the lesson. Dec 7, Jake's run: the locate call returned no parts for a 5-part problem, so the
 * whole lesson was one box and no letter was ever picked. Same checks as always (labels of one family, each box
 * inside the problem, no two in the same place); the printed text is the locate call's, or, when that has no
 * markers, the parts' own labels and first words. Only before any line was added. Changes the plan in place. (pure)
 */
export function adoptLessonParts(plan: LessonPlan, whole: PBox, problemText: string, parts: RawPart[], linesSoFar = 0): boolean {
  if (linesSoFar > 0 || plan.parts.length > 1 || !Array.isArray(parts) || parts.length < 2) return false;
  const own = parts.map((p) => `(${String(p.label ?? "").trim()}) ${String(p.starts ?? "").trim()}`).join("\n");
  let c = checkParts(problemText, whole, parts);
  if (!c.ok && (c.why === "no_markers_in_text" || c.why === "label_not_in_text") && ownPartsRun(parts)) c = checkParts(own, whole, parts);
  if (!c.ok) return false;
  plan.parts = c.sorted.map(({ p, l }) => ({ label: l.toUpperCase(), box: p.box!, steps: [] as number[], answer: String(p.answer ?? "").trim() }));
  plan.total = plan.parts.length;
  plan.why = "ok";
  plan.order = [];
  return true;
}

const COUNT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** The one short line he says the moment the box lands: "Problem 37." It promises no parts: the locate call's
 *  parts are only confirmed when the lesson's own lines name them (then "three parts" may be said). (pure) */
export function locateLine(plan: Pick<LessonPlan, "problem" | "total" | "parts">, confirmed = false): string {
  const n = Math.max(plan.total ?? 0, plan.parts.length);
  const parts = confirmed && n > 1 && plan.parts[0]?.label ? `${COUNT[n] ?? n} parts` : "";
  if (plan.problem) return `Problem ${plan.problem}${parts ? `, ${parts}` : ""}.`;
  return parts ? `This one has ${parts}.` : "Found it.";
}

/**
 * A lesson whose lines arrive one at a time (streamed). Each line joins its part (its own tag, else the latest part
 * that has started). A part is complete when the lesson ends, or when it has lines and a later part has started:
 * a part with no lines yet keeps waiting (a part B line arriving first never makes part A skipped for good).
 * If the lesson's first line names no part the locate call found, the parts are dropped: one problem, one box.
 * The arrays are shared: plan.parts[i].steps and steps grow in place.
 */
export class LiveLesson {
  readonly steps: PStep[] = [];
  done = false;
  private cur = -1;
  private waiters: (() => void)[] = [];
  constructor(readonly plan: LessonPlan, private whole?: PBox) {}
  /** A complete line arrived. Returns its index. */
  add(step: PStep): number {
    const i = this.steps.length;
    this.steps.push(step);
    const l = core(step?.part);
    let at = l ? this.plan.parts.findIndex((p) => p.label === l.toUpperCase()) : -1;
    if (i === 0 && this.plan.parts.length > 1 && at < 0) {
      // the lesson doesn't tag the parts the locate call found: never "Ready for part B?" about nothing
      const box = this.whole ?? this.plan.parts[0].box;
      this.plan.parts = [{ label: "", box, steps: [], answer: "" }];
      this.plan.total = 1;
      this.plan.why = "lesson_untagged";
    }
    if (this.plan.parts.length === 1) at = 0;
    if (at < 0) at = Math.max(0, this.cur); // untagged: the part being written
    this.cur = Math.max(this.cur, at); // (never backward: a late part A line joins part A, the next untagged one stays put)
    this.plan.parts[at].steps.push(i);
    this.plan.order = this.plan.parts.flatMap((p) => p.steps);
    this.wake();
    return i;
  }
  /** The lesson's own lines name the parts (so "three parts" is true). */
  get confirmed() {
    return this.plan.parts.length > 1 && this.plan.parts.filter((p) => p.steps.length).length > 0;
  }
  private linesEnded = false;
  /** The lesson has written all its lines (only a check's note may still come). */
  endLines() {
    this.linesEnded = true;
    this.wake();
  }
  /** No more lines are coming (the lesson is finished, or it failed). */
  finish() {
    this.done = true;
    this.wake();
  }
  /** Is part p complete? The lesson ended, or the lesson has clearly moved on: since part p's last line, two
   *  lines for later parts have arrived (one stray part B line doesn't close part A: a later A line is still said
   *  before B). A part with no lines yet stays open until the lesson ends (never skipped for good). */
  partDone(p: number) {
    if (this.done) return true;
    const part = this.plan.parts[p];
    if (!part || !part.steps.length) return false;
    // all lines are written: every part but the last one with lines is complete (the last waits for the checks)
    if (this.linesEnded && this.plan.parts.slice(p + 1).some((q) => q.steps.length)) return true;
    const last = part.steps[part.steps.length - 1];
    const later = this.plan.parts.slice(p + 1).reduce((n, q) => n + q.steps.filter((i) => i > last).length, 0);
    return later >= 2;
  }
  /** Resolves true once line k of part p exists, false when that part has no more lines coming. */
  async waitFor(p: number, k: number): Promise<boolean> {
    for (;;) {
      const part = this.plan.parts[p];
      if (!part) return false;
      if (k < part.steps.length) return true;
      if (this.partDone(p)) return false;
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }
  private wake() {
    const w = this.waiters;
    this.waiters = [];
    w.forEach((f) => f());
  }
}
