// Everything Milo makes and a student keeps, as one list: chats, notes, cards, homework, pictures, tables, plans, papers and
// screens. The class page and the Library show the same rows, open the same way, and offer the same next steps.
// Pure (tests/madeList.test.ts).
import type { WorkItem } from "../../../main/work";
import type { LibApp, LibItem, Note, Plan, Sketch, StudySet, Table } from "../../kit/types";
import { docCount, docWords, deckWords, readDeck, readDoc, type Deck, type Doc } from "../../../main/docShape";
import { classIn, classOfChat, has, type PastChat } from "./chats";
import { workLine } from "./data";

/** "Stop": every job for a screen asked for before this moment is off (a job's id is when it was asked). */
export const jobStop = { at: 0 };
/** Something he just made, as a chat keeps it: enough to find it again. */
export type Made = { id: string; app: LibApp | "note"; title: string; classId: string | null };
/** A message from the screen, checked. */
export function readMade(v: unknown): Made | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.id !== "string" || !o.id || !["sketch", "sheet", "study", "planner", "note", "doc", "slides"].includes(String(o.app))) return null;
  return { id: o.id.slice(0, 80), app: o.app as Made["app"], title: String(o.title ?? "").slice(0, 200) || "Untitled", classId: typeof o.classId === "string" && o.classId ? o.classId : null };
}

export type Kind = "chat" | "note" | "cards" | "homework" | "picture" | "table" | "paper" | "slides" | "screen";
export const KINDS: [Kind, string][] = [["chat", "Chats"], ["note", "Notes"], ["cards", "Cards"], ["homework", "Homework"], ["paper", "Papers"], ["slides", "Slides"], ["picture", "Pictures"], ["table", "Tables and plans"], ["screen", "Rooms"]];
export type Row = { key: string; kind: Kind; id: string; title: string; what: string; classId: string | null; at: number; /** a screen a friend is on */ friend?: string; link?: string; /** the class it was filed under by name, when that class isn't in the list any more */ course?: string; /** what a search looks through */ words: string };
type Cls = { id: string; name: string };
type Act = { id: string; at: number; kind: string; title: string; detail?: string; link?: string; undone?: number };
type ScreenRow = { id: string; className: string; topic: string; at: string; friend?: string };
export type Shelf = { chats: PastChat[]; work: WorkItem[]; notes: Note[]; items: LibItem[]; screens: ScreenRow[]; acts: Act[]; classes: Cls[] };

