// The answers students ask for, worked out from the class store (model.ts) by code, not by the AI: the running
// grade, exactly what's due in a window, one count of open items, and the part of the syllabus a question is
// about. Pure and deterministic: same store + same `now` = same answer, every turn.

import type { ClassStore, CourseData, GradeItem, Syllabus, WorkItem } from "./model";
import { dueText, inWindow, windowOf, type WindowName } from "./when";

const round1 = (n: number) => Math.round(n * 10) / 10;

// ---------- grades ----------
export type RunningGrade = {
  pct: number;
  /** "lms" = the LMS's own number; "weights" / "points" = worked out here from the scored items. */
  basis: "lms" | "weights" | "points";
  /** What went into it (item or category names). */
  counted: string[];
  /** Graded parts with nothing scored yet (they don't count against the student). */
  notYet: string[];
  notes: string[];
};

const scored = (g: GradeItem) => !g.excluded && g.score != null && (g.bonus || (g.outOf != null && g.outOf > 0));
/** Percent for a group of items, by points; extra credit adds points but nothing to "out of". Null = none scored. */
function pointsPct(items: GradeItem[]): number | null {
  const got = items.filter(scored);
  const den = got.filter((g) => !g.bonus).reduce((n, g) => n + (g.outOf ?? 0), 0);
  if (!den) return null;
  return (100 * got.reduce((n, g) => n + (g.score ?? 0), 0)) / den;
}
/** Drop the professor's lowest / highest scores (by percent) before averaging. Extra credit is never dropped. */
function afterDrops(items: GradeItem[], low: number, high: number): GradeItem[] {
  const regular = items.filter((g) => scored(g) && !g.bonus).sort((a, b) => a.score! / a.outOf! - b.score! / b.outOf!);
  if (low + high <= 0 || regular.length <= low + high) return items;
  const gone = new Set([...regular.slice(0, low), ...regular.slice(regular.length - high)]);
  return items.filter((g) => !gone.has(g));
}

/** The student's grade in a class right now: the LMS's own number when it shows one, otherwise worked out from
 *  the scored items and the weights (categories, then item weights, then plain points). Null when nothing is
 *  scored. Ungraded items never count as zeros. (pure) */
export function runningGrade(c: CourseData): RunningGrade | null {
  if (c.reported?.pct != null) return { pct: round1(c.reported.pct), basis: "lms", counted: [], notYet: [], notes: [] };
  const items = c.grades.filter((g) => !g.excluded);
  if (!items.some(scored)) return null;
  const notes: string[] = [];
  const cats = c.categories.filter((k) => k.weight != null && k.weight > 0);
  if (cats.length) {
    const parts = cats.map((k) => {
      const inCat = items.filter((g) => g.category === k.name);
      return { name: k.name, weight: k.weight!, pct: pointsPct(afterDrops(inCat, k.dropLowest, k.dropHighest)) };
    });
    // items with their own weight outside any weighted category still count
    for (const g of items.filter((g) => !cats.some((k) => k.name === g.category) && (g.weight ?? 0) > 0)) parts.push({ name: g.name, weight: g.weight!, pct: pointsPct([g]) });
    if (c.categories.some((k) => k.weight == null)) notes.push("Some categories have no weight in the LMS, so they aren't counted.");
    const loose = items.filter((g) => scored(g) && !cats.some((k) => k.name === g.category) && !((g.weight ?? 0) > 0));
    if (loose.length) notes.push(`Scored but in no weighted category, so not counted: ${loose.map((g) => g.name).join(", ")}.`);
    const has = parts.filter((p) => p.pct != null);
    // the class weights by category: nothing scored in any weighted part = no grade yet (never fall back to points)
    if (!has.length) return null;
    const w = has.reduce((n, p) => n + p.weight, 0);
    return { pct: round1(has.reduce((n, p) => n + p.weight * p.pct!, 0) / w), basis: "weights", counted: has.map((p) => p.name), notYet: parts.filter((p) => p.pct == null).map((p) => p.name), notes };
  }
  const weighted = items.filter((g) => (g.weight ?? 0) > 0);
  if (weighted.length) {
    const has = weighted.filter(scored);
    const bonus = items.filter((g) => g.bonus && scored(g) && !(g.weight ?? 0));
    if (has.length) {
      const w = has.reduce((n, g) => n + g.weight!, 0);
      let pct = has.reduce((n, g) => n + g.weight! * pointsPct([g])!, 0) / w;
      if (bonus.length) notes.push(`Extra credit with no weight (${bonus.map((g) => g.name).join(", ")}) isn't included.`);
      const loose = items.filter((g) => scored(g) && !g.bonus && !((g.weight ?? 0) > 0));
      if (loose.length) notes.push(`Scored but with no weight, so not counted: ${loose.map((g) => g.name).join(", ")}.`);
      if (!isFinite(pct)) pct = 0;
      return { pct: round1(pct), basis: "weights", counted: has.map((g) => g.name), notYet: weighted.filter((g) => !scored(g)).map((g) => g.name), notes };
    }
  }
  const pct = pointsPct(items);
  if (pct == null) return null;
  if (!weighted.length && !cats.length) notes.push("The LMS gives no weights, so this is total points.");
  return { pct: round1(pct), basis: "points", counted: items.filter(scored).map((g) => g.name), notYet: items.filter((g) => !scored(g)).map((g) => g.name), notes };
}

