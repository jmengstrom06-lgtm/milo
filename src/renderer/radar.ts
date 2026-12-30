// Deadline radar: remembers every assignment Milo has seen in D2L, notices what's NEW and what MOVED,
// and decides when to warn (3 days out, the day before, the morning of). Pure logic: no React, no I/O.
// Its date windows ("tomorrow" = the next calendar day only) are the class store's (src/main/lms/when.ts).

import { dayOffset, dueText, inWindow, PAST_SHOWN, SAME_ITEM_MS, stillShown, windowForDays, windowOf } from "../main/lms/when";
import { deptCodesOf } from "../main/classResolve";

export type Warn = "new" | "moved" | "d3" | "d1" | "today";
/** `checked`: this scan read the class's turn-in status just now; then `done` is what D2L said (missing = D2L
 *  didn't say). Without `checked`, nothing is known about turn-in from this scan. */
export type ScanItem = { title: string; course: string; due: string; due_iso?: string; kind?: string; done?: boolean; checked?: boolean; code?: string; noTurnIn?: boolean; quiz?: boolean; url?: string };
/** A remembered turn-in status is trusted this long after D2L confirmed it; after that it's unknown again. */
export const DONE_TRUSTED_MS = 30 * 60e3;
export type RadarItem = {
  id: string;
  title: string;
  course: string;
  due: string;
  dueAt: number | null;
  kind: string;
  firstSeen: number;
  lastSeen: number;
  prevDue?: string; // what it said before it moved
  movedAt?: number;
  warned: Partial<Record<Warn, number>>;
  /** Turned in / posted, as D2L last said (true / false; missing = it didn't say). Only trusted until
   *  doneAt + DONE_TRUSTED_MS: read it through doneNow(). */
  done?: boolean;
  /** When D2L last confirmed `done`. */
  doneAt?: number;
  /** Each source that lists it ("d2l", "feed") and when it last did. A source that stops listing it removes itself;
   *  the item is dropped only when no source lists it any more. */
  sources?: Record<string, number>;
  /** D2L lists it, but its turn-in status was still being read when the last scan answered (a quick voice ask): when
   *  that was. Until a scan lists it again it is never listed, counted or warned about (nothing is stated as due
   *  without its status). */
  unsure?: number;
  /** Already in D2L when Milo first saw it (the first scan, an item that only now came into the scanned range, or the
   *  first scan of a radar saved before `covered` existed): never news, on the card or out loud. */
  seeded?: true;
  /** Really added in D2L since an earlier scan (not `seeded`): set when it first came in. With `seeded`, it says
   *  outright whether the card's NEW badge applies, so a "new" alert at the very ms it came in never hides it. Items
   *  saved before this existed have neither, and fall back to the old rule (warned "new" the moment it was seen). */
  added?: true;
  /** D2L's own course code ("ACCT20353-030"), once D2L itself listed it: a calendar copy that names its class by a
   *  code ("ACCT 20353") is matched against it exactly (subject + number). */
  code?: string;
  /** D2L's own class id, from the item's D2L calendar link (".../d2l/le/calendar/220101/event/..."): two items with
   *  different ones are never the same item (two classes' "Quiz 1" in a feed with no LOCATION). */
  ou?: string;
  /** An instructor's calendar entry that names work ("Exam 2 (in class)", parseIcs noTurnIn): nothing to turn in, and
   *  D2L's due list never lists it. With a portal: on the card and in its own "Also on your calendar" line, never
   *  counted, warned about, nudged, "couldn't check", past due or started. */
  noTurnIn?: true;
  /** D2L itself says it is a quiz, whatever its name (the kind is often only read from the title) */
  quiz?: true;
};
/** `turnedIn`: what D2L said is turned in (posted in, taken), by keyOf, with its due time and when D2L last said so.
 *  Saved with the radar, so after a restart a scan that couldn't read turn-in status never brings one back as due or
 *  new. A scan that reads it as not turned in (a submission taken back) clears it. */
export type Radar = { items: RadarItem[]; scans: number; lastScan: number; turnedIn?: Record<string, TurnedInMark>; covered?: Record<string, { from: number; to: number }> };
/** One item D2L said is turned in: its due time, when D2L said so, and (since round 6) its title and class, so the same
 *  item from another source (a feed that spells the class differently) is matched the way the radar matches items. */
export type TurnedInMark = { dueAt: number | null; at: number; title?: string; course?: string; code?: string; /** the student ticked it off themselves: gone again when they take that back */ ticked?: true };
/** What a scan's source says it covers: the date range it lists in full, the items in it D2L said are turned in, and
 *  (`checking`) the items in it whose status was still being read: kept, never listed, never news. */
export type Covers = { from: number; to: number; turnedIn?: { title: string; course: string; due_iso?: string; code?: string; ticked?: true }[]; checking?: { title: string; course: string; due_iso?: string; code?: string }[] };
export type Alert = { item: RadarItem; why: Warn[] };

export const emptyRadar = (): Radar => ({ items: [], scans: 0, lastScan: 0 });
/** D2L (or the calendar link) was turned off: what only it listed goes, and with D2L what it said about turning in. (pure) */
export function withoutSource(r: Radar, source: "d2l" | "feed"): Radar {
  const items = r.items.flatMap((x) => {
    if (!x.sources) return source === "d2l" ? [] : [x]; // (read off a D2L page)
    const { [source]: _gone, ...sources } = x.sources;
    return Object.keys(sources).length ? [{ ...x, sources }] : [];
  });
  return source === "d2l" ? { items, scans: 0, lastScan: 0 } : { ...r, items };
}
/** The student typed this date in (dueStore.ts): as sure as what D2L lists. */
export const typed = (x: Pick<RadarItem, "sources">) => x.sources?.typed != null;
const listed = (x: Pick<RadarItem, "sources">) => x.sources?.d2l != null || typed(x);
export type TypedDue = { key: string; title: string; course: string; due: string; due_iso: string; kind: string };
/** The dates they typed, as they are now, and what they ticked off from the school, put into what Milo watches: one that was
 *  deleted or ticked goes, a new one is never "new in D2L". The time D2L was last read stays what it was. (pure) */
export function withMine(r: Radar, mine: TypedDue[], ticked: string[], now: number): Radar {
  const had = r.items.some(typed), marks = { ...r.turnedIn };
  let changed = false;
  for (const k of ticked) if (!marks[k]) (marks[k] = { dueAt: r.items.find((x) => x.id === k)?.dueAt ?? null, at: now, ticked: true }), (changed = true);
  for (const [k, m] of Object.entries(marks)) if (m.ticked && !ticked.includes(k)) delete marks[k], (changed = true);
  if (!mine.length && !had && !changed) return r;
  const { turnedIn: _was, ...rest } = r, base: Radar = { ...rest, ...(Object.keys(marks).length ? { turnedIn: marks } : {}) };
  // (each by its own name first: one they moved to another day keeps what was said about it)
  const merged = mergeScan(base, mine.map((m) => ({ title: m.title, course: m.course, due: m.due, due_iso: m.due_iso, kind: m.kind })), now, { via: "typed" });
  const items = merged.items.flatMap((x) => {
    if (x.sources?.typed == null) return [x];
    if (x.sources.typed === now) return [{ ...x, warned: { ...x.warned, new: x.warned.new ?? now } }];
    const { typed: _gone, ...sources } = x.sources;
    return Object.keys(sources).length ? [{ ...x, sources }] : [];
  });
  return { ...merged, items, scans: r.scans, lastScan: r.lastScan };
}
const HOUR = 3600e3;
const DAY = 24 * HOUR;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const keyOf = (course: string, title: string, dueIso?: string) => `${norm(course)}|${norm(title)}${dueIso ? `@${dueIso.slice(0, 10)}` : ""}`;

