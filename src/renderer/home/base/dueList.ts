// One list of what is due in Aevos: what this Mac just read from the school, the dates the student typed, without what they ticked
// off. When this Mac has no school connected, what another of their Macs read. Pure (tests/dueList.test.ts).
import { dueKey } from "../../../main/dueSync";
import type { DueRow, DueSaid } from "../../../main/dueStore";

export type Due = { title: string; course: string; due: string; due_iso?: string; kind?: string; /** its own name: to tick it off, change it or delete it */ key?: string; /** the student typed it */ typed?: boolean; allDay?: boolean; classId?: string | null };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const row = (x: DueRow): Due => ({ title: x.title, course: x.course, due: x.due, due_iso: x.due_iso, kind: x.kind, key: x.key, typed: x.typed, allDay: x.allDay, classId: x.classId });
/** `live`: what this Mac read (null: nothing yet, or it couldn't). `err`: why it couldn't. What comes back is the list to show and
 *  what still has to be said about it: never "nothing due" on dates nobody could read. */
export function dueNow(live: Due[] | null, err: string | null, said: DueSaid | null, now: number): { due: Due[] | null; err: string | null } {
  const mine = (said?.rows ?? []).filter((x) => x.typed && !x.done), ticked = new Set(said?.ticked ?? []);
  const account = !live && err === "setup" && said && said.how !== "none" ? said.rows.filter((x) => !x.typed && !x.done) : null; // (their other Mac reads the school)
  const school = live ? live.map((d) => ({ ...d, key: d.key ?? dueKey(d.course, d.title, d.due_iso) })).filter((d) => !ticked.has(d.key)) : account?.map(row) ?? null;
  // (the same thing typed and read: once, as the school says it)
  const own = mine.filter((m) => !school?.some((s) => plain(s.title) === plain(m.title) && plain(s.course) === plain(m.course) && !!m.course && s.due_iso && Math.abs(Date.parse(s.due_iso) - m.dueAt) < 86400e3)).map(row);
  const soon = own.some((d) => Date.parse(d.due_iso!) > now - 6 * 3600e3 && Date.parse(d.due_iso!) < now + 7 * 86400e3);
  if (!school && !own.length) return { due: null, err };
  return { due: [...(school ?? []), ...own], err: err !== "setup" ? err : account ? (said!.how === "old" ? "old" : null) : soon ? null : err };
}
/** What they picked in the form, as a moment here. No time: the end of that day. null: no day. */
export function momentOf(day: string, time: string): { due: string; allDay: boolean } | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!d) return null;
  const at = new Date(+d[1], +d[2] - 1, +d[3], t ? +t[1] : 23, t ? +t[2] : 59);
  return Number.isFinite(at.getTime()) && at.getDate() === +d[3] ? { due: at.toISOString(), allDay: !t } : null;
}
/** What kind of thing its name says it is: a test is never "do it for me" without asking (onlyTeach). */
export const kindOfTitle = (t: string): string => (/\b(final exam|midterm|exam|test|final)\b/i.test(t) ? "exam" : /\bquiz/i.test(t) ? "quiz" : /\b(discussion|post|reply)\b/i.test(t) ? "discussion" : "assignment");