/** One spoken line for "what's my grade in X". Says plainly when the number is worked out, never invents one. (pure) */
export function gradeLine(c: CourseData, lms = "D2L"): string | null {
  const g = runningGrade(c);
  if (!g) return null;
  if (g.basis === "lms") return `You've got a ${g.pct}% in ${c.course.short} right now.`;
  const left = g.notYet.length ? ` ${g.notYet.slice(0, 3).join(", ")}${g.notYet.length > 3 ? " and more" : ""} not graded yet.` : "";
  return `You're at about ${g.pct}% in ${c.course.short} so far, worked out from your scored ${g.basis === "weights" ? "work and its weights" : "points"} in ${lms}.${left}`;
}

// ---------- due dates and counts ----------
/** The date that decides when it's due: the due date, else when it closes. */
export const dueAt = (w: WorkItem): number | null => w.due ?? w.closes;
/** Still to do: not known to be done. Overdue needs more: the LMS must say it wasn't turned in (unknown isn't
 *  "missing"). past_day = past due in the last 24 hours with turn-in status unknown (shown, never called missing). */
const open = (w: WorkItem, name: WindowName) => (name === "overdue" ? w.done === false : name === "past_day" ? w.done === null : w.done !== true);
export const lmsName = (s: ClassStore["source"]) => ({ d2l: "D2L", canvas: "Canvas", blackboard: "Blackboard", moodle: "Moodle", calendar: "your calendar" })[s];

/** Every open item in a window, soonest first, across the whole store. (pure) */
export function dueIn(store: ClassStore, name: WindowName, now: number): (WorkItem & { course: string })[] {
  const win = windowOf(name, now, store.tz);
  return store.courses
    .flatMap((c) => c.work.map((w) => ({ ...w, course: c.course.short })))
    .filter((w) => open(w, name) && inWindow(dueAt(w), win))
    .sort((a, b) => dueAt(a)! - dueAt(b)! || a.title.localeCompare(b.title));
}
export type Counts = Record<"overdue" | "past_day" | "today" | "tomorrow" | "week" | "two_weeks", number>;
/** The one set of counts every answer uses. (pure) */
export function openCounts(store: ClassStore, now: number): Counts {
  const n = (w: WindowName) => dueIn(store, w, now).length;
  return { overdue: n("overdue"), past_day: n("past_day"), today: n("today"), tomorrow: n("tomorrow"), week: n("week"), two_weeks: n("two_weeks") };
}

// ---------- the syllabus ----------
/** Is this a question about what a syllabus SAYS (a policy, office hours, the grading breakdown)? Only real
 *  questions: requests to do or write something ("do my late assignment", "write my late work email"), to find or
 *  open the syllabus, or to learn it from the screen are not. (pure) */