/** "2026-11-21T23:59" (local time) -> ms. */
export function parseDue(iso?: string): number | null {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59);
  return isNaN(d.getTime()) ? null : d.getTime();
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** Calendar days from today to the due date (0 = today, 1 = tomorrow), in the Mac's zone, by the class store's
 *  one rule (lms/when.ts dayOffset): due at exactly 12:00 AM belongs to the night before. */
export const daysUntil = (dueAt: number, now: number, tz = localZone()) => dayOffset(dueAt, now, tz);

/** Words D2L adds to a title that never make it another assignment ("Homework 5 Submission", "(Due Nov 3)"). */
const TITLE_NOISE = /^(due|submission|submissions|submit|dropbox|folder)$/;
const titleWords = (t: string) => norm(t.replace(/\(\s*due\b[^)]*\)/gi, " ")).split(" ").filter((w) => w && !TITLE_NOISE.test(w));
const sameSet = (A: Set<string>, B: Set<string>) => A.size === B.size && [...A].every((w) => B.has(w));
/** Two titles are the same assignment: the same words (D2L sometimes adds "(Due …)", "Submission"), or one is the
 *  other plus a subtitle ("Homework 6" = "Homework 6: Inventory and Cash"), or they share most of their words. Every
 *  word counts, one letter or a number too: "Quiz 1" is never "Quiz 2", and "Homework 6 (late)" is never
 *  "Homework 6". (pure) */
function similar(a: string, b: string) {
  const A = new Set(titleWords(a));
  const B = new Set(titleWords(b));
  if (!A.size || !B.size) return false;
  // different numbers: different assignments
  const nums = (S: Set<string>) => new Set([...S].filter((w) => /^\d+$/.test(w)));
  if (!sameSet(nums(A), nums(B))) return false;
  if (sameSet(A, B)) return true;
  // the same title with a subtitle after ":" or " - " on one side
  const head = (t: string) => new Set(titleWords(t.split(/\s*:\s|\s+[-–]\s+/)[0]));
  if (sameSet(head(a), B) || sameSet(head(b), A)) return true;
  let both = 0;
  A.forEach((w) => B.has(w) && both++);
  return both / Math.max(A.size, B.size) >= 0.75;
}

/** A class name as words: no professor or note in brackets ("(Ledgerman)", "(Lab)"), no term ("Fall 2026"), no
 *  little words; its section numbers ("010", "060/065") apart, and the rest of its numbers (a course code's
 *  "10003") dropped. */
function courseParts(x: string): { words: string[]; sections: Set<string> } {
  const t = x.replace(/\([^)]*\)/g, " ").replace(/&/g, " and ");
  const all = norm(t).split(" ").filter(Boolean);
  const sections = new Set(all.filter((w) => /^\d{3}$/.test(w)));
  const words = all.filter((w) => !/^\d+$/.test(w) && !/^(and|of|the|to|in|fall|spring|summer|winter|term|semester)$/.test(w));
  return { words, sections };
}
/** "org" -> "organizational", "bio" -> "biology", "stats" -> "statistical"; a word under 3 letters ("I", "II") only
 *  as itself. */
const wordFits = (w: string, l: string) => {
  if (w === l) return true;
  if (w.length < 3 || l.length < 3) return false;
  let i = 0;
  while (i < w.length && i < l.length && w[i] === l[i]) i++;
  return i >= Math.min(4, w.length, l.length) && i >= 3;
};
/** Two different sections of a course ("Business Statistics 010", "Business Statistics 055 (Lab)"). */
const otherSection = (A: Set<string>, B: Set<string>) => A.size > 0 && B.size > 0 && ![...A].some((n) => B.has(n));
/** Same class, however it was written: "Org Behavior & Strategy" = "Organizational Behavior and Strategy", "Stats" =
 *  "Statistical Analysis", "BIOL 10003" = "Contemporary Issues in Biology". Every word of the shorter name fits its
 *  own word of the longer one, so "Intro to Marketing" is never "Marketing Analytics", "Accounting I" never
 *  "Accounting II", and section 010 never section 055. (pure) */
export function sameCourse(a: string, b: string, codeA?: string, codeB?: string): boolean {
  // D2L's own code, when one side has it: a class written as its code ("MARK 30153") is that code exactly (never
  // MARK40153 by its name's "mark"), and two classes with different codes are never one
  const ka = codeKey(bareCode(a) ? a : codeA);
  const kb = codeKey(bareCode(b) ? b : codeB);
  if ((codeA || codeB) && ka && kb) {
    if (ka.key !== kb.key) return false;
    if (bareCode(a) || bareCode(b)) return true;
  }
  const A = courseParts(a);
  const B = courseParts(b);
  if (otherSection(A.sections, B.sections)) return false;
  if (!A.words.length || !B.words.length) return !A.words.length && !B.words.length;
  if (A.words.join(" ") === B.words.join(" ")) return true;
  const [short, long] = A.words.length <= B.words.length ? [A.words, B.words] : [B.words, A.words];
  const used = new Set<number>();
  return short.every((w) => {
    const i = long.findIndex((l, j) => !used.has(j) && wordFits(w, l));
    if (i < 0) return false;
    used.add(i);
    return true;
  });
}
/** The very same class, for a turned-in mark: the same words one for one (a source that adds the professor or the
 *  section, "Fundamentals of Accounting 030 (Ledgerman)", still fits), never a class whose name only contains it, and
 *  never another section. (pure) */