/** A room with no topic goes by its class. One made for no class was called "My screen", and still is on the disk. */
export const roomName = (className: string) => (className === "My screen" ? "My room" : `${className} room`);
const low = (s: string) => s.trim().toLowerCase();
/** The class a name belongs to. "Stats 101" is Stats, "Stats 2" and "Stats Lab" are other classes. */
export function classNamed(course: string, classes: Cls[]): string | null {
  const c = low(course);
  if (!c || c === "general") return null;
  const same = classes.find((k) => low(k.name) === c);
  if (same) return same.id;
  const more = (long: string, short: string) => long.startsWith(`${short} `) && !/^(?:\d{1,2}|i{1,3}|iv|v|(?:.* )?lab)(?!\w)/.test(long.slice(short.length + 1));
  const hit = classes.filter((k) => more(c, low(k.name)) || more(low(k.name), c));
  return hit.length === 1 ? hit[0].id : null;
}
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
export const setOf = (data: unknown): StudySet | null => {
  const d = data as ({ set?: StudySet } & Partial<StudySet>) | null, s = d?.set ?? (d as StudySet | null);
  return s && Array.isArray(s.items) ? s : null;
};
export const whatOf = (app: LibApp | "note", data?: unknown): string => {
  if (app === "study") {
    const d = data as { mode?: string; course?: unknown } | null, k = setOf(data)?.items.length ?? 0;
    if (d?.course) return "Lesson";
    return d?.mode === "practice" || d?.mode === "worked" ? n(k, "problem") : d?.mode === "test" ? `Practice test, ${n(k, "question")}` : d?.mode === "learn" ? "Lesson" : n(k, "card");
  }
  if (app === "slides") {
    const d = data as Deck | null, k = d?.slides?.length ?? 0;
    return d?.kind === "poster" ? "Poster" : d?.kind === "flyer" ? "Flyer" : n(k, "slide");
  }
  if (app === "doc") {
    const d = data as Doc | null;
    if (!Array.isArray(d?.blocks)) return "Document";
    if (d.look === "code") return `${d.ext ?? "code"} file`;
    const kind = d.look === "own" ? "Your file, changed" : d.kind && d.kind.length < 24 ? d.kind[0].toUpperCase() + d.kind.slice(1) : "Document";
    return d.look === "resume" || d.look === "letter" ? kind : `${kind}, ${n(docCount(d), "word")}`;
  }
  return { sketch: (data as Sketch | null)?.graph ? "Graph" : "Picture", sheet: "Table", planner: "Plan", note: "Note" }[app as "note"];
};
const DOC = /^(?:wrote|outlined|answered|made a google doc:?)\s+(.+)$/i;
/** One list of everything, newest first. */
export function rowsOf(s: Shelf): Row[] {
  const out: Row[] = [];
  for (const c of s.chats) if (c.messages.length) out.push({ key: `chat ${c.id}`, kind: "chat", id: c.id, title: c.title, what: "Chat", classId: classOfChat(c, s.classes), at: c.at, words: "" });
  for (const w of s.work) out.push({ key: `work ${w.id}`, kind: "homework", id: w.id, title: w.title, what: workLine(w), classId: w.classId ?? classNamed(w.course, s.classes), course: w.course, at: w.updated, words: w.lines.map((l) => `${l.label} ${l.answer}`).join(" ") });
  for (const x of s.notes) out.push({ key: `note ${x.id}`, kind: "note", id: x.id, title: x.title, what: x.kind === "guide" ? "Study guide" : "Note", classId: classNamed(x.course, s.classes), course: x.course === "General" ? "" : x.course, at: x.updated, words: noteWords(x.body) });
  for (const i of s.items) {
    const kind: Kind = i.app === "study" ? "cards" : i.app === "sketch" ? "picture" : i.app === "doc" ? "paper" : i.app === "slides" ? "slides" : "table";
    out.push({ key: `item ${i.id}`, kind, id: i.id, title: i.title.replace(/^Lesson: /, ""), what: whatOf(i.app, i.data), classId: i.classId, at: i.updated, words: textOf(i.app, i.data) });
  }
  for (const x of s.screens) out.push({ key: `screen ${x.id}`, kind: "screen", id: x.id, title: x.topic || roomName(x.className), what: x.friend ? `Study room with ${x.friend}` : "Study room", classId: classNamed(x.className, s.classes), at: Date.parse(x.at) || 0, words: `${x.className} screen`, ...(x.friend ? { friend: x.friend } : {}) });
  const seen = new Set(s.notes.flatMap((x) => (x.doc ? [x.doc] : []))); // (a study guide's Doc is that note)
  for (const a of s.acts) {
    const name = a.kind === "doc" && !a.undone && a.link && /^https:\/\/docs\.google\.com\//.test(a.link) ? a.title.match(DOC)?.[1] : null;
    if (!name || seen.has(a.link!)) continue;
    seen.add(a.link!);
    out.push({ key: `paper ${a.id}`, kind: "paper", id: a.id, title: name.replace(/^an? [\w -]{2,24}: /i, ""), what: "Google Doc", classId: classIn(`${a.title} ${a.detail ?? ""}`, s.classes), at: a.at, link: a.link!, words: a.detail ?? "" });
  }
  return out.sort((a, b) => b.at - a.at);
}
/** The rows with every word they typed, in the name first. Chats are searched with their own finder (chats.ts). */
export function findRows(rows: Row[], q: string, chatHits: ReadonlySet<string>, nameOf: (id: string | null) => string): Row[] {
  if (!q.trim()) return rows;
  const top = (r: Row) => has(`${r.title} ${r.what} ${nameOf(r.classId) || r.course || ""}`, q);
  const l = rows.filter((r) => top(r) || (r.kind === "chat" ? chatHits.has(r.id) : has(`${r.title} ${r.words}`, q)));
  return [...l.filter(top), ...l.filter((r) => !top(r))];
}

