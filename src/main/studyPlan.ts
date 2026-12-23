// Today's 10: how ready the student is for each topic of an exam, one honest range for the exam, and today's plan: never
// longer than the free time Milo knows. Pure: clocks, answers, calendar and maps are handed in (studyToday.ts has them).
import { isExam } from "./classGuide";
import { examCalled, inDays } from "./examWords";
import { estimate, freeSlots } from "./freeTime";
import { tidy } from "./quoteMatch";
import type { ClassItem } from "./studyItems";
import { STEP_DAYS, type TopicState } from "./studyStore";
import { topicKey } from "./topicKey";

/** score: 0 to 100, null when not started. missed: the last answer was wrong. */
export type Ready = { key: string; name: string; score: number | null; due: boolean; answers: number; missed: boolean };
export type Estimate = { low: number; high: number; answers: number } | null;
export type DayPlan = {
  classId: string;
  className: string;
  exam: string;
  date: string;
  days: number;
  minutes: number;
  /** the sizes that fit today */
  sizes: number[];
  /** the calendar was read and it fits */
  fits: boolean;
  full: boolean;
  topics: { key: string; name: string; count: number; why: "due" | "weak" | "new" }[];
  count: number;
  line: string;
  focus: string;
};
export type ExamAhead = { classId: string; className: string; exam: string; date: string; weight: number | null; ready: Ready[] };
/** A question made before. missed: its last answer was wrong. answeredAt: when that was. */
export type BankItem = ClassItem & { missed?: boolean; answeredAt?: number };

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Days on the calendar from now to that day (not 24 hour spans). */
export const daysTo = (date: string | number, now: number): number => Math.round((dayStart(new Date(date).getTime()) - dayStart(now)) / DAY);

// ---------- how ready ----------
const FADED = 0.6;
/** What one wrong answer alone comes to in studyStore.ts. */
const ONE_WRONG = 0.25;
/** Each topic of the exam: what the answers show, fading once it is due to come back. */
export function topicReady(topics: { key: string; name: string }[], states: TopicState[], now: number): Ready[] {
  const at = new Map(states.map((s) => [s.key, s]));
  return topics.map(({ key, name }) => {
    const s = at.get(key);
    if (!s || s.mastery === null) return { key, name, score: null, due: false, answers: 0, missed: false };
    const over = Math.max(0, now - s.due) / (Math.max(1, STEP_DAYS[s.stage] ?? 1) * DAY);
    const keep = s.missed ? FADED : 1 - (1 - FADED) * Math.min(1, over / 2);
    // Only counts from the memory before this one (no date: due 0): the next answer starts a fresh count, so their bar
    // stands no lower than one wrong answer would. Else that wrong answer would raise it.
    const mastery = s.due ? s.mastery : Math.max(ONE_WRONG, s.mastery);
    return { key, name, score: Math.round(100 * mastery * keep), due: s.due <= now, answers: s.right + s.wrong, missed: s.missed };
  });
}

/** One range for the exam. Null: not enough to go on. */
export function examEstimate(ready: Ready[]): Estimate {
  const answers = ready.reduce((n, r) => n + r.answers, 0);
  if (!ready.length || answers < 8 || ready.filter((r) => r.answers >= 3).length * 2 < ready.length) return null;
  const mean = ready.reduce((n, r) => n + (r.score ?? 35), 0) / ready.length;
  const half = Math.max(5, ready.reduce((n, r) => n + (r.score === null ? 30 : Math.max(5, 30 / Math.sqrt(r.answers))), 0) / ready.length);
  const five = (x: number) => Math.min(95, Math.max(0, Math.round(x / 5) * 5));
  const low = five(mean - half);
  const high = Math.min(95, Math.max(five(mean + half), low + 10));
  return { low: Math.min(low, high - 10), high, answers };
}

// ---------- how much room today has ----------
/** Room for less than this is no room. */
const LEAST = 5;
const isTest = (d: { title: string; kind?: string }) => d.kind === "exam" || d.kind === "quiz" || (!d.kind && (isExam(d.title) || /\bquiz\b/i.test(d.title)));
/** Minutes left today around the calendar, less the work that is due before tomorrow noon. */
export function freeMinutes(q: { now: number; events: { start: number; end: number }[]; due: { title: string; kind?: string; dueAt: number }[]; sleepHour?: number }): number {
  const slots = freeSlots(q.now, q.events.map((e) => ({ ...e, title: "" })), 1, 0, q.sleepHour ?? 22, 1);
  const free = slots.map((s) => Math.floor((s.end - s.start) / 60e3)).filter((m) => m >= LEAST).reduce((n, m) => n + m, 0);
  const noon = new Date(q.now);
  noon.setDate(noon.getDate() + 1);
  noon.setHours(12, 0, 0, 0);
  const work = q.due.filter((d) => d.dueAt > q.now && d.dueAt < noon.getTime() && !isTest(d)).reduce((n, d) => n + estimate({ title: d.title }), 0);
  return Math.max(0, free - work);
}

// ---------- the plan ----------
const COUNT: Record<number, number> = { 5: 4, 12: 10, 40: 32 };
const SIZES = [5, 12, 40];
/** Under this a topic is weak (the same line as studyStore's weakTopics). */
const WEAK = 70;
const need = (r: Ready) => (r.score === null ? 65 : Math.max(1, 100 - r.score));