function sameClass(a: string, b: string, codeA?: string, codeB?: string): boolean {
  const ka = codeKey(codeA);
  const kb = codeKey(codeB);
  if (ka && kb && ka.key !== kb.key) return false;
  const A = courseParts(a);
  const B = courseParts(b);
  if (otherSection(A.sections, B.sections)) return false;
  return A.words.length === B.words.length && A.words.every((w, i) => wordFits(w, B.words[i]));
}
type Ident = { course: string; title: string; dueAt: number | null; code?: string; ou?: string };
/** D2L's class id in a D2L calendar link, if it has one. (pure) */
const ouOf = (url?: string) => (url ? (String(url).match(/\/d2l\/le\/calendar\/(\d+)\//) ?? [])[1] : undefined);
/** Two items D2L's own links put in two different classes. (pure) */
const otherOu = (x: Ident, y: Ident) => !!x.ou && !!y.ou && x.ou !== y.ou;
/** A class written only as its code ("ACCT 20353", "ENGL 20803-041") or not at all (a feed with no LOCATION). */
const COURSE_CODE = /^([A-Za-z]{2,5})[- ]?\d{3,5}[A-Za-z]?(?:[- ]\d{2,3})?$/;
const bareCourse = (c: string) => !c.trim() || COURSE_CODE.test(c.trim());
/** A class written as its code ("ACCT 20353"), not as nothing. */
const bareCode = (c: string) => COURSE_CODE.test(c.trim());
/** A course code's subject and its subject + number: "ACCT 20353", "ACCT20353-030" -> ACCT, ACCT20353. (pure) */
function codeKey(c?: string): { subject: string; key: string } | null {
  const m = String(c ?? "").trim().match(/^([A-Za-z]{2,5})[- ]?(\d{3,5})(?![0-9])/);
  return m ? { subject: m[1].toUpperCase(), key: `${m[1].toUpperCase()}${m[2]}` } : null;
}
const sameMinute = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) < 60e3;
/** A code's subject and a class: D2L's own code first (the same subject + number: true, cross-listed "INSC 30153" for
 *  "Accounting Information Systems" too; the same subject with another number: false, "MARK 30153" is never
 *  MARK40153); else true / false when the name's words say its department (classResolve's department words:
 *  "Accounting" -> ACCT), null when they don't ("Business Information Systems") or there is no code (an empty class).
 *  (pure) */
function subjectAgrees(bare: string, name: string, code?: string): boolean | null {
  const m = bare.trim().match(COURSE_CODE);
  if (!m) return null;
  const b = codeKey(bare);
  const d = codeKey(code);
  if (b && d) {
    if (b.key === d.key) return true;
    if (b.subject === d.subject) return false;
  }
  const codes = deptCodesOf(name);
  return codes.length ? codes.includes(m[1].toUpperCase()) : null;
}
/** The same item from a source that names the class by its code or not at all ("ACCT 20353", ""): the same title,
 *  the same due minute, a code whose subject doesn't disagree with the class's name, and exactly one class (by its
 *  full name, in `pool`: everything known) with that title at that minute. Two different classes are never merged
 *  through a code ("Accounting I" and "Accounting II" both due then: no match). (pure) */
function codeMatch(x: Ident, y: Ident, pool: Ident[]): boolean {
  const xb = bareCourse(x.course);
  if (xb === bareCourse(y.course)) return false; // both full names (sameCourse decides) or both bare
  const [bare, full] = xb ? [x, y] : [y, x];
  if (!sameMinute(bare.dueAt, full.dueAt) || !similar(bare.title, full.title)) return false;
  if (subjectAgrees(bare.course, full.course, full.code) === false) return false;
  // every class with that title at that minute; D2L's exact code first ("ACCT 20353" is ACCT20353-030, whatever else is
  // due then), else only the classes whose subject doesn't disagree
  // (D2L's own class id in its calendar link, when both have one, is as exact as a code)
  if (otherOu(bare, full)) return false;
  const b = codeKey(bareCode(bare.course) ? bare.course : undefined);
  const exact = (p: Ident) => (!!b && codeKey(p.code)?.key === b.key) || (!!bare.ou && p.ou === bare.ou);
  const all = pool.filter((p) => !bareCourse(p.course) && sameMinute(p.dueAt, bare.dueAt) && similar(p.title, bare.title) && !otherOu(p, bare));
  const exacts = all.filter(exact);
  if (exacts.length && !exact(full)) return false;
  const fits = exacts.length ? exacts : all.filter((p) => subjectAgrees(bare.course, p.course, p.code) !== false);
  const classes: Ident[] = [];
  for (const p of fits) if (!classes.some((c) => sameClass(c.course, p.course, c.code, p.code))) classes.push(p);
  return classes.length === 1 && sameClass(classes[0].course, full.course, classes[0].code, full.code);
}
/** Same name in the same class, whatever the date; or (with `pool`) the same item from a source that names the class
 *  by its code or not at all (codeMatch). (pure) */
function sameName(x: Ident, y: Ident, pool?: Ident[]) {
  if (otherOu(x, y)) return false;
  return (similar(x.title, y.title) && sameCourse(x.course, y.course, x.code, y.code)) || (!!pool && codeMatch(x, y, pool));
}
/** One assignment seen twice: same name, and due within SAME_ITEM_MS (a weekly repeat is another item). (pure) */
function sameItem(x: Ident, y: Ident, pool?: Ident[]) {
  const near = x.dueAt == null || y.dueAt == null || Math.abs(x.dueAt - y.dueAt) <= SAME_ITEM_MS;
  return near && sameName(x, y, pool);
}
/** The turned-in marks that name this item: its own key, or (a mark with its title and class) the very same item from
 *  a source that spells the class differently ("Fundamentals of Accounting 030 (Ledgerman)"). The loose match needs
 *  the same title, the same class (sameClass: never another class or section) and both due times within
 *  SAME_ITEM_MS (never "Quiz 1" for "Quiz 2", never a weekly repeat). Only for keeping a turned-in item out: a mark
 *  is cleared only by its own key. */
function turnedInKeys(marks: Record<string, TurnedInMark>, x: Ident, key: string, pool: Ident[] = []): string[] {
  const all = [...pool, ...markIdents(marks)];
  return Object.entries(marks)
    .filter(([k, v]) => {
      if (k === key) return true;
      if (!v.title || v.dueAt == null || x.dueAt == null) return false;
      // a source that names the class by its code or not at all: D2L's exact code first, else one class (codeMatch)
      const mark = { course: v.course ?? "", title: v.title, dueAt: v.dueAt, code: v.code };
      if (bareCourse(x.course)) return codeMatch(x, mark, all);
      return norm(v.title) === norm(x.title) && Math.abs(v.dueAt - x.dueAt) <= SAME_ITEM_MS && sameClass(v.course ?? "", x.course, v.code, x.code);
    })
    .map(([k]) => k);
}
const markIdents = (marks: Record<string, TurnedInMark>): Ident[] => Object.values(marks).flatMap((v) => (v?.title ? [{ course: v.course ?? "", title: v.title, dueAt: v.dueAt, ...(v.code ? { code: v.code } : {}) }] : []));
/** Fold copies of the same assignment into one (keeps the most recently seen version's wording). (pure) */
export function dedupe(list: RadarItem[]): RadarItem[] {
  const items = list.map((x) => ({ ...x, warned: { ...x.warned } }));
  const out: RadarItem[] = [];
  for (const x of [...items].sort((a, b) => b.lastSeen - a.lastSeen)) {
    const twin = out.find((y) => sameItem(x, y, items));
    if (!twin) out.push(x);
    else {
      twin.firstSeen = Math.min(twin.firstSeen, x.firstSeen);
      twin.warned = { ...x.warned, ...twin.warned }; // never warn twice for one thing
      twin.sources = { ...x.sources, ...twin.sources };
      if (twin.dueAt == null) twin.dueAt = x.dueAt;
      if (isEvent(twin) && !isEvent(x)) twin.kind = x.kind; // work wins over a calendar event
      if (bareCourse(twin.course) && !bareCourse(x.course)) twin.course = x.course; // the class's full name wins over its code
      if (!twin.code && x.code) twin.code = x.code;
      if (!twin.ou && x.ou) twin.ou = x.ou;
      if (x.quiz) twin.quiz = true;
      if (twin.sources?.d2l != null) delete twin.noTurnIn; // D2L's due list lists it: it has a turn-in
    }
  }
  return items.filter((x) => out.includes(x));
}

/** Listed and counted (not waiting on its turn-in status). (pure) */
const sure = (x: Pick<RadarItem, "unsure">) => x.unsure == null;
/** A calendar event that isn't work ("Guest founder visit": parseIcs kind "event"): on the card, as an event, but never
 *  counted, warned about or nudged as homework. An item that only says when it closes ("Quiz 9 - Availability Ends"
 *  with no due date: kind CLOSES) is work: counted and warned about, worded "closes Wednesday", never "is due". (pure) */
export const isEvent = (x: { kind?: string }) => x.kind === "event";
/** The kind of an item that only says when it closes (school.ts CLOSES_KIND). */
export const CLOSES = "closes";
/** "due Wednesday", or "closes Wednesday" for an item that only says when it closes. (pure) */
const dueWords = (x: Pick<RadarItem, "kind" | "dueAt" | "due">, now: number) => `${x.kind === CLOSES ? "closes" : "due"} ${whenText(x.dueAt, now, x.due) || "soon"}`;
/** What can be listed, counted and warned about as work (App's nudges read it): everything but items still waiting
 *  on their status and calendar events; with a portal (`portal`, or D2L has listed something), only work D2L itself
 *  lists (work only the calendar feed lists has a turn-in status D2L never read). (pure) */
export const shown = (items: RadarItem[], opts: { portal?: boolean } = {}): RadarItem[] => {
  const portal = opts.portal ?? items.some((x) => x.sources?.d2l != null);
  return items.filter((x) => sure(x) && !isEvent(x) && !(portal && x.sources && !listed(x)));
};
/** The radar is fed by D2L itself (a D2L scan has read it): a portal. Then work only a calendar feed lists has a
 *  status D2L never checked. (pure) */
const d2lFed = (r: Radar) => !!r.covered?.d2l;
/** With a portal, work only the calendar lists that D2L's due list never lists and that has no turn-in status to read:
 *  an instructor's entry ("Exam 2 (in class)", noTurnIn) or a close date with no due date (D2L's own copy, with its
 *  quiz attempts read, comes in dueRead's `closing`). Said once, in its own neutral line (ALSO_ON_CALENDAR): never
 *  counted, warned about, nudged, "couldn't check", past due or started. (pure) */
const calendarOnly = (r: Radar, x: RadarItem) => d2lFed(r) && !isEvent(x) && !listed(x) && (!!x.noTurnIn || x.kind === CLOSES);
/** Work only the calendar feed lists while D2L feeds the radar: its turn-in status was never read. (pure) */
export const feedOnly = (r: Radar, x: RadarItem) => d2lFed(r) && !isEvent(x) && !listed(x) && !calendarOnly(r, x);
/** With a portal: a calendar copy that names its class by a code or not at all ("", "ACCT 20353"), never matched to one
 *  class, while D2L lists (or said is turned in) the same title at the same minute in a class it may be: D2L's own
 *  copy speaks for it. Never listed, counted, "couldn't check" or warned about on its own (no duplicate of a turned-in
 *  item). (pure) */
function shadowed(r: Radar, x: RadarItem, known: Ident[]): boolean {
  if (!d2lFed(r) || listed(x) || !bareCourse(x.course)) return false;
  return known.some((p) => !bareCourse(p.course) && !otherOu(p, x) && sameMinute(p.dueAt, x.dueAt) && similar(p.title, x.title) && subjectAgrees(x.course, p.course, p.code) !== false);
}
/** The radar's items as every list reads them: copies folded (dedupe), and a code-only calendar copy D2L's own copy
 *  speaks for left out (shadowed). (pure) */
function live(r: Radar): RadarItem[] {
  const items = dedupe(r.items);
  if (!d2lFed(r)) return items;
  const known: Ident[] = [...items.filter((x) => x.sources?.d2l != null), ...markIdents(r.turnedIn ?? {})];
  return items.filter((x) => !shadowed(r, x, known));
}

/** Turn-in status right now: what D2L said, if it said so within DONE_TRUSTED_MS; otherwise unknown. One the student typed
 *  in themselves is open until they tick it off (then it isn't here). (pure) */
export const doneNow = (x: Pick<RadarItem, "done" | "doneAt" | "sources">, now: number): boolean | undefined =>
  typed(x) && x.sources?.d2l == null ? false : x.done !== undefined && x.doneAt != null && now - x.doneAt <= DONE_TRUSTED_MS ? x.done : undefined;

/** D2L's own due list (main's dueRead, source "d2l") listed it within DONE_TRUSTED_MS. That list already applies the
 *  past-due rule itself: past-due work not known to be turned in is listed for a week (a failed status read never
 *  hides real overdue work), and work D2L ever said was turned in is never listed. (pure) */
const listedByD2l = (x: Pick<RadarItem, "sources">, now: number) => x.sources?.d2l != null && now - x.sources.d2l <= DONE_TRUSTED_MS;
/** Turn-in status for how long past-due work stays shown (PAST_SHOWN): what D2L said within DONE_TRUSTED_MS, else
 *  "not turned in yet" while D2L's own due list still lists it, else unknown. Only for the window: the words ("not
 *  turned in yet" / "I couldn't check") still come from doneNow. (pure) */
const pastKnown = (x: Pick<RadarItem, "done" | "doneAt" | "sources">, now: number): boolean | undefined => {
  const d = doneNow(x, now);
  return d !== undefined ? d : listedByD2l(x, now) ? false : undefined;
};

/** Fold one scan into what Milo already knows. `via` names the source; `covers` is the date range that source lists
 *  in full (D2L's calendar: yesterday through 60 days out; a calendar feed: everything). An item that source listed
 *  before, dated inside that range, and no longer lists is dropped. Turn-in status is taken only from items the
 *  scan `checked`, stamped with the time. */
export function mergeScan(r: Radar, scan: ScanItem[], now: number, opts: { via?: string; covers?: Covers } = {}): Radar {
  const first = r.scans === 0;
  // turned in, as D2L said: kept until two weeks past due; a scan that read it as not turned in clears it
  const turnedIn: NonNullable<Radar["turnedIn"]> = {};
  for (const [k, v] of Object.entries(r.turnedIn ?? {})) if (v && (v.dueAt == null ? now - v.at < 30 * DAY : v.dueAt > now - 14 * DAY)) turnedIn[k] = v;
  for (const t of opts.covers?.turnedIn ?? []) if (t && t.title) turnedIn[keyOf(t.course, t.title, t.due_iso)] = { dueAt: parseDue(t.due_iso), at: now, title: t.title, course: t.course, ...(t.code ? { code: t.code } : {}), ...(t.ticked ? { ticked: true as const } : {}) };
  // only the item's own key: another class's (or section's) item read as not turned in never clears this one's mark
  for (const s of scan) if (s && s.title && s.checked && s.done === false) delete turnedIn[keyOf(s.course, s.title, s.due_iso)];
  // everything known by its full class name, for a source that names the class by its code or not at all (codeMatch)
  // (and what D2L said is turned in: a code-only copy that could be a turned-in item is never matched to another class)
  const pool: Ident[] = [...r.items, ...scan.filter((s) => s && s.title).map((s) => ({ course: s.course, title: s.title, dueAt: parseDue(s.due_iso), ...(s.code ? { code: s.code } : {}), ...(ouOf(s.url) ? { ou: ouOf(s.url) } : {}) })), ...markIdents(turnedIn)];
  const isTurnedIn = (x: Ident, key: string) => turnedInKeys(turnedIn, x, key, pool).length > 0;
  // a scan that couldn't read an item's status (the feed, a page read) doesn't bring back what D2L said was turned in,
  // however it spells the class
  scan = scan.filter((s) => !(s && s.title && !s.checked && isTurnedIn({ course: s.course, title: s.title, dueAt: parseDue(s.due_iso), ...(s.code ? { code: s.code } : {}), ...(ouOf(s.url) ? { ou: ouOf(s.url) } : {}) }, keyOf(s.course, s.title, s.due_iso))));
  const items = r.items.map((x) => ({ ...x, warned: { ...x.warned }, ...(x.sources ? { sources: { ...x.sources } } : {}) }));
  const via = opts.via;
  const cv = opts.covers;
  const inCover = (x: RadarItem) => !!cv && x.dueAt != null && x.dueAt >= cv.from && x.dueAt <= cv.to;
  // a scan that comes back empty, or far smaller than what this source listed before, failed: it never drops anything
  const before = via ? items.filter((x) => x.sources?.[via] != null && inCover(x)).length : 0;
  // items whose status D2L was still reading: kept apart (below), never listed as due or news from this scan
  const checkKeys = new Set((cv?.checking ?? []).filter((c) => c && c.title).map((c) => keyOf(c.course, c.title, c.due_iso)));
  const held = new Map(scan.filter((s) => s && s.title && checkKeys.has(keyOf(s.course, s.title, s.due_iso))).map((s) => [keyOf(s.course, s.title, s.due_iso), s]));
  const list = scan.filter((s) => s && s.title && !checkKeys.has(keyOf(s.course, s.title, s.due_iso))).map((s) => ({ s, dueAt: parseDue(s.due_iso) }));
  const identOf = (e: (typeof list)[number]): Ident => ({ course: e.s.course, title: e.s.title, dueAt: e.dueAt, ...(e.s.code ? { code: e.s.code } : {}), ...(ouOf(e.s.url) ? { ou: ouOf(e.s.url) } : {}) });
  const listed = list.length + checkKeys.size;
  const trusted = !!via && !!cv && listed > 0 && !(before >= 4 && listed < before * 0.5);
  // an item that comes into the range only now (due just past what the last scan covered) was always there: not news
  const prev = via ? r.covered?.[via] : undefined;
  // a radar that has scanned before but never saved this source's range (saved before `covered` existed): this scan
  // can't tell an item really added from one only now in range, so it seeds what it finds (no "New in D2L" from it)
  const rangeUnknown = !first && !!via && !!cv && !prev;
  const wasOutside = (dueAt: number | null) => rangeUnknown || (!!prev && !!cv && dueAt != null && (dueAt < prev.from || dueAt > prev.to));
  // 1) the same item (same name, due within 2 hours); 2) a future item whose date moved
  const claimed = new Map<(typeof list)[number], RadarItem>();
  const taken = new Set<RadarItem>();
  for (const e of list) {
    const id = keyOf(e.s.course, e.s.title, e.s.due_iso);
    const old = items.find((x) => !taken.has(x) && x.id === id) ?? items.find((x) => !taken.has(x) && sameItem(x, identOf(e), pool));
    if (old) {
      claimed.set(e, old);
      taken.add(old);
    }
  }
  for (const e of list) {
    if (claimed.has(e)) continue;
    const old = items.find((x) => !taken.has(x) && (x.dueAt == null || x.dueAt >= now) && sameName(x, identOf(e), pool));
    if (old) {
      claimed.set(e, old);
      taken.add(old);
    }
  }
  for (const e of list) {
    const { s, dueAt } = e;
    const old = claimed.get(e);
    if (!old) {
      items.push({
        id: keyOf(s.course, s.title, s.due_iso),
        title: s.title,
        course: s.course,
        due: s.due,
        dueAt,
        kind: s.kind || "assignment",
        ...(s.code ? { code: s.code } : {}),
        ...(ouOf(s.url) ? { ou: ouOf(s.url) } : {}),
        ...(s.noTurnIn ? { noTurnIn: true as const } : {}),
        ...(s.quiz ? { quiz: true as const } : {}),
        ...(s.checked && s.done !== undefined ? { done: s.done, doneAt: now } : {}),
        ...(via ? { sources: { [via]: now } } : {}),
        firstSeen: now,
        lastSeen: now,
        // the very first scan is "what's already there", not news; so is an item that only now came into range
        ...(first || wasOutside(dueAt) ? { warned: { new: now }, seeded: true as const } : { warned: {}, added: true as const }),
      });
      taken.add(items[items.length - 1]);
      continue;
    }
    if (via) old.sources = { ...old.sources, [via]: now };
    old.lastSeen = now;
    // only a D2L status scan (the source that left it unsure) settles its status: a feed, "connect my calendar" or a
    // page read lists it but never says if it's turned in
    if (via === "d2l") delete old.unsure;
    if (s.checked) {
      if (s.done === undefined) delete old.done;
      else old.done = s.done;
      old.doneAt = now;
    }
    old.title = s.title;
    if (s.quiz) old.quiz = true;
    if (s.code) old.code = s.code;
    if (ouOf(s.url)) old.ou = ouOf(s.url);
    // an instructor's calendar entry (noTurnIn) only while no source lists it with a turn-in (D2L's due list)
    if (s.noTurnIn && old.sources?.d2l == null) old.noTurnIn = true;
    else delete old.noTurnIn;
    // a calendar event (kind "event" / "closes") vs work: work wins, so the kind never flips between scans. A scan
    // that lists it as work makes it work; one that calls it an event changes it only while D2L's own due list (only
    // work) has never listed it (a radar saved before events had a kind, or before the work words)
    if (s.kind && s.kind !== old.kind) {
      if (!isEvent(s)) {
        if (isEvent(old)) old.kind = s.kind;
      } else if (isEvent(old) || old.sources?.d2l == null) old.kind = s.kind;
    }
    // the newest source's spelling of the class, but never a code or nothing over its full name
    if (s.course && (!bareCourse(s.course) || bareCourse(old.course))) old.course = s.course;
    if (dueAt != null && old.dueAt != null && Math.abs(dueAt - old.dueAt) > 30 * 60e3) {
      old.prevDue = old.due;
      old.movedAt = now;
      delete old.warned.moved;
      // a new date means the countdown starts over
      if (dueAt > old.dueAt) {
        delete old.warned.d3;
        delete old.warned.d1;
        delete old.warned.today;
      }
    }
    if (dueAt != null) old.dueAt = dueAt;
    old.due = s.due || old.due;
    old.id = keyOf(old.course, old.title, s.due_iso);
  }
  // still listed by D2L but its status was being read: kept (never dropped, never news), not listed until a scan
  // lists it again
  for (const c of cv?.checking ?? []) {
    if (!c || !c.title) continue;
    const dueAt = parseDue(c.due_iso);
    const id = keyOf(c.course, c.title, c.due_iso);
    const old = items.find((x) => !taken.has(x) && x.id === id) ?? items.find((x) => !taken.has(x) && sameItem(x, { course: c.course, title: c.title, dueAt, ...(c.code ? { code: c.code } : {}) }, pool));
    if (old) {
      taken.add(old);
      if (via) old.sources = { ...old.sources, [via]: now };
      old.lastSeen = now;
      old.unsure = now;
      continue;
    }
    const s = held.get(id);
    items.push({
      id,
      title: c.title,
      course: c.course,
      due: s?.due || c.due_iso || "",
      dueAt,
      kind: s?.kind || "assignment",
      ...(c.code || s?.code ? { code: c.code || s?.code } : {}),
      ...(via ? { sources: { [via]: now } } : {}),
      firstSeen: now,
      lastSeen: now,
      unsure: now,
      ...(first || wasOutside(dueAt) ? { warned: { new: now }, seeded: true as const } : { warned: {}, added: true as const }),
    });
    taken.add(items[items.length - 1]);
  }
  // this source stopped listing it (a trusted scan, in the dates it covers): it no longer counts as a source;
  // dropped only when no source lists it any more
  if (trusted && via)
    for (const x of items)
      if (!taken.has(x) && x.sources?.[via] != null && inCover(x)) {
        const { [via]: _gone, ...rest } = x.sources;
        x.sources = rest;
      }
  // D2L said it is turned in: gone from the radar whatever other source (the feed) still lists it
  const dropped = (x: RadarItem) => (!!x.sources && Object.keys(x.sources).length === 0) || isTurnedIn(x, x.id);
  // forget what no source lists, things not seen for 2 weeks, and past due beyond the shared rule
  const kept = dedupe(items.filter((x) => !dropped(x))).filter((x) =>
    x.dueAt == null ? now - x.lastSeen < 14 * DAY : x.dueAt > now - (pastKnown(x, now) === false ? PAST_SHOWN.notTurnedIn : PAST_SHOWN.unknown)
  );
  // the range this source listed in full, so the next scan can tell an item really added from one only now in range
  const covered = { ...r.covered, ...(trusted && via && cv && isFinite(cv.from) && isFinite(cv.to) ? { [via]: { from: cv.from, to: cv.to } } : {}) };
  return { items: kept, scans: r.scans + 1, lastScan: now, ...(Object.keys(turnedIn).length ? { turnedIn } : {}), ...(Object.keys(covered).length ? { covered } : {}) };
}

/** What Milo should warn about right now (each item once per reason). Soonest first. `portal`: the student has D2L
 *  (App passes it): then only work D2L read as not turned in within DONE_TRUSTED_MS is warned about, never work whose
 *  status is older or unknown, and never work only the calendar feed lists (App's checkAlerts reads D2L first).
 *  Without a portal (a calendar feed only) the feed's work is warned about in neutral words (alertLine: ON_CALENDAR).
 *  A calendar event that isn't work never is. */
export function pendingAlerts(r: Radar, now: number, opts: { portal?: boolean } = {}): Alert[] {
  const out: Alert[] = [];
  for (const x of live(r)) {
    if (!sure(x) || isEvent(x)) continue; // its status is still being read, or not work: nothing is said about it
    if (calendarOnly(r, x)) continue; // with a portal, said only in the list's own "Also on your calendar" line
    if (opts.portal && doneNow(x, now) !== false) continue; // with D2L: only what D2L just read as not turned in
    if (doneNow(x, now) || (x.dueAt != null && x.dueAt < now)) continue; // turned in, or past due: nothing to warn about
    const why: Warn[] = [];
    if (!x.warned.new && now - x.firstSeen < 3 * DAY) why.push("new");
    if (x.movedAt && !x.warned.moved) why.push("moved");
    if (x.dueAt != null) {
      const days = daysUntil(x.dueAt, now);
      const hour = new Date(now).getHours();
      if (days === 0 && hour >= 8 && !x.warned.today) why.push("today");
      else if (days === 1 && !x.warned.d1 && !x.warned.today) why.push("d1");
      else if (days >= 2 && days <= 3 && !x.warned.d3 && !x.warned.d1 && !x.warned.today) why.push("d3");
    }
    if (why.length) out.push({ item: x, why });
  }
  return out.sort((a, b) => (a.item.dueAt ?? Infinity) - (b.item.dueAt ?? Infinity));
}

/** "NEW" on the card: the same rule as the "new" alert. Only an item really added in D2L since an earlier scan (seen
 *  in the last 3 days, after the first scan), never one that was already there: the first scan's items, or one that
 *  only came into the scanned range (seeded, or, in a radar saved before `seeded` existed, warned "new" the moment it
 *  was first seen). "MOVED" for 3 days after its date changed. (pure) */
export function cardBadges(r: Radar, x: RadarItem, now: number): Warn[] {
  const w: Warn[] = [];
  const already = !!x.seeded || (!x.added && x.warned.new === x.firstSeen);
  if (r.scans > 1 && !already && now - x.firstSeen < 3 * DAY) w.push("new");
  if (x.movedAt && now - x.movedAt < 3 * DAY) w.push("moved");
  return w;
}

/** After warning: remember it, so it's never said twice. A closer warning also covers the farther ones. */
export function markWarned(r: Radar, alerts: Alert[], now: number): Radar {
  const ids = new Map(alerts.map((a) => [a.item.id, a.why]));
  return {
    ...r,
    items: r.items.map((x) => {
      const why = ids.get(x.id);
      if (!why) return x;
      const w = { ...x.warned };
      for (const k of why) w[k] = now;
      if (why.includes("today")) w.d1 = w.d1 ?? now;
      if (why.includes("today") || why.includes("d1")) w.d3 = w.d3 ?? now;
      if (x.dueAt != null) {
        // a "new" or "moved" alert already said when it's due: don't repeat the same countdown
        const days = daysUntil(x.dueAt, now);
        if (days === 1) w.d1 = w.d1 ?? now;
        if (days >= 1 && days <= 3) w.d3 = w.d3 ?? now;
      }
      return { ...x, warned: w };
    }),
  };
}

/** One alert check: the alerts to show now (at most `max`, soonest first) and the radar with ONLY those marked
 *  warned, so whatever didn't fit stays pending for the next check (a crunch night never loses a warning). (pure) */
export function alertBatch(r: Radar, now: number, max: number, opts: { portal?: boolean } = {}): { shown: Alert[]; radar: Radar } {
  const shown = pendingAlerts(r, now, opts).slice(0, Math.max(0, max));
  return { shown, radar: shown.length ? markWarned(r, shown, now) : r };
}

/** Coming up and not turned in, soonest first. range: days ahead (Infinity = everything). Work only: never a
 *  calendar event. */
export function upcoming(r: Radar, now: number, range = Infinity): RadarItem[] {
  return ahead(r, now, range).filter((x) => !isEvent(x) && !calendarOnly(r, x));
}
/** Coming up, work and calendar events, soonest first (the card's list). (pure) */
function ahead(r: Radar, now: number, range = Infinity): RadarItem[] {
  return live(r)
    .filter((x) => sure(x) && !doneNow(x, now) && (x.dueAt == null || (x.dueAt >= now - HOUR && daysUntil(x.dueAt, now) <= range)))
    .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
}

/** "today at 11:59 PM", "tonight at midnight", "tomorrow at 9:00 AM", "Friday", "Nov 28": the class store's words
 *  (lms/when.ts dueText) for today, tomorrow and anything due at midnight; the weekday or date further out. */
export function whenText(dueAt: number | null, now: number, fallback = "", tz = localZone()): string {
  if (dueAt == null) return fallback;
  const days = daysUntil(dueAt, now, tz);
  const words = dueText(dueAt, now, tz);
  if (days >= -1 && days <= 1) return words;
  if (/ at midnight$/.test(words)) return words; // "Friday at midnight": never a bare day that reads as the next one
  if (days > 1 && days < 7) return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, weekday: "long" });
  return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}
