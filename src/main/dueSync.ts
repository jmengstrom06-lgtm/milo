// What is due, on every device (sync_items, kind "due"; docs/phone.md, section 3). Three kinds of rows:
// - "school": what a Mac last read from the school. The later read wins. Only a Mac writes it.
// - "my-<uuid>": a date the student typed, on any device. The newest edit wins; deleted stays deleted.
// - "marks": what they ticked off themselves, joined per thing, the later tick wins.
// Pure. The list they add up to (dueItems) is made here too, so the Mac and the phone always show the same.
import { makeRowSync, type RowHost } from "./rowSync";

export type SchoolItem = { key: string; title: string; course: string; classId: string | null; due: string; kind: string; done: boolean; url?: string };
export type School = { v: 1; read: number; from: string; items: SchoolItem[] };
export type Mine = { v: 1; title: string; classId: string | null; due: string; allDay: boolean; kind: string; done: boolean; at: number };
export type Marks = Record<string, { done: boolean; at: number }>;
export type DueBook = { v: 1; school: School | null; mine: Record<string, Mine>; /** typed dates that were deleted, and when */ gone: Record<string, number>; marks: Marks };
export const emptyDue = (): DueBook => ({ v: 1, school: null, mine: {}, gone: {}, marks: {} });

const DAY = 86400e3, KEEP = 60 * DAY, MOST = 200, MOST_MINE = 1000, MY = /^my-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const KINDS = ["assignment", "quiz", "exam", "discussion", "reading", "event", "other"] as const;
const text = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, most) : "");
const iso = (v: unknown): string | null => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) && t > 0 && t < 4e12 ? new Date(t).toISOString() : null; };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const id60 = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(v) ? v : null);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The name a thing from the school goes by: the radar's keyOf (src/renderer/radar.ts), word for word. */
export const dueKey = (course: string, title: string, dueIso?: string) => `${norm(course)}|${norm(title)}${dueIso ? `@${dueIso.slice(0, 10)}` : ""}`;

export function cleanSchool(raw: unknown): School | null {
  const o = raw as Partial<School> | null;
  if (!o || o.v !== 1 || !num(o.read) || !Array.isArray(o.items)) return null;
  const seen = new Set<string>();
  return {
    v: 1, read: num(o.read), from: text(o.from, 60),
    items: o.items.flatMap((x) => {
      const due = iso(x?.due), key = text(x?.key, 400), title = text(x?.title, 200), url = typeof x?.url === "string" && /^https:\/\//.test(x.url) && x.url.length <= 600 ? x.url : "";
      if (!due || !key || !title || seen.has(key)) return [];
      seen.add(key);
      return [{ key, title, course: text(x.course, 120), classId: id60(x.classId), due, kind: text(x.kind, 20) || "assignment", done: x.done === true, ...(url ? { url } : {}) }];
    }).slice(0, MOST),
  };
}
export function cleanMine(raw: unknown): Mine | null {
  const o = raw as Partial<Mine> | null, due = iso(o?.due), title = text(o?.title, 200);
  if (!o || o.v !== 1 || !due || !title) return null;
  return { v: 1, title, classId: id60(o.classId), due, allDay: o.allDay === true, kind: text(o.kind, 20) || "assignment", done: o.done === true, at: num(o.at) || 1 };
}
export function cleanMarks(raw: unknown): Marks {
  const l = Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Marks) : {}).filter(([k, m]) => k && k.length <= 400 && m && num(m.at));
  return Object.fromEntries(l.map(([k, m]) => [k, { done: m.done === true, at: num(m.at) }] as const).sort(([, a], [, b]) => b.at - a.at).slice(0, 2000).sort(([a], [b]) => (a < b ? -1 : 1)));
}
export function cleanDue(raw: unknown): DueBook {
  const o = raw as Partial<DueBook> | null;
  if (!o || o.v !== 1) return emptyDue();
  const each = <T>(x: unknown, f: (v: unknown) => T | null) => Object.fromEntries(Object.entries(x && typeof x === "object" ? x : {}).flatMap(([k, v]) => { const c = MY.test(k) ? f(v) : null; return c ? [[k, c]] : []; })) as Record<string, T>;
  return { v: 1, school: cleanSchool(o.school), mine: each(o.mine, cleanMine), gone: each(o.gone, (v) => num(v) || null), marks: cleanMarks(o.marks) };
}

