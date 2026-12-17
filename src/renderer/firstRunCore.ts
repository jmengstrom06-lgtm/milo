// The first run's words and choices, kept pure so they're tested. Every Milo line is 15 words or fewer.
import { SCHOOLS, type School } from "./schools";

export type DueItem = { title: string; course: string; due: string; due_iso?: string; kind?: string; done?: boolean };
export type Grade = { name: string; grade: number | null };

export const setupDone = () => {
  try {
    return localStorage.getItem("milo.onboarded") === "1";
  } catch {
    return true;
  }
};

export const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Schools that match what they typed. TCU first while the pilot is at TCU. (pure) */
export function schoolMatches(q: string, list: School[] = SCHOOLS, max = 6): School[] {
  const t = q.toLowerCase().replace(/[^a-z0-9& ]/g, "").trim();
  if (!t) return list.slice(0, max);
  const hit = (s: School) => {
    const n = s.name.toLowerCase();
    if (n === t || s.id === t) return 0;
    if (n.startsWith(t) || s.id.startsWith(t)) return 1;
    if (n.split(/\s+/).some((w) => w.startsWith(t))) return 2;
    if (n.includes(t)) return 3;
    // initials: "ut" for UT Austin, "tamu", "osu"
    const init = n.split(/[\s&]+/).map((w) => w[0]).join("");
    return init.startsWith(t) ? 4 : 9;
  };
  return list
    .map((s, i) => ({ s, h: hit(s), i }))
    .filter((x) => x.h < 9)
    .sort((a, b) => a.h - b.h || a.i - b.i)
    .slice(0, max)
    .map((x) => x.s);
}

const ms = (x: DueItem) => (x.due_iso ? Date.parse(x.due_iso) : NaN);

/** What's due from a few hours ago through the next 7 days, soonest first, plus anything past due that is not turned
 *  in: a missed deadline is never dropped. (pure) */
export function weekOf(items: DueItem[], now = Date.now()): DueItem[] {
  return items
    .filter((x) => {
      const t = ms(x);
      return !isNaN(t) && ((t > now - 6 * 3600e3 && t < now + 7 * 86400e3) || isLate(x, now));
    })
    .sort((a, b) => ms(a) - ms(b));
}

/** Past due (more than a few hours) and D2L read it as not turned in (done === false; unknown is not listed). (pure) */
export function isLate(x: DueItem, now = Date.now()): boolean {
  const t = ms(x);
  return !isNaN(t) && t <= now - 6 * 3600e3 && x.done === false && x.kind !== "closes";
}

/** Past due (more than a few hours) with no status read at all (`done` missing): D2L never said it was turned in, so
 *  the week is not known to be clear. A "closes" item never counts. weekOf still drops it. (pure) */
export function hasUnknownLate(items: DueItem[], now = Date.now()): boolean {
  return items.some((x) => {
    const t = ms(x);
    return !isNaN(t) && t <= now - 6 * 3600e3 && typeof x.done !== "boolean" && x.kind !== "closes";
  });
}

/** The count line: "due" only when something in it is really due; a list of closing items only says "closing". (pure) */
export function countLine(items: DueItem[]): string {
  const n = items.length;
  if (items.every((x) => x.kind === "closes")) return n === 1 ? "You've got one thing closing this week." : `You've got ${num(n)} things closing this week.`;
  return LINES.due(n);
}

/** Their best grade, only if it's worth celebrating (an A). A bad grade is never said out loud. (pure) */
export function goodGrade(grades: Grade[]): { name: string; pct: number } | null {
  const ok = grades
    .filter((g) => typeof g.grade === "number" && isFinite(g.grade) && g.grade >= 90 && g.grade <= 110)
    .sort((a, b) => (b.grade as number) - (a.grade as number));
  return ok[0] ? { name: ok[0].name, pct: Math.round(ok[0].grade as number) } : null;
}

/** "today", "tomorrow", "Friday", or "Dec 12". (pure) */
export function dayWord(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "soon";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "soon";
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date(now))) / 86400e3);
  if (diff <= 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff < 7) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** A title Milo can say: no codes, brackets or "Due" tails, at most 5 words, with the class when it's generic. (pure) */
export function sayTitle(title: string, course = ""): string {
  let t = title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b[A-Z]{3,5}[- ]?\d{4,5}\b/g, " ")
    .replace(/\s*[-–:]\s*(due|submission|dropbox|assignment folder)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) t = title.trim();
  const generic = words(t) <= 3 && /^(assignment|homework|hw|quiz|journal|discussion|essay|paper|lab|project|reflection|exam|test|problem set|worksheet|reading|chapter|module|week)\b/i.test(t);
  if (generic && course && words(course) <= 2) t = `${course} ${t}`;
  const w = t.split(" ");
  return w.length > 5 ? w.slice(0, 5).join(" ") : t;
}

const num = (n: number) => (["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n));

export const LINES = {
  hello: "Hey! I'm Milo. I help with school. What should I call you?",
  school: (name: string) => `Nice to meet you, ${name}. Where do you go to school?`,
  repping: (school: string) => `There. Now I'm repping ${school}.`,
  unsupported: "I don't know your school's system yet. I'll still help with homework on your screen.",
  connect: "Sign in to D2L once, and I'll handle the rest.",
  already: "You're already signed in. Let me read your classes.",
  reading: "Reading your classes…",
  slow: "D2L is slow today. Almost there…",
  classes: (n: number) => (n === 1 ? "Got it. You're in one class." : `Got it. You're in ${num(n)} classes.`),
  due: (n: number) => (n === 1 ? "You've got one thing due this week." : `You've got ${num(n)} things due this week.`),
  grade: (pct: number, course: string) => `And a ${pct}% in ${course}. Nice.`,
  offer: (title: string, day: string, closes = false) => `Your ${title} ${closes ? "closes" : "is due"} ${day}. Want me to start it?`,
  pastDue: "PAST DUE",
  dueHead: "DUE THIS WEEK",
  closingHead: "CLOSING THIS WEEK",
  late: (title: string) => `Your ${title} is past due.`,
  offerLate: (title: string) => `Your ${title} is past due. Want me to start it?`,
  clear: "You're all caught up. Want a plan for next week?",
  /** D2L's due list wasn't whole (it failed, or some items' status couldn't be read): never a count, never "caught up". */
  dueSoFar: "Here's what I've found due this week so far.",
  notWhole: "I couldn't read all your due dates yet. Ask me what's due in a minute.",
  failed: "No worries, we can do that later.",
  failed2: "Got homework open right now? I can help with it.",
  later: "No problem. Just say Milo, or press Cmd Shift Space.",
};

/** A course name short enough to say. (pure) */
export function sayCourse(short: string): string {
  const w = short.split(/\s+/);
  return w.length > 3 ? w.slice(0, 3).join(" ") : short;
}