/** Short chip: "Today", "Tomorrow", "3 days", "Nov 28". */
export function chipText(dueAt: number | null, now: number, fallback = "", tz = localZone()): string {
  if (dueAt == null) return fallback || "No date";
  const days = daysUntil(dueAt, now, tz);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return `${days} days`;
  return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}

/** How a warning starts when Milo can't see turn-in status (a calendar feed, no D2L): it only says what the calendar
 *  says, never that the work is still open. */
export const ON_CALENDAR = "On your calendar:";
/** What Milo says when he warns. One item: specific. Several: the most urgent, plus a count. Only work D2L just read
 *  as not turned in gets "Heads up" and "Want to start it?"; anything else (a calendar feed's work) is said in
 *  neutral words (ON_CALENDAR). */
export function alertLine(alerts: Alert[], now: number): string {
  if (!alerts.length) return "";
  const a = alerts[0];
  const x = a.item;
  const name = `${x.title}${x.course ? ` for ${x.course}` : ""}`;
  const when = whenText(x.dueAt, now, x.due);
  // an item that only says when it closes: "closes Wednesday", never "is due"
  const due = dueWords(x, now);
  const more = alerts.length - 1;
  const plus = more ? ` Plus ${more} more coming up.` : "";
  if (alerts.some((y) => doneNow(y.item, now) !== false)) {
    let calm: string;
    if (a.why.includes("moved")) calm = `${ON_CALENDAR} ${name} moved to ${when}${x.prevDue ? `, it used to be ${x.prevDue}` : ""}.`;
    else if (a.why.includes("new") && !a.why.some((w) => w === "today" || w === "d1" || w === "d3")) calm = `${ON_CALENDAR} ${name} was just added, ${due}.`;
    else calm = `${ON_CALENDAR} ${name} ${x.kind === CLOSES ? due : `is ${due}`}.`;
    return `${calm}${plus}`;
  }
  let one: string;
  if (a.why.includes("moved")) one = `Heads up: ${name} moved to ${when}${x.prevDue ? `, it used to be ${x.prevDue}` : ""}.`;
  else if (a.why.includes("today") || a.why.includes("d1")) one = `Heads up: ${name} ${x.kind === CLOSES ? due : `is ${due}`}.`;
  else if (a.why.includes("new")) one = `New in D2L: ${name}, ${due}.`;
  else one = `Heads up: ${name} ${x.kind === CLOSES ? due : `is ${due}`}.`;
  return `${one}${plus} Want to start it?`;
}