function normAsk(raw: string): string {
  let t = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/[.!?]+$/, "").trim();
  t = t.replace(/^(?:(?:hey|ok|okay|so|um|uh|yo)\b[, ]*)*(?:milo\b[, ]*)?/, "").replace(/^(?:can|could|would|will) you (?:please )?(?=tell|explain|read|check)/, "").replace(/^please /, "");
  return t;
}
function questionForm(t: string): boolean {
  return /^(what|what's|whats|what are|when|when's|whens|how|how's|hows|is|are|does|do i|do we|did|can i|can we|am i|will|tell me|explain|according to)\b/.test(t) || (/^(read|check|look at)\b/.test(t) && /\b(tell me|what|how|when|explain)\b/.test(t));
}
/** Does this ask have the form of a question (the check asksSyllabus uses)? (pure) */
export function isQuestionForm(raw: string): boolean {
  return questionForm(normAsk(raw));
}
export function asksSyllabus(raw: string): boolean {
  const t = normAsk(raw);
  if (/\b((on|off) (my |the )?screen|this page|in front of me)\b/.test(t)) return false;
  if (!questionForm(t)) return false;
  if (/^(where|where's|wheres) (is |are )?(my |the )?syllab/.test(t)) return false; // finding it, not what it says
  // "the syllabus quiz" is an item's name, not the syllabus
  const named = /\bsyllab\w*\s+(quiz|quizzes|assignment|test|exam|activity|acknowledg\w*|check|agreement|scavenger|module)\b/;
  if (/\bsyllab/.test(t.replace(new RegExp(named.source, "g"), " "))) return true;
  // what an exam or part is worth comes from the syllabus when D2L has no weights
  if (/^(how much|what percent(age)?|what %)\b.*\b(worth|count|counts|of (my|the) (final )?grade|weighted)\b/.test(t)) return true;
  return /\b(late|attendance|absence|make-?up|extra credit|regrade|ai|chatgpt|collaboration|academic integrity|participation|grading|exam|phone|cheating|plagiarism)\s+(polic(?:y|ies)|rules?)\b/.test(t) || /\blate penalt(y|ies)\b/.test(t) || /\boffice hours\b/.test(t);
}

const SYN: Record<string, string[]> = {
  late: ["late", "penalty", "deduct", "lose", "per day", "after the due", "extension"],
  attendance: ["attendance", "absence", "absent", "miss class", "excused"],
  grade: ["grading", "grade", "weight", "percent", "%", "scale"],
  ai: ["ai", "artificial intelligence", "chatgpt", "generative"],
  office: ["office hours", "office", "email", "contact"],
  exam: ["exam", "final", "midterm", "test"],
  makeup: ["make-up", "makeup", "make up", "missed"],
  extra: ["extra credit", "bonus"],
};
const STOP = new Set("the a an my is are what whats what's tell me about in for of to and on does do say says syllabus policy policies class course read check look find it this that".split(" "));
/** The part of a syllabus a question is about: the whole text when it's short, otherwise the best-matching
 *  lines (each kept whole) in their original order. A PDF is passed along as is: its words are never guessed.
 *  (pure) */
export function syllabusLookup(s: Syllabus, question: string, max = 6000): { title: string; text: string; whole: boolean; pdf?: string } {
  const text = s.text.trim();
  if (!text || text.length <= max) return { title: s.title, text, whole: true, ...(s.pdf ? { pdf: s.pdf } : {}) };
  const q = question.toLowerCase();
  const words = q.split(/[^a-z0-9%-]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const terms = new Set(words);
  for (const [k, list] of Object.entries(SYN)) if (list.some((x) => q.includes(x)) || terms.has(k)) list.forEach((x) => terms.add(x));
  const lines = text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map((l) => l.trim()).filter(Boolean);
  const scoredLines = lines.map((l, i) => ({ i, l, s: [...terms].reduce((n, w) => n + (l.toLowerCase().includes(w) ? (w.includes(" ") ? 3 : 1) : 0), 0) }));
  const best = scoredLines.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  const keep = new Set<number>();
  let used = 0;
  for (const x of best) {
    for (const i of [x.i - 1, x.i, x.i + 1]) {
      if (i < 0 || i >= lines.length || keep.has(i) || used + lines[i].length > max) continue;
      keep.add(i);
      used += lines[i].length + 1;
    }
    if (used >= max) break;
  }
  if (!keep.size) return { title: s.title, text: text.slice(0, max), whole: false };
  return { title: s.title, text: [...keep].sort((a, b) => a - b).map((i) => lines[i]).join("\n"), whole: false };
}

// ---------- the text the answerer reads ----------
const fmtN = (n: number) => (Number.isInteger(n) ? String(n) : String(round1(n)));
/** The worked-out facts, as plain lines for the AI answerer: running grades where the LMS shows none, and the
 *  due windows with their counts. The AI copies these; it never counts or computes on its own. (pure) */
export function storeFacts(store: ClassStore, now: number): string[] {
  const out: string[] = [];
  for (const c of store.courses.filter((x) => x.detail)) {
    if (c.reported?.pct != null) continue;
    const g = runningGrade(c);
    if (g) out.push(`${c.course.short} running grade (worked out by Milo from ${lmsName(store.source)}'s scored items${g.basis === "weights" ? " and weights" : ", total points"}; ${lmsName(store.source)} doesn't show an overall grade): ${fmtN(g.pct)}%. Counted: ${g.counted.join(", ")}.${g.notYet.length ? ` Not graded yet: ${g.notYet.join(", ")}.` : ""}${g.notes.length ? ` ${g.notes.join(" ")}` : ""}`);
  }
  const counts = openCounts(store, now);
  const list = (w: WindowName) => dueIn(store, w, now).map((x) => `${x.title} (${x.course}, ${x.kind}, ${dueText(dueAt(x)!, now, store.tz)})`);
  const lms = lmsName(store.source);
  const checked = store.courses.filter((c) => c.detail).map((c) => c.course.short);
  const unchecked = store.courses.filter((c) => !c.detail).map((c) => c.course.short);
  out.push(
    `Turn-in status: ${checked.length ? `read from ${lms} for ${checked.join(", ")} (only for work around now; anything else is unknown)` : "not read for any class"}.${unchecked.length ? ` Not checked for ${unchecked.join(", ")} (only their calendar was read): never say their work is or isn't turned in.` : ""}`,
    `Open work counts (everything not known to be turned in; use these exact numbers): overdue per ${lms} ${counts.overdue}, past due in the last day with turn-in status unknown ${counts.past_day}, due later today ${counts.today}, due tomorrow ${counts.tomorrow}, due in the next 7 days (today through a week out) ${counts.week}.`,
    `Due later today: ${list("today").join("; ") || "nothing"}`,
    `Due tomorrow (not today): ${list("tomorrow").join("; ") || "nothing"}`,
    `Due in the next 7 days: ${list("week").join("; ") || "nothing"}`,
    `Past due in the last day, couldn't check if turned in: ${list("past_day").join("; ") || "nothing"}`,
    `Overdue, ${lms} says not turned in: ${list("overdue").join("; ") || "nothing"}`
  );
  return out;
}
