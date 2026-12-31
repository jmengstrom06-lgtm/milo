// What the student reads about this month's AI and about big jobs, in one place: the Mac's main process, its windows and the phone all
// take their words from here. Pure: no disk, no Electron. Never dollars.
import { monthDay, resetsAt } from "./limitWords";

export type Level = "ok" | "warn" | "small" | "paused";
/** Everyday questions outside the month: there is room, today's is used up, this month's is, or there are none (a guest). */
export type Everyday = "on" | "day" | "out" | "none";
/** The kinds of big jobs the server knows (docs/jobs-and-budgets.md). */
export const JOB_KINDS = ["homework", "fill", "paper", "long_paper", "study_set", "practice_exam", "study_guide", "reading", "book", "deck", "research", "mac_job", "other"] as const;
export type JobKind = (typeof JOB_KINDS)[number];
/** About how many of each kind, of the usual size, could still be done one after the other. */
export type Left = Partial<Record<JobKind, number>>;
export type Month = { percent: number; level: Level; /** the day it starts again: 2027-01-01 */ resets: string; /** not there: the server doesn't know them */ everyday?: Everyday; /** not there: an older server */ left?: Left };

export const LEVELS: Level[] = ["ok", "warn", "small", "paused"];
const EVERYDAY: unknown[] = ["on", "day", "out", "none"];
/** From the server's header (and its second one), or from /usage. null: not said (an older server), or not readable. */
export function readMonth(v: unknown, every?: unknown): Month | null {
  const h = typeof v === "string" ? v.match(/^percent=(\d{1,3}); level=(\w+); resets=(\S+)$/) : null;
  const m = (h ? { percent: Number(h[1]), level: h[2], resets: h[3] } : v) as Partial<Month> | null;
  if (!m || typeof m !== "object" || typeof m.percent !== "number" || !(m.percent >= 0 && m.percent <= 100)) return null;
  if (!LEVELS.includes(m.level as Level) || typeof m.resets !== "string" || !/^\d{4}-\d\d-\d\d$/.test(m.resets) || Number.isNaN(Date.parse(m.resets))) return null;
  const e = h ? every : m.everyday;
  return { percent: Math.floor(m.percent), level: m.level as Level, resets: m.resets, ...(EVERYDAY.includes(e) ? { everyday: e as Everyday } : {}) };
}
/** `left` of /usage. null: not there, or not readable. */
export function readLeft(v: unknown): Left | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const l = Object.fromEntries(JOB_KINDS.flatMap((k) => { const n = (v as Record<string, unknown>)[k]; return typeof n === "number" && n >= 0 && Number.isFinite(n) ? [[k, Math.floor(n)]] : []; })) as Left;
  return Object.keys(l).length ? l : null;
}

const CALLED: Record<Exclude<JobKind, "other" | "fill">, [one: string, more: string]> = {
  homework: ["homework set", "homework sets"], paper: ["paper", "papers"], long_paper: ["long paper", "long papers"], study_set: ["study set", "study sets"],
  practice_exam: ["practice test", "practice tests"], study_guide: ["study guide", "study guides"], reading: ["long reading", "long readings"], book: ["whole book", "whole books"],
  deck: ["slide deck", "slide decks"], research: ["research report", "research reports"], mac_job: ["job on your Mac", "jobs on your Mac"],
};
const some = (l: Left, k: Exclude<JobKind, "other" | "fill">) => (l[k] ? `${l[k]} ${CALLED[k][l[k] === 1 ? 0 : 1]}` : "");
/** What is left, in work: "about 12 homework sets or 3 papers". ("or": each count is all of the room.) "" when it isn't known, or nothing big fits. */
export function leftWords(l: Left | undefined): string {
  const w = l ? [some(l, "homework"), some(l, "paper")].filter(Boolean) : [];
  return w.length ? `about ${w.join(" or ")}` : "";
}
/** The same as a line of its own, for Settings. */
export const leftLine = (m: Month): string => { const w = m.level === "paused" ? "" : leftWords(m.left); return w && `Room for ${w}.`; };
const NOTHING_BIG = "There isn't enough left for a whole homework or a paper.";
/** The one quiet line for each step. */
export function monthLine(m: Month): string {
  if (m.level === "paused") {
    if (m.everyday === "on") return `You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again ${monthDay(m.resets)}.`;
    if (m.everyday === "day") return `You've used this month's AI for big jobs, and today's quick questions too. Quick questions start again at ${resetsAt()}. Everything else starts again ${monthDay(m.resets)}.`;
    return `You've used all of this month's AI. It starts again ${monthDay(m.resets)}.`;
  }
  const left = leftWords(m.left);
  // (a big job always runs on the model it asks for, also past 90%: docs/jobs-and-budgets.md. An older server, which counts no jobs, makes every
  // one smaller)
  const small = !m.left ? `I'm using my quicker brain until ${monthDay(m.resets)}.` : left ? `Big jobs still get my best brain. Quick questions get my faster one until ${monthDay(m.resets)}.` : `${NOTHING_BIG} Quick questions still work, with my faster brain, until ${monthDay(m.resets)}.`;
  return `You've used ${m.percent}% of this month's AI.${left ? ` That leaves ${left}.` : ""} ${m.level === "small" ? small : `It starts again ${monthDay(m.resets)}.`}`;
}