/** "What's due today / tomorrow / this week": the whole list (never cut short, so the count is the real count).
 *  days 0 = the rest of today, 1 = tomorrow only (never today's things), 7 = now through 7 days out. (pure) */
/** The card shows calendar events too (kind "event"); every count and spoken line leaves them out (dueLine). */
export function listDue(r: Radar, now: number, days: number, tz = localZone()): RadarItem[] {
  const w = windowForDays(days);
  if (w === "all") return ahead(r, now, days);
  const win = windowOf(w, now, tz); // the class store's own window, so this count is the store's count
  return ahead(r, now).filter((x) => inWindow(x.dueAt, win));
}
/** Past due and still shown by the class store's rule (PAST_SHOWN): not turned in (or still listed by D2L's own due
 *  list, which shows past-due work not known turned in for a week), the last 7 days; unknown, the last day. (pure) */
export function pastDue(r: Radar, now: number): RadarItem[] {
  // never an item that only closes (once closed it can't be done), nor a calendar entry with no turn-in (it happened)
  return live(r)
    .filter((x) => sure(x) && !isEvent(x) && x.kind !== CLOSES && !x.noTurnIn && !feedOnly(r, x) && !calendarOnly(r, x) && x.dueAt != null && stillShown(x.dueAt, pastKnown(x, now), now))
    .sort((a, b) => a.dueAt! - b.dueAt!);
}
/** The spoken line for that list: the full count, then the first one, then anything just past due. `pending`: items
 *  whose turn-in status is still being read (not in the list): "I'm still checking N more"; with `unread`, nothing
 *  more is coming for them (a read that failed): "I couldn't check N more yet." (pure) */
