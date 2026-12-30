// Small decisions Home makes, kept pure so each has a test (tests/healthScreens.test.ts).
import { controlWords } from "../../micPolicy";
import { SCHOOLS } from "../../schools";
import { parseForecast, parseGoogle, parseGradeNow } from "../../decide";
import { classNamed } from "./madeList";

type Cls = { id: string; name: string };
const low = (s: string) => s.trim().toLowerCase(), lab = (s: string) => /\blab\b/i.test(s);
/** The class a D2L name belongs to: the same name first. A lab is never its lecture, and two that fit is no class. */
export function classOfName<T extends Cls>(name: string, classes: T[]): T | null {
  const id = classNamed(name, classes);
  if (id) return classes.find((c) => c.id === id) ?? null;
  // ("Accounting" typed by hand is the school's "Accounting I", when no class says its own number)
  const n = low(name), bare = (s: string) => s.replace(/ (?:\d{1,2}|i{1,3}|iv|v)$/, ""), one = n ? classes.filter((c) => bare(n) === bare(low(c.name))) : [];
  if (one.length === 1 && (bare(n) === n || bare(low(one[0].name)) === low(one[0].name))) return one[0];
  // ("Bio" typed by hand is "Biology")
  const hit = n ? classes.filter((c) => { const k = low(c.name), [a, b] = k.length > n.length ? [k, n] : [n, k]; return /\p{L}{3,}$/u.test(b) && a.startsWith(b) && /^[a-z]/.test(a.slice(b.length)) && lab(k) === lab(n); }) : [];
  return hit.length === 1 ? hit[0] : null;
}
export const gradeOfName = (name: string, grades: { name: string; grade: number | null }[]): number | null => classOfName(name, grades.map((g) => ({ ...g, id: g.name })))?.grade ?? null;

