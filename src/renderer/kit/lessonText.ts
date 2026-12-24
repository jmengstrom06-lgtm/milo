// The words of a lesson (LessonDeck.tsx, LessonCard.tsx, KitHost). Pure. Kind and plain: a miss is never "wrong", and
// nothing is praised that did not go well.
import { topicKey } from "../../main/topicKey";
import { wrongs, type Course, type CourseSection, type LessonStep } from "../../main/lessonPlace";

/** Things that are gone on with too, but are no lesson. */
const OTHER = /\b(?:flash ?cards?|cards?|problems?|questions?|quiz|tests?|practice|set|homework|hw|assignment|essay|paper|plan|planner|notes?|reading|draft|lab|worksheet|sheet|sketch|it|this|that|them|one|music|video)\b/i;
const START = "(?:please |milo,? )*(?:let'?s )?(?:go on|keep going|carry on|continue|pick up|go back|get back)";
/** "Go on with my lesson" (topic ""), "keep going with receivables". Null: not about a lesson. "Keep going" alone is the
 *  line he was stopped at, never a lesson. */
export function lessonAsk(text: string): { topic: string } | null {
  const t = text.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ").replace(/(?:,? (?:please|now|again|today|milo|thanks|thank you))+$/i, "");
  const m = new RegExp(`^${START}(?: with| to| on)? (?:my |the |our )?(?:(.{2,60}?) )?lesson(?: (?:on|about) (.{2,80}))?$`, "i").exec(t);
  if (m) {
    const topic = (m[2] ?? m[1] ?? "").trim();
    return { topic: /^(?:last|current|study|same)$/i.test(topic) ? "" : topic };
  }
  const on = new RegExp(`^${START} with (?:my |the )?(.{3,80})$`, "i").exec(t);
  return on && !OTHER.test(on[1]) ? { topic: on[1].trim() } : null;
}

const part = (s: CourseSection, i: number) => (/^Part \d+$/.test(s.title) ? `part ${i + 1}` : s.title);
/** Is a lesson called that? The whole name, word for word. "" : any lesson. */
export const lessonCalled = (topic: string, title: string): boolean => !topic || (topicKey(topic) !== "" && topicKey(topic) === topicKey(title));

/** Between two sections. `say`: out loud and on screen. */
export function momentOf(c: Course, step: LessonStep): { say: string; next: string; good: boolean } {
  const s = c.sections[c.i];
  const after = c.sections[c.i + 1];
  if (step.step === "again") return { say: "Let me show it another way.", next: s.title, good: false };
  const n = (s.set?.items ?? []).filter((x, k) => !x.worked && s.progress?.results[k]).length;
  const miss = wrongs(s);
  const missed = "missed" in step && step.missed;
  const last = [...(s.progress?.results ?? [])].reverse().find(Boolean);
  const say = missed ? "That one is hard. Do it again soon." : !n ? "Okay, on we go." : !miss ? "You've got that." : last?.correct ? "There it is. You worked it out." : "Close. Do this one again soon.";
  return { say, next: after ? `Next: ${part(after, c.i + 1)}` : "", good: !missed && n > 0 && (!miss || !!last?.correct) };
}

/** What was missed in a section, to look at while it is made another way. */
export const missedIn = (s: CourseSection): { prompt: string; answer: string }[] => (s.set?.items ?? []).filter((x, k) => !x.worked && s.progress?.results[k] && !s.progress.results[k]!.correct).map((x) => ({ prompt: x.prompt, answer: x.answer }));

export type Went = "strong" | "shaky" | "skipped";
/** How a section went, for the last page. (What was told twice and then right is learned, not shaky.) */
export function wentOf(s: CourseSection): Went {
  const rows = (s.progress?.results ?? []).filter((r, k) => r && !s.set?.items[k]?.worked);
  if (!rows.length) return "skipped";
  const miss = rows.filter((r) => !r!.correct).length;
  return !miss || (miss < 2 && rows[rows.length - 1]!.correct) ? "strong" : "shaky";
}

const DAY = 86400e3;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
/** When a topic comes back: "today", "tomorrow", "Friday", "Jan 12". */
export function whenBack(due: number, now: number): string {
  const days = Math.round((midnight(due) - midnight(now)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return days < 7 ? new Date(due).toLocaleDateString("en-US", { weekday: "long" }) : new Date(due).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
/** The end, out loud: what is strong, and what comes back when. `back`: "" when nothing will bring it back: no day then. Two names at most, the rest is on screen. */
export function endWords(c: Course, back: string): string {
  const of = (w: Went) => c.sections.filter((s) => wentOf(s) === w).map((s, i) => part(s, i)).filter((t) => !/^part \d+$/.test(t));
  const [strong, shaky] = [of("strong"), of("shaky")];
  const all = c.sections.every((s) => wentOf(s) === "strong");
  const first = c.sections.length === 1 ? "That's the lesson." : "That's the whole lesson.";
  const good = all ? "You've got all of it." : strong.length && strong.length <= 2 ? `You're strong on ${list(strong)}.` : strong.length ? "You're strong on most of it." : "";
  const again = shaky.length && shaky.length <= 2 ? (back ? `We'll look at ${list(shaky)} again ${back === "today" || back === "tomorrow" ? back : `on ${back}`}.` : `Do ${list(shaky)} again soon.`) : back && !shaky.length ? `It comes back ${back === "today" || back === "tomorrow" ? back : `on ${back}`}.` : "";
  return [first, good, again].filter(Boolean).join(" ");
}