export function listLine(items: RadarItem[], days: number, now: number, past: RadarItem[] = [], pending = 0, unread = false, calendar: RadarItem[] = []): string {
  const late = past.length ? ` Also past due: ${past[0].title}${past.length > 1 ? ` and ${past.length - 1} more` : ""}${past.every((x) => doneNow(x, now) === false) ? ", not turned in yet" : ", I couldn't check if you turned it in"}.` : "";
  const more = pending > 0 ? (unread ? ` I couldn't check ${pending} more yet. Ask me again in a minute.` : ` I'm still checking ${pending} more.`) : "";
  // never "all caught up" with work past due and not turned in, or with something else on the calendar (past due with
  // its status unknown keeps the class store's words: "I couldn't check if you turned it in")
  return listLineOnly(items, days, now, pending > 0, !past.some((x) => doneNow(x, now) === false) && !calendar.length) + late + more + alsoLine(calendar, now);
}
/** How the line about calendar entries with no turn-in starts (with a portal: "Exam 2 (in class)", a close date D2L's
 *  due list doesn't list): neutral, said once, never counted. */
export const ALSO_ON_CALENDAR = "Also on your calendar:";
/** " Also on your calendar: Exam 2 (in class) for Fundamentals of Accounting, tomorrow at 9:30 AM." (and "and N more").
 *  (pure) */
