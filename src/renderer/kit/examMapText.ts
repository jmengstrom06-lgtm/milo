// The words on the Exam Map card (ExamMapCard.tsx), pure: days left, the date line, where a topic was said, which address
// a file may open. Names, titles and quotes come from other people: they are only ever text.
import { unitsLabel } from "../../main/classGuide";
import type { ExamMap, MapTopic } from "../../main/examMap";

type Exam = NonNullable<ExamMap["exam"]>;
const DAY = 86400e3;
const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const up = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

/** "today", "tomorrow", "in 9 days": days on the calendar, not 24 hour spans. "" when it is over. */
export function daysLeft(date: string, now: number): string {
  const n = Math.round((dayStart(Date.parse(date)) - dayStart(now)) / DAY);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n > 1 ? `in ${n} days` : "";
}
/** "Tue, Jan 1 at 9:30 AM · 20% of your grade · Chapters 5 to 8": only what is known. A day someone wrote down has no
 *  time, so none is shown. */
export function dateLine(exam: Exam): string {
  const d = exam.date ? new Date(exam.date) : null;
  const day = d?.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const time = d && (exam.dateFrom === "calendar" || exam.dateFrom === "quiz") ? ` at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ")}` : "";
  const units = exam.label || unitsLabel(exam.unitWord, exam.units);
  return [day && `${day}${time}`, exam.weight !== null && `${exam.weight}% of your grade`, units && up(units), exam.cumulative && "Cumulative"].filter(Boolean).join(" · ");
}
/** Made more than 30 minutes ago: look again when the card opens. */
export const mapIsOld = (at: number, now: number): boolean => now - at > 30 * 60e3 || at > now;
/** "earlier today", "yesterday", "Monday", "Feb 22". */
export function lastCheck(at: number, now: number): string {
  const n = Math.round((dayStart(now) - dayStart(at)) / DAY);
  return n <= 0 ? "earlier today" : n === 1 ? "yesterday" : new Date(at).toLocaleDateString("en-US", n < 7 ? { weekday: "long" } : { month: "short", day: "numeric" });
}

const short = (s: string, n: number) => ((q) => (q.length > n ? `${q.slice(0, n - 2).replace(/[\s,;:(]*\s\S*$/, "")}...` : q))(s.replace(/\s+/g, " ").trim());
const FROM = { syllabus: "Your syllabus", quiz: "The quiz in D2L", calendar: "Your D2L calendar", announcement: "An announcement", file: "Your class files", student: "You" };
/** Where a topic was said, in the source's own words (shown on hover). */
export function saidLine(t: MapTopic): string {
  const q = short(t.said.quote, 260);
  return q ? `${FROM[t.said.from]}: "${q}"` : FROM[t.said.from];
}
const fromLine = (from: MapTopic["said"]["from"]) => (from === "student" ? "You said" : `From ${FROM[from].slice(0, 1).toLowerCase()}${FROM[from].slice(1)}`);
/** 'From your syllabus: "Exam 2 will be on March 9." Mar 9.': a day that Milo read somewhere, not one of D2L's own. ""
 *  when there is none. `bare`: without the words. */
export function dayLine(m: ExamMap, bare = false): string {
  const e = m.exam;
  if (!e?.date || (e.dateFrom !== "syllabus" && e.dateFrom !== "announcement")) return "";
  return `${fromLine(e.dateFrom)}: ${m.day && !bare ? `"${short(m.day.quote, 140)}" ` : ""}${new Date(e.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`;
}
/** The quiet line under the topics: which words they, and the day, were read from. */
export function sourceLine(m: ExamMap): string {
  if (!m.source || !m.topics.length) return "";
  const quote = `"${short(m.source.quote, 140)}"`;
  // the day and the topics from one line: that line, once
  const one = !!dayLine(m) && m.exam!.dateFrom === m.source.from && (!m.day || m.day.quote === m.source.quote);
  const day = dayLine(m, one);
  return one ? `${day} ${quote}` : day && m.exam!.dateFrom === m.source.from ? `${day} ${quote}` : `${day}${day ? " " : ""}${fromLine(m.source.from)}: ${quote}`;
}
/** "Mentioned in: Week 12, Class agenda": files that only name the topic (what a screen reader hears of them). "" when there is none. */
export const mentionedLine = (t: MapTopic): string => (!t.mentioned?.length ? "" : `${t.covered ? "Also mentioned" : "Mentioned"} in: ${t.mentioned.slice(0, 2).map((f) => f.title).join(", ")}${t.mentioned.length > 2 ? " and more" : ""}`);
/** Who says the line Milo asks about, and that line. */
export const hintLine = (h: { from: MapTopic["said"]["from"]; quote: string }): { who: string; quote: string } => ({ who: `${FROM[h.from]} says:`, quote: short(h.quote, 320) });
/** The address a file opens at: only on the school's own D2L. Null: it doesn't open. */
export function fileLink(url: string, site: string): string | null {
  if (!url || !/^https?:\/\//.test(site)) return null;
  try {
    const u = new URL(url, site);
    return u.origin === new URL(site).origin && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
/** The line under the topics. */
export function gapLine(m: ExamMap, line: string, skipped = 0): string {
  const gaps = m.topics.filter((t) => !t.covered).length;
  if (!gaps && skipped) return m.topics.length ? "The rest have material." : "You skipped every topic.";
  if (!gaps) return m.topics.length === 1 ? "You have material for it." : "You have material for every topic.";
  return `${line} Add a file for ${m.topics.length === 1 ? "it" : gaps === 1 ? "the last one" : m.topics.length === gaps ? "them" : "the rest"}, or skip ${gaps === 1 ? "it" : "them"}.`;
}
/** What the files the student just added did. */
export function addedLine(added: string[], map: ExamMap | null, keys: string[]): string {
  const covers = (map?.topics ?? []).filter((t) => t.files.some((f) => keys.includes(f.key))).map((t) => t.name);
  const what = `Added ${added.length > 3 ? `${added.length} files` : added.join(", ")}.`;
  if (!map?.topics.length) return what;
  const it = added.length > 1 ? "They" : "It";
  if (!covers.length) return `${what} ${it} ${added.length > 1 ? "don't" : "doesn't"} cover any of these topics.`;
  return `${what} ${it} cover${added.length > 1 ? "" : "s"} ${covers.length > 1 ? `${covers.slice(0, -1).join(", ")} and ${covers[covers.length - 1]}` : covers[0]}.`;
}
/** YYYY-MM-DD on this computer's clock (the date box). */
export function dayValue(t: number | string): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
