// Dates and names in plain words, and small things worked out from the student's own data. Pure.
import type { Chat, Due, DueAll, FileRow, Klass } from "@/core";
import type { IconName } from "./Icon";

const DAY = 86400e3;
export const dayStart = (t: number | Date) => new Date(t).setHours(0, 0, 0, 0);
/** How many days from today: 0 today, 1 tomorrow, -1 yesterday. */
export const daysTo = (t: number | string | Date, now = Date.now()) => Math.round((dayStart(new Date(t)) - dayStart(now)) / DAY);
export const clock = (t: number | string) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const longDay = (t: number | string) => new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const short = (t: number | string) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const dayName = (t: number | string, now = Date.now()) => {
  const n = daysTo(t, now);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 1 && n < 7 ? new Date(t).toLocaleDateString("en-US", { weekday: "long" }) : new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
};
/** "Tomorrow, 11:59 PM" */
export const whenDue = (d: Pick<Due, "due" | "allDay">) => (!d.due ? "No date" : d.allDay ? dayName(d.due) : `${dayName(d.due)}, ${clock(d.due)}`);
/** The same inside a sentence: "tomorrow, 11:59 PM" */
export const midDue = (d: Pick<Due, "due" | "allDay">) => whenDue(d).replace(/^(?:Today|Tomorrow|Yesterday|No date)/, (w) => w.toLowerCase());
/** Two facts on one line, whatever the first ends with. */
export const both = (...l: (string | null | undefined | false)[]) => l.filter((x): x is string => !!x).reduce((a, b) => (a ? `${a.replace(/\.$/, "")}, ${b}` : b), "");
export const shortDue = (d: Pick<Due, "due">) => { if (!d.due) return ""; const n = daysTo(d.due); return n < 0 ? "Past due" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? new Date(d.due).toLocaleDateString("en-US", { weekday: "short" }) : short(d.due); };
/** A chat's or a paper's day: "2:14 PM", "Yesterday", "Dec 12". */
export const agoDay = (t: number) => { const n = daysTo(t); return n === 0 ? clock(t) : n === -1 ? "Yesterday" : n > -7 ? new Date(t).toLocaleDateString("en-US", { weekday: "short" }) : short(t); };
export const isPast = (d: Pick<Due, "due" | "allDay">, now = Date.now()) => !!d.due && (d.allDay ? daysTo(d.due, now) < 0 : Date.parse(d.due) < now);
export const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** Past this the school's dates are old, and nothing may sound as if they weren't. */
export const isOld = (read: number, now = Date.now()) => !!read && now - read > 36 * 3600e3;
/** When the school was last read, said as it is. */
export function readLine(d: DueAll, linked: boolean, now = Date.now()): { text: string; old: boolean } | null {
  if (!d.read) return { text: linked ? "Your Mac hasn't read your school's dates yet. Open Aevos there to bring them in." : "Dates from your school come in when Aevos on your Mac reads them. You can also add your own here.", old: false };
  const days = -daysTo(d.read, now), when = now - d.read < 90e3 ? "just now" : days === 0 ? `today at ${clock(d.read)}` : days === 1 ? `yesterday at ${clock(d.read)}` : days < 7 ? `on ${new Date(d.read).toLocaleDateString("en-US", { weekday: "long" })}` : `${days} days ago`;
  return isOld(d.read, now) ? { text: `These dates are from ${days === 1 ? "yesterday" : days < 7 ? new Date(d.read).toLocaleDateString("en-US", { weekday: "long" }) : `${days} days ago`}. Something may have changed. Open Aevos on your Mac to read them again.`, old: true } : { text: `Read from your school ${when}${d.from ? `, by ${d.from}` : ""}.`, old: false };
}
export const open = (l: Due[]) => l.filter((d) => !d.done).sort((a, b) => (a.due ? Date.parse(a.due) : 9e15) - (b.due ? Date.parse(b.due) : 9e15));
/** What comes next: from today on, the nearest first. */
export const nextDue = (l: Due[], most = 3) => open(l).filter((d) => d.due && !isPast(d)).slice(0, most);

export const classOf = (l: Klass[], id: string | null | undefined) => l.find((k) => k.id === id) ?? null;
export const hello = (name: string, h = new Date().getHours()) => `${h < 5 ? "Hey" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}${name ? `, ${name}` : ""}`;
export function byDay<T>(l: T[], at: (x: T) => number): { name: string; list: T[] }[] {
  const out: { name: string; list: T[] }[] = [];
  for (const x of l) {
    const d = -daysTo(at(x)), name = d <= 0 ? "Today" : d === 1 ? "Yesterday" : d < 7 ? "This week" : d < 30 ? "This month" : "Earlier";
    const g = out.find((o) => o.name === name);
    if (g) g.list.push(x);
    else out.push({ name, list: [x] });
  }
  return out;
}
export const fileIcon = (f: Pick<FileRow, "kind" | "title">): IconName => (/pic|image|photo/i.test(f.kind) || /\.(jpe?g|png|heic|webp|gif)$/i.test(f.title) ? "image" : /sheet|xls|csv/i.test(f.kind) ? "grid" : /slide|ppt/i.test(f.kind) ? "slides" : "page");
/** Each file goes with the message it was sent with: the first one of theirs that isn't before it. */
export function filesByMsg(c: Chat | undefined, files: FileRow[]): Map<string, FileRow[]> {
  const out = new Map<string, FileRow[]>(), mine = (c?.messages ?? []).filter((m) => m.role === "user");
  for (const f of files) {
    const m = mine.find((x) => x.at >= f.at - 5000) ?? mine.at(-1), k = m?.id ?? "";
    out.set(k, [...(out.get(k) ?? []), f]);
  }
  return out;
}
/** "A) ... B) ..." at the end of a question: answers to pick from. */
export function choicesIn(prompt: string): { ask: string; picks: { k: string; t: string }[] } {
  const m = [...prompt.matchAll(/(?:^|\s)\(?([A-E])[).:]\s+([^]*?)(?=(?:\s\(?[A-E][).:]\s)|$)/g)];
  return m.length > 1 && m[0][1] === "A" ? { ask: prompt.slice(0, m[0].index).trim(), picks: m.map((x) => ({ k: x[1], t: x[2].trim() })) } : { ask: prompt, picks: [] };
}
/** What stands in the message box of a class: its name when that fits on one line. */
export const askAbout = (name: string) => (name.length < 20 ? `Ask about ${name}` : "Ask about this class");