function alsoLine(xs: RadarItem[], now: number): string {
  const x = xs[0];
  if (!x) return "";
  const when = x.kind === CLOSES ? dueWords(x, now) : whenText(x.dueAt, now, x.due) || "soon";
  return ` ${ALSO_ON_CALENDAR} ${x.title}${x.course ? ` for ${x.course}` : ""}, ${when}${xs.length > 1 ? `, and ${xs.length - 1} more` : ""}.`;
}
const rangeWords = (days: number) => (days <= 0 ? "today" : days === 1 ? "tomorrow" : days <= 7 ? "this week" : days <= 14 ? "in the next two weeks" : "coming up");
/** While some items' status is still being read (`checking`), the count would be wrong and "Nothing due" or "all
 *  caught up" could be false: the line names only the first known item, never a count. (pure) */
function listLineOnly(items: RadarItem[], days: number, now: number, checking = false, caughtUp = true): string {
  const range = rangeWords(days);
  const x = items[0];
  if (checking) {
    if (!x) return `I don't have the full list ${range === "coming up" ? "yet" : `for ${range} yet`}.`;
    return `First up so far: ${x.title}${x.course ? ` for ${x.course}` : ""}, ${dueWords(x, now)}.`;
  }
  if (!x) return `Nothing due ${range}.${caughtUp ? " You're all caught up." : ""}`;
  return `${items.length === 1 ? "One thing" : `${items.length} things`} ${range === "tomorrow" ? "due tomorrow" : range}. First up: ${x.title}${x.course ? ` for ${x.course}` : ""}, ${dueWords(x, now)}.`;
}
/** Items in the list's range whose turn-in status was still being read when the last scan answered (`unsure`, kept
 *  across a restart): due in the window, or (for a week or less) past due and still shown. Each is counted as
 *  pending, so no line states a count, "Nothing due" or "all caught up" while one is unknown. (pure) */
export function unsureIn(r: Radar, now: number, days: number, tz = localZone()): RadarItem[] {
  return inRange(r, now, days, tz, (x) => !sure(x) && !isEvent(x));
}
/** Work in the list's range that only the calendar feed lists while D2L feeds the radar (D2L never read its status: a
 *  feed scan while D2L was failing, say): never listed or counted as known; the line says "I couldn't check N more".
 *  (pure) */