/** What they typed for their school, as its D2L address: "TCU", or the address itself. null: neither. */
export function schoolUrl(raw: string): string | null {
  const t = raw.trim(), s = SCHOOLS.find((x) => x.d2l && (low(x.name) === low(t) || x.id === low(t)));
  if (s) return s.d2l!;
  return /^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/:?#]\S*)?$/i.test(t) ? (/^https?:\/\//i.test(t) ? t : `https://${t}`) : null;
}
/** Is this calendar link the school's own? It goes when the school is turned off. */
export function feedOfPortal(feed: string, portal: string): boolean {
  const host = (u: string) => { try { return new URL(/^\w+:\/\//.test(u) ? u.replace(/^webcal:/i, "https:") : `https://${u}`).host.toLowerCase(); } catch { return ""; } };
  return !!host(feed) && host(feed) === host(portal);
}

/** Why the due dates can't be read, or "". Never mixed with a count: "all caught up" is not said when nobody could look. */
export const dueTrouble = (err: string | null): string =>
  err === "signin" ? "Your D2L sign-in ran out. Sign in to D2L in Chrome and I'll pick it up." : err === "setup" ? "Connect your school's D2L and I'll keep track of everything due." : err ? "I couldn't reach D2L just now." : "";
/** The line under the greeting. `n`: due in seven days; `first`: when the first one is. */
export function dueLine(d: { err: string | null; loaded: boolean; pending: number; n: number; first: string }): string {
  const bad = dueTrouble(d.err), some = `${d.n} thing${d.n > 1 ? "s" : ""} due this week`;
  if (bad) return d.err === "offline" && d.n ? `${some}, last I saw. ${bad}` : bad;
  if (!d.loaded) return "Checking D2L…";
  if (d.pending > 0) return d.n ? `Here's what I've found due this week so far. I'm still checking ${d.pending} more.` : `I'm still checking ${d.pending} of your due dates in D2L…`;
  return d.n ? `${some}.${d.first ? ` The first one is ${d.first}.` : ""}` : "Nothing due this week. You're all caught up.";
}
/** The exam to get ready for tonight: still to come, and in the next 36 hours. */
export const examSoon = <T extends { kind?: string; due_iso?: string }>(week: T[], now: number): T | undefined =>
  week.find((d) => { const left = d.kind === "exam" && d.due_iso ? Date.parse(d.due_iso) - now : 0; return left > 0 && left < 36 * 3600e3; });

/** In a chat with files: is this line for Milo himself (the screen, the lecture, a reminder, what's due), and not about a file? */
export function notAboutFiles(raw: string, /** a file is in the box, about to go along: a due date, a grade or a hand-in is asked of that */ along = false): boolean {
  const t = raw.toLowerCase().replace(/[’‘]/g, "'").replace(/^(?:hey |ok(?:ay)? |hi )?milo\b[\s,.!?:-]*/, "").replace(/^(?:please |can you |could you |will you )+/, "").replace(/[\s.!?]+$/, "").trim();
  return (
    !!controlWords(raw) ||
    /^(?:stop|stop (?:it|that|him)|undo that|report a bug|send feedback|let me pick an area|pick an area)$/.test(t) ||
    /^(?:look at|check|read|what's on) my screen\b/.test(t) ||
    /^(?:summari[sz]e|cite|explain|quiz me on) (?:this|the) (?:web ?)?page$/.test(t) ||
    /^(?:listen to|record) (?:my |this |the )?(?:lecture|class)\b|^class is over$/.test(t) ||
    /^lock (?:me )?in\b/.test(t) ||
    /^(?:fix|plan) my week$/.test(t) ||
    (!along && /^(?:what's|what is) (?:next|due)(?: (?:today|tomorrow|this week|next week))?$/.test(t)) ||
    /^remind me (?:to|at|in|on|about|tomorrow|tonight)\b/.test(t) ||
    /^help me connect my school/.test(t) ||
    (!along && /^(?:when's|when is) my (?:next )?(?:exam|quiz|test|midterm|final|class|assignment)\b(?!.* (?:in|on|from|to) (?:this|the) (?:file|syllabus|pdf|page|slides?)\b|.*\baccording to\b)/.test(t)) ||
    (!along && /^(?:did i|have i) (?:turn(?:ed)?|hand(?:ed)?|submit(?:ted)?)\b(?!.*\b(?:rubric|prompt|instructions|enough)\b)/.test(t)) ||
    /^open (?:my |up )?(?:d2l|canvas|chrome|safari|gmail|google (?:docs|drive|calendar)|spotify)$/.test(t) ||
    /^(?:start|set) a (?:\d+ minute )?timer\b/.test(t) ||
    // (his grades, his mail and his calendar, unless the line points at the file)
    (!along && !/\b(?:this|file|pdf|syllabus|document|attached|slides?|it says)\b/.test(t) && (!!parseGradeNow(t) || !!parseForecast(t) || ["draft", "mail", "calendar", "event"].includes(parseGoogle(t)?.do ?? "")))
  );
}

/** "New chat" and Home clear the steps on show, unless he is still in the middle of them. */
export const stepsAfterLeaving = <T extends { state: "done" | "doing"; at: number; wait?: true }>(l: T[], out: boolean, now: number): T[] => {
  const real = l.filter((x) => !x.wait);
  return out || real.some((x) => x.state === "doing" && now - x.at < 5 * 60_000) ? real : [];
};

/** What the talk box says. Never "listening" when the mic isn't on. `mic`: what Milo says his mic is doing ("" is off). */
export function talkWords(d: { paused: boolean; mic: string; opening: boolean; last?: { who: "you" | "milo"; text: string } }): { text: string; label: string } {
  if (d.paused) return { text: "Milo is paused, so he can't hear you.", label: "Paused" };
  const on = d.mic === "talk" || d.mic === "handsfree";
  if (d.last) return { text: d.last.who === "you" ? `“${d.last.text}”` : d.last.text, label: d.last.who === "milo" ? "Milo" : on ? "Listening" : "Thinking" };
  if (on) return { text: "Milo is listening. Just talk.", label: "Listening" };
  return d.opening ? { text: "Turning the mic on.", label: "One second" } : { text: "I'm not listening right now. Press Talk again when you're ready.", label: "Not listening" };
}

/** What Deploy sends: the words in the box, unless they pressed an assignment while those words were already there. */
export const deployWords = (draft: string, had: string | null): string => (had !== null && draft === had ? "" : draft.trim());