// ---------- what was read from the school ----------
export type ReadItem = { title: string; course: string; classId?: string | null; due_iso?: string; /** the instant, when it is known better than due_iso says */ dueAt?: number; kind?: string; done?: boolean; url?: string };
/** A real read of the school, as it goes to the account. `host`: the school's own address; a link anywhere else is left out. */
export function schoolFrom(a: { read: number; from: string; host: string; items: ReadItem[] }): School {
  const l = a.items.flatMap((x) => {
    const at = x.dueAt ?? (x.due_iso ? Date.parse(x.due_iso) : NaN);
    if (!Number.isFinite(at) || at < a.read - 30 * DAY || at > a.read + 200 * DAY) return [];
    let url = "";
    try { const u = new URL(x.url ?? ""); if (u.protocol === "https:" && !u.username && !u.password && a.host && u.hostname.toLowerCase() === a.host.toLowerCase()) url = u.href; } catch { /* no link */ }
    return [{ key: dueKey(x.course, x.title, x.due_iso ?? new Date(at).toISOString()), title: x.title, course: x.course, classId: x.classId ?? null, due: new Date(at).toISOString(), kind: x.kind || "assignment", done: x.done === true, url }];
  });
  // (more than fit: what is coming up first, then the newest of what is past)
  l.sort((x, y) => { const p = Date.parse(x.due) - a.read, q = Date.parse(y.due) - a.read; return (p >= 0) !== (q >= 0) ? (p >= 0 ? -1 : 1) : p >= 0 ? p - q : q - p; });
  return cleanSchool({ v: 1, read: a.read, from: a.from, items: l })!;
}
export const withSchool = (b: DueBook, s: School): DueBook => ({ ...b, school: joinSchool(b.school, s) });
const bigger = <T>(a: T, b: T) => (JSON.stringify(a) >= JSON.stringify(b) ? a : b);
export const joinSchool = (a: School | null, b: School | null): School | null => (!a || !b ? a ?? b : a.read === b.read ? bigger(a, b) : a.read > b.read ? a : b);
export const joinMine = (a: Mine, b: Mine): Mine => (a.at === b.at ? bigger(a, b) : a.at > b.at ? a : b);
/** For each thing the later tick. (At the very same moment: done.) */
export function joinMarks(a: Marks, b: Marks): Marks {
  const out: Marks = { ...a };
  for (const [k, m] of Object.entries(b)) { const x = Object.prototype.hasOwnProperty.call(out, k) ? out[k] : null; if (!x || m.at > x.at || (m.at === x.at && m.done)) out[k] = m; }
  return cleanMarks(out);
}

// ---------- what the student does ----------
export type Typed = { title: string; classId?: string | null; /** the instant; for a whole day, the end of that day here */ due: string; allDay?: boolean; kind?: string };
/** They typed a date. `uuid`: a fresh one. null: no title, or not a date. */
export function addDate(b: DueBook, t: Typed, uuid: string, now: number): { book: DueBook; id: string } | null {
  const id = `my-${uuid.toLowerCase()}`, m = cleanMine({ v: 1, ...t, done: false, at: now });
  return !m || !MY.test(id) || Object.keys(b.mine).length >= MOST_MINE ? null : { id, book: { ...b, mine: { ...b.mine, [id]: m } } };
}
export function editDate(b: DueBook, id: string, p: Partial<Typed> & { done?: boolean }, now: number): DueBook {
  const had = b.mine[id], m = had && cleanMine({ ...had, ...p, at: Math.max(now, had.at + 1) });
  return m ? { ...b, mine: { ...b.mine, [id]: m } } : b;
}
export function dropDate(b: DueBook, id: string, now: number): DueBook {
  if (!b.mine[id]) return b;
  const { [id]: _gone, ...mine } = b.mine;
  return { ...b, mine, gone: { ...b.gone, [id]: now } };
}
/** Ticked off, or not after all: a typed date itself, or a mark on one from the school. */
export function tick(b: DueBook, key: string, done: boolean, now: number): DueBook {
  if (MY.test(key)) return editDate(b, key, { done }, now);
  return { ...b, marks: joinMarks(b.marks, { [key]: { done, at: Math.max(now, (b.marks[key]?.at ?? 0) + 1) } }) };
}
/** Typed dates of a class that is another one now (`to`), or that was removed (null: no class). */
export function moveDates(b: DueBook, from: string, to: string | null): DueBook {
  const l = Object.entries(b.mine).filter(([, m]) => m.classId === from);
  return l.length ? { ...b, mine: { ...b.mine, ...Object.fromEntries(l.map(([id, m]) => [id, { ...m, classId: to, at: m.at + 1 }])) } } : b;
}