/** The usual size of each kind, as the server counts it when nobody says one (docs/jobs-and-budgets.md). */
const USUAL: Partial<Record<JobKind, number>> = { homework: 15, paper: 5, long_paper: 20, study_set: 12, practice_exam: 20, reading: 40, book: 300, deck: 10 };
/** How many times the usual one the server keeps free for the last of each kind (its `room` by its `usual`; tests/monthWords.test.ts holds them together). */
export const LAST: Partial<Record<JobKind, number>> = { homework: 3.1, paper: 2, long_paper: 1.4, study_set: 2.9, practice_exam: 2.7, study_guide: 3.1, reading: 2.4, book: 2.1, deck: 3.9, research: 1.9, mac_job: 3.3 };
/** What a big job of the usual size takes, said before it starts. The server tells how many still fit, never what one costs, so this is
 *  worked out: what is left, shared by how many fit, with what is kept free for the last one (LAST). With few left that is a rough
 *  guess: then how many there is room for is said instead. "" when nothing honest can be
 *  said: an older server, nothing fits, or this one is much smaller or bigger than usual (`size`, in the kind's own unit). */
export function sizeLine(m: Month | null | undefined, kind: Exclude<JobKind, "other" | "fill">, size = 0): string {
  const n = m?.left?.[kind] ?? 0, usual = USUAL[kind];
  if (!m || m.level === "paused" || !n || (size && usual && (size < usual * 0.4 || size > usual * 1.6))) return "";
  if (n < 5) return `Room for about ${n} more this month.`;
  const p = Math.round((100 - m.percent) / (n - 0.5 + (LAST[kind] ?? 2)));
  return p < 1 ? "Less than 1% of your month." : p < 3 ? `About ${p}% of your month.` : `Big job: about ${p}% of your month.`;
}

/** The same beside several buttons that each start one. */
export const eachLine = (line: string): string => line && `Each one: ${line.replace(/^Big job: /, "").replace(/^[A-Z]/, (c) => c.toLowerCase())}`;

/** The same as the Settings of the phone says it, under the bar. (He is "he" there.) "" when it isn't past 90%. */
export const smallLine = (m: Month): string => (m.level !== "small" ? "" : !m.left ? "He uses his quicker brain until then." : leftWords(m.left) ? "Big jobs still get his best brain. Quick questions get his faster one until then." : `${NOTHING_BIG} Quick questions still work, with his faster brain, until then.`);
/** A job on the Mac that he knew by heart: no AI call at all. */
export const FROM_MEMORY = "Done from memory.";
/** It made no AI call at all. */
export const FREE = "Free, didn't use any of your month.";
/** A big job that failed was given back. */
export const GIVEN_BACK = "That didn't work, so it didn't use any of your month.";
export const PART_BACK = "That didn't work, so part of it is back in your month.";
/** The kind and the size of a paper, in pages as teachers count them. */
export const paperJobOf = (words: number): { kind: "paper" | "long_paper"; pages: number } => { const pages = Math.max(1, Math.ceil(words / 300)); return { kind: pages > 12 ? "long_paper" : "paper", pages }; };
/** Which big job a study set is. null: a small thing, one or two calls (a worked example, a lesson's first part, "3 more like this"). */
export const setKind = (mode: string, count: number): "study_set" | "practice_exam" | null => (count < 5 || mode === "worked" || mode === "learn" ? null : mode === "test" ? "practice_exam" : "study_set");
/** How a feature that reads files first makes its AI part the job, once it knows how many pages go along (undefined: nobody could count them). */
export type AsBig = <T extends { ok: boolean }>(pages: number | undefined, run: () => Promise<T>) => Promise<T | { ok: false; text: string }>;
export const noJob: AsBig = (_pages, run) => run();
/** What a study set is made of, in the student's words. */
export const setOf = (mode: string): string => (mode === "cards" ? "flashcards" : "questions");
/** One line after another, each with its end. */
export const andSay = (a: string, b: string): string => (!b || a.includes(b) ? a : !a.trim() ? b : `${a.trimEnd()}${/[.!?”"]$/.test(a.trimEnd()) ? "" : "."} ${b}`);

/** The server has no room for what comes after what he has done already: its words without the offer, and for the rest. */
export const forTheRest = (text: string): string => text.replace(/ There is (?:enough|room) for [^.]*\./, "").replace("for all of that", "for all of the rest");
/** What would fit right now, as he offers it. "" for what can't be made smaller by asking (a study guide, a job on the Mac). */
export function fitWords(kind: JobKind, n: number | undefined, called = "questions"): string {
  if (!n || n < 1) return "";
  if (kind === "homework" || kind === "fill") return n === 1 ? "the first problem" : `the first ${n} problems`;
  if (kind === "paper" || kind === "long_paper") return `a ${n} page paper`;
  if (kind === "deck") return n < 3 ? "" : `${n} slides`;
  if (kind === "study_set" || kind === "practice_exam") return n === 1 ? "" : `${n} ${kind === "study_set" ? called : "questions"}`;
  return "";
}
