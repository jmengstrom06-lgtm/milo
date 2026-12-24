// The words of Today's 10 (home/TodayCard.tsx, the Exam Map card, and what Milo says by himself once a day). Pure. Calm by
// rule: no missed day, no streak, no promise, and a number for the exam is always called an estimate.
import { askWords, examCalled, inDays, scoreWords } from "../../main/examWords";
import type { DayPlan, Estimate, Ready, ToCheck } from "../../main/studyPlan";
export { askWords, examCalled, inDays, scoreWords };

/** How long today is and what needs it. When the calendar was not read: "About", and no word on whether it fits. */
export function todayWords(p: DayPlan): string {
  if (p.full) return p.days === 0 ? "Your exam is today. Trust what you know." : p.days === 1 ? "Today is full. Your exam is tomorrow." : "Today is full. Tomorrow has room.";
  if (p.days === 0) return `Today. ${p.minutes} minutes to warm up, then go.`;
  if (p.days === 1 && p.late) return `Your exam is tomorrow. ${p.minutes} minutes, then sleep.`;
  return `${p.fits ? `Today is ${p.minutes} minutes.` : `About ${p.minutes} minutes.`} ${p.focus}`;
}
/** "" when there is not enough to go on. */
export const estimateWords = (e: Estimate): string => (e ? `My estimate for the exam: ${e.low} to ${e.high}. Only an estimate, from ${e.answers} answers.` : "");
/** What Milo says by himself, once a day. */
export function miloWords(p: DayPlan): string {
  const exam = `Your ${examCalled(p.className, p.exam)} is ${inDays(p.days)}.`;
  if (p.full) return exam;
  if (p.days === 0) return `${exam} ${p.minutes} minutes to warm up, then go. Start?`;
  if (p.days === 1 && p.late) return `${exam} ${p.minutes} minutes, then sleep. Start?`;
  return `${exam} ${p.fits ? `Today is ${p.minutes} minutes.` : `About ${p.minutes} minutes today.`} Start?`;
}
/** "today's 10", "start my study", "what should I study today": the whole line, nothing else in it. */
export const TODAY_ASK = /^(?:today'?s (?:10|ten)|start my study(?:ing)?(?: for today| today)?|what should i study today)$/i;

/** No exam in the next three weeks, and he was asked for today's plan. */
export const NO_PLAN = "No exam is close enough for a daily plan. What do you want to study?";

/** The exam is known, but not yet for sure what is on it. */
export const checkWords = (c: ToCheck): string => `Your ${examCalled(c.className, c.exam)} is ${inDays(c.days)}. Check what's on it and I'll plan it.`;

export const NOT_A_SCORE = "Type a number, like 78.";
/** A score as the student types it: 0 to 120 (extra credit), kept with one decimal, "78%" too. "45/50" is read as 90, and
 *  `check` shows it before it is kept. Null: not a score. */
export function readScore(raw: string): { score: number; check?: string } | null {
  const m = /^\s*(\d{1,4}(?:\.\d{1,4})?)(?:\s*%|\s*\/\s*(\d{1,4}(?:\.\d{1,4})?))?\s*$/.exec(raw);
  if (!m || (m[2] !== undefined && !Number(m[2]))) return null;
  const score = Math.round((m[2] === undefined ? Number(m[1]) : (100 * Number(m[1])) / Number(m[2])) * 10 + 1e-6) / 10;
  if (score > 120) return null;
  return m[2] === undefined ? { score } : { score, check: `That's ${score} out of 100?` };
}

/** Is a job of Milo's going, or waiting for the student's answer? (One left waiting for days is not in the way.) */
export const jobBusy = (j: { status: string; updatedAt?: number } | null | undefined, now: number): boolean =>
  !!j && (["planning", "running", "checking"].includes(j.status) || (j.status === "needs_you" && now - (j.updatedAt ?? now) < 86400e3));

/** One topic's bar in words, for the eye and for a screen reader. */
export const readyWords = (r: Ready): string => (r.score === null ? "not started" : `${r.score}`);
/** The bars to show: in the exam's own order, and when they are too many the ones that need it most. */
export function barsOf(ready: Ready[], plan: Pick<DayPlan, "topics"> | null, most: number): Ready[] {
  if (ready.length <= most) return ready;
  const first = (plan?.topics ?? []).map((t) => t.key);
  const rank = (r: Ready) => (first.includes(r.key) ? first.indexOf(r.key) : first.length + (r.score ?? 101));
  const show = new Set([...ready].sort((a, b) => rank(a) - rank(b)).slice(0, most).map((r) => r.key));
  return ready.filter((r) => show.has(r.key));
}

/** (the same hours as main/prefs.ts inQuiet, which can't be loaded in a window) */
export function quietNow(prefs: { quiet: boolean; quietFrom: number; quietTo: number }, now: number): boolean {
  const { quiet, quietFrom: from, quietTo: to } = prefs;
  const h = new Date(now).getHours();
  return quiet && from !== to && (from < to ? h >= from && h < to : h >= from || h < to);
}
/** May Milo bring it up by himself now? Once a day, never in quiet hours, paused, or while something is going on. */
export function mayGreet(q: { now: number; lastDay: string; prefs: { quiet: boolean; quietFrom: number; quietTo: number } | null; paused: boolean; busy: boolean; plan: DayPlan | null }): boolean {
  if (!q.plan || q.plan.full || !q.prefs || q.paused || q.busy || q.lastDay === dayOf(q.now)) return false;
  return !quietNow(q.prefs, q.now);
}
/** The day on this computer's clock: 2027-02-22. */
export const dayOf = (t: number): string => new Date(t).toLocaleDateString("en-CA");