// ---------- the list ----------
export type DueItem = { key: string; title: string; course: string; classId: string | null; due: string; dueAt: number; allDay: boolean; kind: string; done: boolean; url?: string; /** the student typed it: it can be edited and deleted */ typed: boolean };
/** Everything due, each thing once, soonest first. `classes`: the student's own, for the name of a typed one's class. */
export function dueItems(b: DueBook, classes: { id: string; name: string }[] = []): DueItem[] {
  const name = (id: string | null) => classes.find((c) => c.id === id)?.name, out: DueItem[] = [];
  for (const x of b.school?.items ?? []) {
    const m = Object.prototype.hasOwnProperty.call(b.marks, x.key) ? b.marks[x.key] : null, cls = x.classId && (!classes.length || name(x.classId)) ? x.classId : null;
    // (what the school says is turned in is turned in, whatever was ticked)
    out.push({ ...x, classId: cls, course: name(cls) ?? x.course, dueAt: Date.parse(x.due), allDay: false, done: x.done || !!m?.done, typed: false });
  }
  for (const [id, m] of Object.entries(b.mine)) {
    const at = Date.parse(m.due), cls = m.classId && (!classes.length || name(m.classId)) ? m.classId : null;
    // the same thing as one from the school (the same name and class, within a day): once, the school's, done if either is
    const twin = out.find((x) => !x.typed && norm(x.title) === norm(m.title) && !!cls && x.classId === cls && Math.abs(x.dueAt - at) < DAY);
    if (twin) twin.done ||= m.done;
    else out.push({ key: id, title: m.title, course: name(cls) ?? "", classId: cls, due: m.due, dueAt: at, allDay: m.allDay, kind: m.kind, done: m.done, typed: true });
  }
  return out.sort((a, b2) => a.dueAt - b2.dueAt || (a.key < b2.key ? -1 : 1));
}
/** How sure the school's part of the list is. "none": no Mac ever read it. "old": more than a day ago, so never say "all caught up". */
export const readHow = (b: DueBook, now: number): { how: "none" | "old" | "fresh"; read: number | null; from: string } => ({ how: !b.school ? "none" : now - b.school.read > DAY ? "old" : "fresh", read: b.school?.read ?? null, from: b.school?.from ?? "" });

// ---------- the exchange ----------
type MarksDoc = { v: 1; marks: Marks };
type Doc = School | Mine | MarksDoc;
/** Call what comes back to exchange now. `mac`: this device reads the school, so its read goes up. */
export function makeDueSync(d: RowHost & { mac: boolean; book: { get: () => DueBook; set: (b: DueBook) => boolean } }) {
  const now = d.now ?? Date.now;
  const fresh = (m: Marks) => cleanMarks(Object.fromEntries(Object.entries(m).filter(([, x]) => now() - x.at < KEEP)));
  return makeRowSync<DueBook, Doc>(d, {
    kind: "due", book: d.book,
    rows: (b) => {
      const out = new Map<string, { data: Doc | null; updated: number }>(), marks = fresh(b.marks);
      if (d.mac && b.school) out.set("school", { data: cleanSchool(b.school), updated: b.school.read });
      for (const [id, m] of Object.entries(b.mine)) out.set(id, { data: cleanMine(m), updated: m.at });
      for (const [id, at] of Object.entries(b.gone)) if (now() - at < KEEP) out.set(id, { data: null, updated: at });
      if (Object.keys(marks).length) out.set("marks", { data: { v: 1, marks }, updated: Math.max(...Object.values(marks).map((m) => m.at)) });
      return out;
    },
    take: (b, id, x) => {
      const as = (n: DueBook) => (JSON.stringify(n) === JSON.stringify(b) ? b : n);
      if (id === "school") return x ? as(withSchool(b, x as School)) : b;
      if (id === "marks") return x ? as({ ...b, marks: joinMarks(b.marks, (x as MarksDoc).marks) }) : b;
      if (!MY.test(id)) return b;
      if (!x) return b.mine[id] ? dropDate(b, id, now()) : b;
      return b.gone[id] ? b : as({ ...b, mine: { ...b.mine, [id]: b.mine[id] ? joinMine(b.mine[id], x as Mine) : (x as Mine) } });
    },
    clean: (raw, id) => (id === "school" ? cleanSchool(raw) : id === "marks" ? ((raw as MarksDoc | null)?.v === 1 ? { v: 1, marks: fresh((raw as MarksDoc).marks) } : null) : MY.test(id) ? cleanMine(raw) : null),
  });
}
