// One lesson per problem, kept for as long as the student is on it (the "task keeper" of
// claude/milo-reliability-plan.md).
//
// Dec 7, Jake's Mac (session 04-55-24): the first lesson on problem 38 had lines for parts A, B and C. He then
// said "teach me part A" and "move to part C". Each started a NEW lesson with one part, and the other parts'
// lines were gone, so "next" and "go back" answered "I haven't worked out part B yet. Tap Next and I will."
// Two rules end that, whatever words were used:
//   1. samePart: a request for a part of the problem that is already up is a move INSIDE that lesson.
//   2. LessonKeeper: lines Milo has already worked out for a part of this problem are never lost. A lesson that
//      comes back without them gets them filled in.
// Pure: no screen, no AI, no clock of its own. The fake student (tests/fakeStudent.test.ts) plays against it.

import { partIndex, wantedPart, type LessonPlan, type PStep } from "./lessonParts";

/** Which problem a lesson is about: its printed number and its own text. Both must be there to keep anything:
 *  "problem 38" in another class is a different problem. */
export type ProblemKey = { problem: string; text: string };

const words = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 40);

/** The same printed problem? Its number matches and most of its first words do (the text is copied by the AI on
 *  each look, so a word or two can differ). Blank on either side = not known to be the same. (pure) */
export function sameProblem(a: ProblemKey | null, b: ProblemKey | null): boolean {
  if (!a || !b || !a.problem.trim() || a.problem.trim() !== b.problem.trim()) return false;
  const wa = new Set(words(a.text)), wb = new Set(words(b.text));
  if (wa.size < 6 || wb.size < 6) return false;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return both / Math.min(wa.size, wb.size) >= 0.7;
}

export class LessonKeeper {
  /** Lines are kept this long after the last time the problem was worked on. */
  static KEEP_MS = 45 * 60_000;
  private key: ProblemKey | null = null;
  private at = 0;
  private parts = new Map<string, PStep[]>();