const low = (a: Ready, b: Ready) => Number(a.score === null) - Number(b.score === null) || (a.score ?? 0) - (b.score ?? 0);
/** Due topics (missed first, then the lowest), and the others: the lowest first, then the ones not started. */
const inOrder = (ready: Ready[]) => ({
  due: ready.filter((r) => r.due).sort((a, b) => Number(!!b.missed) - Number(!!a.missed) || low(a, b)),
  rest: ready.filter((r) => !r.due).sort(low),
});
const weakOrNew = (r: Ready) => r.score === null || r.score < WEAK;

/** Which topics, and how many questions on each. */
function share(ready: Ready[], count: number): DayPlan["topics"] {
  const { due, rest } = inOrder(ready);
  // a few topics well, not all of them thin; and what is due never takes all the places from what is weak or new
  const most = Math.min(Math.floor(count / 2), Math.max(2, Math.ceil(count / 3)));
  const capped = rest.some(weakOrNew);
  const cap = capped ? Math.floor(count * 0.6) : count;
  const first = due.slice(0, Math.min(Math.floor(cap / 2), most - (capped ? Math.min(rest.length, Math.floor(most / 2)) : 0)));
  const on = [...first, ...rest.slice(0, most - first.length)].map((r) => ({ r, n: 2 }));
  const dueCount = () => on.filter((x) => x.r.due).reduce((n, x) => n + x.n, 0);
  for (let left = count - 2 * on.length; left > 0; left--) {
    const open = on.filter((x) => !x.r.due || dueCount() < cap);
    // the next one goes where the need is biggest for what it already has
    const to = open.reduce((a, b) => (need(b.r) / b.n > need(a.r) / a.n ? b : a));
    to.n++;
  }
  return on.map(({ r, n }) => ({ key: r.key, name: r.name, count: n, why: r.due ? "due" : r.score === null ? "new" : "weak" }));
}

/** Today's plan, for the exam where studying today gains the most. free: minutes, null when the calendar was not read.
 *  size: what the student asked for. Null: no exam in the next three weeks. */
export function dayPlan(q: { now: number; exams: ExamAhead[]; free: number | null; size?: number }): DayPlan | null {
  const near = q.exams
    .map((e) => ({ e, days: daysTo(e.date, q.now) }))
    .filter(({ e, days }) => days >= 0 && days <= 21 && e.ready.length > 0)
    .map(({ e, days }) => ({ e, days, gain: ((100 - e.ready.reduce((n, r) => n + (r.score ?? 0), 0) / e.ready.length) * (e.weight ?? 20)) / Math.max(1, days + 1) }))
    .sort((a, b) => b.gain - a.gain || Date.parse(a.e.date) - Date.parse(b.e.date) || by(a.e.className, b.e.className) || by(a.e.classId, b.e.classId));
  if (!near.length) return null;
  const { e, days } = near[0];
  const sizes = SIZES.filter((s) => q.free === null || s <= q.free);
  const full = !sizes.length;
  // on the exam's own day: a warm-up, unless more is asked for
  const want = q.size ?? (days === 0 ? 5 : 12);
  const minutes = full ? 0 : sizes.filter((s) => s <= want).pop() ?? sizes[0];
  const count = COUNT[minutes] ?? 0;
  const topics = count ? share(e.ready, count) : [];
  // (a strong topic can be in the plan, but it is never called one that needs it, unless all are strong)
  const { due, rest } = inOrder(e.ready);
  const needy = [...due, ...rest.filter(weakOrNew)];
  const names = (needy.length ? needy : rest).slice(0, 2).map((t) => t.name);
  return {
    classId: e.classId,
    className: e.className,
    exam: e.exam,
    date: e.date,
    days,
    minutes,
    sizes,
    fits: q.free !== null && !full,
    full,
    topics,
    count,
    line: `${examCalled(e.className, e.exam)} ${inDays(days)}`,
    focus: e.ready.every((r) => r.score === null) ? `We start with ${names.join(" and ")}.` : `${names.join(" and ")} ${names.length > 1 ? "need" : "needs"} it most.`,
  };
}

// ---------- questions made before ----------
const REST = 20 * HOUR;
/** Has this one been answered so lately that it may not come back yet? */
export const tooSoon = (i: { answeredAt?: number }, now: number): boolean => i.answeredAt !== undefined && now - i.answeredAt < REST;
/** Checked questions for the plan's topics: the missed ones first, at most half of each topic, so there is always
 *  something new. */
export function pickBank(items: BankItem[], plan: DayPlan, now: number): BankItem[] {
  const seen = new Set<string>();
  const good = items.filter((i) => i.checked !== "none" && !tooSoon(i, now)).sort((a, b) => Number(!!b.missed) - Number(!!a.missed) || (a.answeredAt ?? 0) - (b.answeredAt ?? 0));
  return plan.topics.flatMap((t) => {
    const out: BankItem[] = [];
    for (const i of good) {
      if (out.length >= Math.floor(t.count / 2)) break;
      if (topicKey(i.skill) !== t.key || seen.has(tidy(i.prompt))) continue;
      seen.add(tidy(i.prompt));
      out.push(i);
    }
    return out;
  });
}
