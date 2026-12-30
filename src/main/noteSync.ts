// The student's notes on every device (sync_items, kind "note"; docs/phone.md, section 3). The newest edit of a note wins, written
// only over the version that was read. A deleted note stays deleted. Pure.
import { makeRowSync, type RowHost } from "./rowSync";

export type NoteDoc = { v: 1; title: string; classId: string | null; /** the class's name, as it was when the note was written */ course: string; body: string; at: number; created: number; /** a study guide Milo built */ kind?: "guide"; /** its Google Doc */ doc?: string };
export type NoteBook = { v: 1; notes: Record<string, NoteDoc>; gone: Record<string, number> };
export const emptyNotes = (): NoteBook => ({ v: 1, notes: {}, gone: {} });
export const NOTE_MOST = 100000;
const ID = /^[A-Za-z0-9_-]{1,60}$/, KEEP = 60 * 86400e3;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
// (what the database can't keep would make the row be refused for ever)
const text = (v: unknown, most: number) => Array.from(String(typeof v === "string" ? v : "").slice(0, most), (c) => (c === "\0" || (c.length === 1 && c >= "\ud800" && c <= "\udfff") ? "" : c)).join("");
export function cleanNote(raw: unknown): NoteDoc | null {
  const o = raw as Partial<NoteDoc> | null;
  if (!o || o.v !== 1 || typeof o.body !== "string") return null;
  const at = num(o.at) || 1;
  return {
    v: 1, title: text(o.title, 200) || "Untitled", classId: typeof o.classId === "string" && ID.test(o.classId) ? o.classId : null, course: text(o.course, 80) || "General", body: text(o.body, NOTE_MOST), at, created: num(o.created) || at,
    ...(o.kind === "guide" ? { kind: "guide" as const } : {}), ...(typeof o.doc === "string" && /^https:\/\/docs\.google\.com\//.test(o.doc) && o.doc.length < 500 ? { doc: o.doc } : {}),
  };
}
export const joinNote = (a: NoteDoc, b: NoteDoc): NoteDoc => (a.at === b.at ? (JSON.stringify(a) >= JSON.stringify(b) ? a : b) : a.at > b.at ? a : b);
/** Written or changed here. The same words again: nothing new. */
export function putNote(b: NoteBook, id: string, n: { title: string; classId?: string | null; course?: string; body: string }, now: number): NoteBook {
  const had = b.notes[id], c = ID.test(id) && !b.gone[id] ? cleanNote({ ...had, ...n, v: 1, at: had?.at ?? now, created: had?.created ?? now }) : null;
  if (!c || (had && JSON.stringify(c) === JSON.stringify(cleanNote(had)))) return b;
  return { ...b, notes: { ...b.notes, [id]: { ...c, at: had ? Math.max(now, had.at + 1) : now } } };
}
export function dropNote(b: NoteBook, id: string, now: number): NoteBook {
  if (!b.notes[id]) return b;
  const { [id]: _gone, ...notes } = b.notes;
  return { ...b, notes, gone: { ...b.gone, [id]: now } };
}
export function makeNoteSync(d: RowHost & { book: { get: () => NoteBook; set: (b: NoteBook) => boolean } }) {
  const now = d.now ?? Date.now;
  return makeRowSync<NoteBook, NoteDoc>(d, {
    kind: "note", book: d.book, clean: cleanNote,
    rows: (b) => new Map([...Object.entries(b.notes).map(([id, n]) => [id, { data: cleanNote({ ...n, v: 1 }), updated: n.at }] as const).filter(([, x]) => x.data), ...Object.entries(b.gone).filter(([, at]) => now() - at < KEEP).map(([id, at]) => [id, { data: null, updated: at }] as const)]),
    take: (b, id, x) => {
      if (!x) return dropNote(b, id, now());
      const had = b.notes[id], n = had ? joinNote(cleanNote(had) ?? x, x) : x;
      return b.gone[id] || (had && JSON.stringify(n) === JSON.stringify(cleanNote(had))) ? b : { ...b, notes: { ...b.notes, [id]: n } };
    },
  });
}