  private fresh(key: ProblemKey, now: number) {
    return !!this.key && now - this.at <= LessonKeeper.KEEP_MS && sameProblem(this.key, key);
  }
  /** Remember every part's lines from the lesson that is up. A different problem starts over. For a part seen
   *  before, the fuller set of lines is kept. Returns how many parts are now held. */
  save(key: ProblemKey, plan: LessonPlan, steps: PStep[], now: number): number {
    if (!key.problem.trim() || !key.text.trim()) return this.parts.size;
    if (!this.fresh(key, now)) this.parts = new Map();
    this.key = { ...key };
    this.at = now;
    for (const p of plan.parts) {
      if (!p.label || !p.steps.length) continue;
      const lines = p.steps.map((i) => steps[i]).filter((s) => s && (s.say || s.write)).map((s) => ({ ...s, part: p.label.toLowerCase() }));
      if (lines.length > (this.parts.get(p.label)?.length ?? 0)) this.parts.set(p.label, lines);
    }
    return this.parts.size;
  }
  /** Are there kept lines for this part of this problem? */
  has(key: ProblemKey, label: string, now: number): boolean {
    return this.fresh(key, now) && (this.parts.get(label)?.length ?? 0) > 0;
  }
  /** Put the kept lines of one part back into the lesson that is up (a part that is in its plan and has no lines).
   *  The lesson's own arrays are added to in place, at the end, so nothing that is being said moves. Returns the
   *  number of lines put back (0 = nothing kept for it, or the part already has lines). */
  fill(key: ProblemKey, plan: LessonPlan, steps: PStep[], part: number, now: number): number {
    const p = plan.parts[part];
    if (!p || p.steps.length || !this.has(key, p.label, now)) return 0;
    const lines = this.parts.get(p.label)!;
    for (const s of lines) {
      p.steps.push(steps.length);
      steps.push({ ...s });
    }
    plan.order = plan.parts.flatMap((q) => q.steps);
    this.at = now;
    return lines.length;
  }
  clear() {
    this.key = null;
    this.parts = new Map();
  }
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** Numbers said as words become digits ("problem thirty eight" -> "problem 38", "number one hundred and four" ->
 *  "number 104"), so the problem that is open is recognised however speech-to-text wrote it. Dec 8, Jake's Mac:
 *  "help me with problem thirty eight", said while 38 was open, threw the lesson away for a new look. Only after a
 *  word that names a problem, so "part one" and "the first two steps" are untouched. 0 to 199. (pure) */
export function numberWords(t: string): string {
  const w = String(t ?? "").split(" ");
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    out.push(w[i]);
    if (!/^(?:number|problem|question|exercise|q)$/.test(w[i])) continue;
    let j = i + 1, n = -1;
    if (w[j] === "one" && w[j + 1] === "hundred") (n = 100), (j += 2), w[j] === "and" && j++;
    else if (w[j] === "a" && w[j + 1] === "hundred") (n = 100), (j += 2), w[j] === "and" && j++;
    const tens = TENS.indexOf(w[j]);
    if (tens >= 0) {
      n = Math.max(0, n) + (tens + 2) * 10;
      j++;
      const o = ONES.indexOf(w[j]);
      if (o >= 1 && o <= 9) (n += o), j++;
    } else {
      const o = ONES.indexOf(w[j]);
      if (o >= 0) (n = Math.max(0, n) + o), j++;
    }
    if (n >= 0) {
      out.push(String(n));
      i = j - 1;
    }
  }
  return out.join(" ");
}
const clean = (t: string) => numberWords(String(t ?? "").toLowerCase().replace(/[^a-z0-9#' ]+/g, " ").replace(/\s+/g, " ").trim().replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (one|two|three|four|five|six|seven|eight|nine)\b/g, "$1 $2"));

/** The request names a part of the problem whose lesson is up ("teach me part A", "move to part c", "read teach
 *  me part a", "just do part b"): that part's label as the plan has it. null = it is about something else (another
 *  problem's number, "the next problem", "this one"), or it names no part: the usual road. (pure) */
/** A question is never a move, whatever it mentions ("why do we divide in part a?", "what does part b want").
 *  Dec 8, Jake's Mac: that question restarted part A instead of being answered. (pure) */
export function isQuestion(request: string): boolean {
  const t = clean(request).replace(/^(?:(?:hey|ok|okay|so|um|uh|wait|and|but) )+/, "").replace(/^(?:milo|mylo) /, "");
  if (/^(?:what|how) about\b/.test(t)) return false; // ("what about part b" asks for part B)
  if (/\?\s*$/.test(String(request ?? "").trim())) return !/^(?:can|could|will|would) you (?:please )?(?:go|move|skip|jump|take|teach|do|explain|show|start|repeat)\b/.test(t);
  return /^(?:why|what|what's|whats|how|where|when|which|who|is|are|was|does|do we|do i|did|should|shouldn't|isn't|aren't|wouldn't|i don't (?:get|understand) why|i'm confused (?:about|why)|explain why|tell me why)\b/.test(t);
}
export function samePart(request: string, plan: LessonPlan | null): { label: string; only: boolean } | null {
  if (!plan || plan.parts.length < 2 || isQuestion(request)) return null;
  const t = clean(request);
  const w = wantedPart(request);
  if (!w) return null;
  // another problem is named: never this lesson. (A number said in words, "thirty eight", is not compared: it goes
  // the usual road, which looks again. Slower, never wrong.)
  if (/\b(?:next|other|another|previous|last|first|second|third|different) (?:problem|question|one|exercise)\b|\b(?:this|that) one\b/.test(t)) return null;
  for (const m of t.matchAll(/(?:\b(?:number|problem|question|exercise|q)|#)\s*([a-z0-9]+)/g)) if (m[1] !== plan.problem.toLowerCase()) return null;
  const i = partIndex(plan, w.label);
  return i >= 0 ? { label: plan.parts[i].label, only: w.only } : null;
}

/** The request names the problem whose lesson is up, and no part of it ("teach me problem 38" while 38 is being
 *  taught): the same lesson from the top, never a new one. Dec 7, Jake's Mac: this threw the lesson away and
 *  looked again. Only a number written as digits is compared ("thirty eight" goes the usual road). (pure) */
export function sameProblemAgain(request: string, plan: LessonPlan | null): boolean {
  if (!plan || !plan.problem.trim() || wantedPart(request) || isQuestion(request)) return false;
  const t = clean(request);
  if (/\b(?:next|other|another|previous|last|first|second|third|different) (?:problem|question|one|exercise)\b/.test(t)) return false;
  const named = [...t.matchAll(/(?:\b(?:number|problem|question|exercise|q)|#)\s*([a-z0-9]+)/g)].map((m) => m[1]);
  return named.length > 0 && named.every((n) => n === plan.problem.toLowerCase());
}