/** Anything he makes, as plain words: to copy, to put on a screen, to keep in a note, to search. */
export function textOf(app: LibApp | "note", data: unknown): string {
  if (!data) return "";
  if (app === "note") return noteWords(String((data as Note).body ?? ""));
  if (app === "sketch") return String((data as Sketch).say ?? "");
  if (app === "doc") { const d = readDoc(data); return d ? docWords(d) : ""; }
  if (app === "slides") { const d = readDeck(data); return d ? deckWords(d) : ""; }
  if (app === "sheet") {
    const t = data as Table, row = (l: unknown[]) => `| ${l.map((v) => String(v ?? "").replace(/[|\n]/g, " ")).join(" | ")} |`;
    return Array.isArray(t.columns) && Array.isArray(t.rows) ? [row(t.columns), row(t.columns.map(() => "---")), ...t.rows.slice(0, 200).map((r) => row(Array.isArray(r) ? r : []))].join("\n") : "";
  }
  if (app === "planner") return ((data as Plan).days ?? []).map((d) => `${d.label}\n${(d.tasks ?? []).map((t) => `- ${t.text}${t.minutes ? ` (${t.minutes} min)` : ""}`).join("\n")}`).join("\n\n");
  return (setOf(data)?.items ?? []).map((i, k) => `${k + 1}. ${i.prompt}\n${i.answer}`).join("\n\n");
}

/** Papers live in Google Docs and are only listed among what he did, and that list forgets. Their links are kept here for good:
 *  the newest word on each one wins (undone: gone). */
export function keepPapers(kept: Act[], acts: Act[]): Act[] {
  const by = new Map(kept.map((a) => [a.id, a]));
  for (const a of acts) if (a.kind === "doc" && a.link) by.set(a.id, { id: a.id, at: a.at, kind: a.kind, title: a.title, link: a.link, ...(a.detail ? { detail: a.detail.slice(0, 300) } : {}), ...(a.undone ? { undone: a.undone } : {}) });
  return [...by.values()].filter((a) => !a.undone).sort((a, b) => b.at - a.at).slice(0, 2000);
}

// ---------- a picture in a note ----------
const PIC = /!\[([^\]\n]*)\]\(milo:([\w-]{1,80})\)/g;
/** The line in a note that shows a drawing from the library. */
export const picLine = (title: string, id: string) => `![${title.replace(/[[\]\n]/g, " ").trim()}](milo:${id})`;
export const noteWords = (body: string) => body.replace(PIC, "").replace(/\n{3,}/g, "\n\n").trim();
/** A note's body in pieces: its words, and the drawings between them. */
export function noteParts(body: string): ({ text: string } | { pic: string; title: string })[] {
  const out: ({ text: string } | { pic: string; title: string })[] = [];
  let from = 0;
  for (const m of body.matchAll(PIC)) {
    if (body.slice(from, m.index).trim()) out.push({ text: body.slice(from, m.index).trim() });
    out.push({ pic: m[2], title: m[1] });
    from = m.index! + m[0].length;
  }
  if (body.slice(from).trim()) out.push({ text: body.slice(from).trim() });
  return out;
}
/** "Change it": the ask, with what is there now. */
export function changeAsk(ask: string, app: LibApp, title: string, data: unknown): string {
  if (app === "sketch") {
    const s = data as Sketch;
    if (s.graph) return `${ask}\n(Change this existing graph "${title}": ${JSON.stringify(s.graph)})`;
    return s.svg && s.svg.length < 30_000 ? `${ask}\n(Change this existing drawing "${title}" and return the full updated SVG: ${s.svg})` : `${ask} (it is a drawing called "${title}")`;
  }
  return `${ask}\n(Change this one, "${title}", and give all of it back: ${JSON.stringify(data).slice(0, 12_000)})`;
}