export function uncheckedIn(r: Radar, now: number, days: number, tz = localZone()): RadarItem[] {
  return inRange(r, now, days, tz, (x) => sure(x) && feedOnly(r, x));
}
function inRange(r: Radar, now: number, days: number, tz: string, pick: (x: RadarItem) => boolean): RadarItem[] {
  const open = live(r).filter((x) => pick(x) && !doneNow(x, now));
  const w = windowForDays(days);
  const ahead = (x: RadarItem) => {
    if (x.dueAt == null) return w === "all";
    if (x.dueAt < now - HOUR) return false;
    return w === "all" ? daysUntil(x.dueAt, now, tz) <= days : inWindow(x.dueAt, windowOf(w, now, tz));
  };
  const late = (x: RadarItem) => days <= 7 && x.dueAt != null && x.dueAt < now && stillShown(x.dueAt, pastKnown(x, now), now);
  return open.filter((x) => ahead(x) || late(x));
}
/** The one spoken line for the radar's list ("what's due this week", the last list "from my last check", the full
 *  list when it lands): the known items, past due (a week or less), and every unsure item in range as "I'm still
 *  checking N more". (pure) */
export function dueLine(r: Radar, now: number, days: number, tz = localZone()): string {
  const unsure = unsureIn(r, now, days, tz).length;
  const unchecked = uncheckedIn(r, now, days, tz).length;
  // work only: a calendar event is never counted, and work D2L never read (only the feed lists it) is never stated as
  // known. Still being read: "I'm still checking N more"; only unchecked: "I couldn't check N more yet"
  // With a portal, a calendar entry with no turn-in (an in-class exam) or a close date D2L doesn't list: its own
  // neutral "Also on your calendar" line, never counted
  const rows = listDue(r, now, days, tz);
  const work = rows.filter((x) => !isEvent(x) && !feedOnly(r, x) && !calendarOnly(r, x));
  const line = listLine(work, days, now, days <= 7 ? pastDue(r, now) : [], unsure + unchecked, unsure === 0, rows.filter((x) => calendarOnly(r, x)));
  // (nothing but dates they typed: "all caught up" is more than he knows)
  return r.items.length > 0 && r.items.every((x) => typed(x) && Object.keys(x.sources!).length === 1) ? line.replace(" You're all caught up.", " That's going by the dates you typed in.") : line;
}

/** The morning brief, from D2L's due list (main's dueRead items): this week's work and the past-due work, the same
 *  lists the voice gives ("what's due this week": listDue(…, 7), "Also past due": pastDue), and the line said.
 *  `week` and `pastDue` are the items as given (with their due_iso), soonest first. `pending`: items D2L's list left
 *  out because their status couldn't be read (main's `pending`): the line never states a count, "Nothing due" or
 *  "all caught up" then. (pure) */
export function morningBrief<T extends ScanItem>(items: T[], now: number, opts: { via?: string; pending?: number; unread?: boolean } = {}): { week: T[]; pastDue: T[]; spoken: string } {
  const via = opts.via ?? "d2l";
  const r = mergeScan(emptyRadar(), items, now, { via, covers: { from: now - DAY, to: now + 60 * DAY } });
  const week = listDue(r, now, 7).filter((x) => !isEvent(x));
  const past = pastDue(r, now);
  const byId = new Map(items.filter((s) => s && s.title).map((s) => [keyOf(s.course, s.title, s.due_iso), s]));
  const back = (xs: RadarItem[]) => xs.map((x) => byId.get(x.id)).filter((s): s is T => !!s);
  const pending = Math.max(0, opts.pending ?? 0);
  // pending: the full list follows by itself (main's "milo:d2l-due-later"): "I'm still checking N more". `unread`:
  // that full list is this one, and still not whole: "I couldn't check N more yet"
  return { week: back(week), pastDue: back(past), spoken: week.length || past.length || pending ? listLine(week, 7, now, past, pending, !!opts.unread) : "" };
}

// ---------- a spoken "what's due" while D2L answers ----------
/** After "D2L is slow": the second line by this long from the ask's start, and the end (the last list, or "I couldn't
 *  reach D2L") by this long. Never silent more than ~8 s after a spoken line, never left thinking. */
export const ASK_STILL_MS = 9000;
export const ASK_END_MS = 14000;
export const SLOW_LINE = "D2L is slow right now. I'll show you as soon as it answers.";
export const STILL_LINE = "Still waiting on D2L.";
export const UNREACHABLE_LINE = "I couldn't reach D2L right now. Ask me again in a minute.";
export const lastCheckLine = (list: string) => `I couldn't reach D2L just now, so this is from my last check. ${list}`;
export type RadarAskOut = { say(line: string): void; thinking(on: boolean): void; lastList(): string | null };
export type RadarAskHandle = { slow(): void; landed(line: string | null): void; moved(): void; progress(): void };
export const CHECKING_LINE = "Checking D2L.";
/** main's answer to a spoken "what's due" (milo:d2l-due), as the ask should take it: "list" (it landed, whole),
 *  "pending" (it landed with items whose status is still being read: wait for the full list, like "slow"), "slow" (D2L
 *  hasn't answered yet: the read goes on), "failed" (a D2L error: end the ask now with the last list or "I couldn't
 *  reach D2L"), "signin" (only a real sign-in problem leaves the ask's clock). (pure) */
export function askOutcome(r: { ok: boolean; signin?: boolean; timeout?: boolean; text?: string; pending?: number }): "list" | "pending" | "slow" | "failed" | "signin" {
  // answered, but some items' status is still being read: never spoken as a list (the count could be wrong); the ask
  // waits like "slow" and the full list ("milo:d2l-due-later") is spoken through it, if it is still live
  if (r.ok) return (r.pending ?? 0) > 0 ? "pending" : "list";
  if (r.signin === true) return "signin";
  if (r.timeout) return "slow";
  return "failed";
}
/** One spoken ask, made the moment it starts. slow(): main said "D2L is slow" (say so now; then "Still waiting" and,
 *  if nothing lands, the last list "from my last check" or "I couldn't reach D2L right now", on a fixed clock).
 *  landed(line): the read came back (the list line, or null if it failed). moved(): the conversation moved on (end
 *  silently). After it ends, nothing more is said for this ask. (timers only; no I/O) */
export function radarAsk(out: RadarAskOut): RadarAskHandle {
  const t0 = Date.now();
  let over = false;
  let thinking = false;
  let checking = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const think = (on: boolean) => {
    if (thinking === on) return;
    thinking = on;
    out.thinking(on);
  };
  const finish = (line: string | null) => {
    if (over) return;
    over = true;
    for (const t of timers) clearTimeout(t);
    think(false);
    if (line) out.say(line);
  };
  const fallback = () => {
    const last = out.lastList();
    return last ? lastCheckLine(last) : UNREACHABLE_LINE;
  };
  return {
    slow() {
      if (over || timers.length) return;
      out.say(SLOW_LINE);
      think(true);
      const at = (ms: number) => Math.max(0, t0 + ms - Date.now());
      const still = Math.max(at(ASK_STILL_MS), 3000);
      timers.push(setTimeout(() => !over && out.say(STILL_LINE), still));
      timers.push(setTimeout(() => finish(fallback()), Math.max(at(ASK_END_MS), still + 4000)));
    },
    landed(line) {
      if (over) return;
      finish(line ?? fallback());
    },
    moved() {
      finish(null);
    },
    progress() {
      // "Checking D2L." once, and only while the ask is live
      if (over || checking) return;
      checking = true;
      out.say(CHECKING_LINE);
    },
  };
}
