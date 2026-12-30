// What the phone keeps of its own, beside the Mac's files (library.json, work.json, classes.json ... which those files write
// themselves): the chats, dates, notes, how they write, and small settings. All of it is in "Local Storage", which owner.ts knows as
// this student's: a student who signs in after them never sees it.
import fs from "../mac/fs";
import { log } from "../mac/blackbox";
import { onLibraryChange, listItems } from "../../../src/main/library";
import { loadClasses } from "../../../src/main/classes";
import { CHAT_ID, settle, tidy, type Chat } from "../../../src/main/chatShape";
import { cleanDue, dueItems, emptyDue, type DueBook } from "../../../src/main/dueSync";
import { emptyNotes, type NoteBook } from "../../../src/main/noteSync";
import { voiceChanged, type VoiceKept } from "../../../src/main/voiceSync";
import { makeVoice, setOwnVoice, voicePrompt } from "../../../src/main/ownVoice";
import { readSafe, writeSafe } from "../../../src/main/safeFile";
import { onWorkChange, work } from "../../../src/main/work";
import type { DueAll, Klass, LibItem, Note, WorkItem } from "./api";
import { box } from "./box";
// (hoisted: nothing here runs before start)
import { clockAhead } from "../../../src/renderer/home/base/chats";
import { noteGone } from "../../../src/renderer/home/base/chatDriver";

export const DIR = "/data/Local Storage", CHATS = `${DIR}/chats`;
let shut = false;
/** Signing out, or about to start again as someone else: nothing is written any more. */
export const close = () => { shut = true; };
const write = (name: string, v: unknown): boolean => {
  if (shut) return false;
  try {
    writeSafe(`${DIR}/${name}`, typeof v === "string" ? v : JSON.stringify(v));
    return true;
  } catch (e) {
    log("store", "save_failed", { name, error: (e as Error).message });
    return false;
  }
};

// ---- small settings. Also what the Mac's window files know as localStorage ----
let words: Record<string, string> | null = null, late: ReturnType<typeof setTimeout> | null = null;
const all = () => (words ??= readSafe<Record<string, string>>(`${DIR}/keys.json`) ?? {});
const own = (k: string) => (Object.prototype.hasOwnProperty.call(all(), k) ? String(all()[k]) : null);
const saveKeys = () => { if (late) clearTimeout(late); late = null; write("keys.json", all()); };
export const keys = {
  get: own,
  /** `soon`: not worth a write at every letter */
  set(k: string, v: string | null, soon = false) {
    if (own(k) === v) return;
    if (v === null) delete all()[k];
    else all()[k] = v;
    if (soon) late ??= setTimeout(saveKeys, 500);
    else saveKeys();
  },
};
export const localStore = { getItem: own, setItem: (k: string, v: string) => keys.set(k, String(v)), removeItem: (k: string) => keys.set(k, null), clear: () => {}, key: () => null, length: 0 };
/** Put away, or about to start again: nothing waits to be written. */
export const flush = () => { if (late) saveKeys(); };

/** The time by the server's clock. */
export const serverNow = () => Date.now() + clockAhead();

// ---- chats: a file each, so a line in one writes that one ----
export const KEEP = 400; // (as on the Mac: older ones stay in the account)
export const chats = box<Chat[]>([]);
const newest = (l: Chat[]) => [...l].sort((a, b) => b.at - a.at);
function loadChats(): Chat[] {
  let names: string[] = [];
  try { names = fs.readdirSync(CHATS) as string[]; } catch { /* none yet */ }
  return newest(names.filter((n) => n.endsWith(".json")).flatMap((n) => { const c = readSafe<Chat>(`${CHATS}/${n}`, (v) => { const x = v as Chat | null; return !!x && typeof x.id === "string" && typeof x.title === "string" && Array.isArray(x.messages); }); return c && CHAT_ID.test(c.id) ? [tidy(c)] : []; }));
}
let onChats: () => void = () => {};
export const whenChatsChange = (f: () => void) => void (onChats = f);
/** The list is this now: what is new or different is written down first. */
export function putChats(next: Chat[]): void {
  if (shut) return;
  const was = new Map(chats.get().map((c) => [c.id, c])), l = newest(next).slice(0, KEEP), here = new Set(l.map((c) => c.id));
  for (const c of l) if (was.get(c.id) !== c) try { writeSafe(`${CHATS}/${c.id}.json`, JSON.stringify(c)); } catch (e) { log("store", "chat_failed", { error: (e as Error).message }); }
  for (const id of was.keys()) if (!here.has(id)) fs.rmSync(`${CHATS}/${id}.json`, { force: true });
  chats.set(l);
}
/** Every change the student or Milo makes goes through here: it is written down so the other devices can follow (chatShape.ts). */
export function editChats(f: (all: Chat[]) => Chat[]): void {
  const now = chats.get(), was = new Map(now.map((c) => [c.id, c])), next = f(now).map((c) => settle(was.get(c.id), c, Date.now(), clockAhead())), left = new Set(next.map((c) => c.id));
  noteGone(now.filter((c) => !left.has(c.id)).map((c) => c.id));
  putChats(next);
  onChats();
}
export const chatOf = (id: string) => chats.get().find((c) => c.id === id);

// ---- dates, notes, how they write ----
export const dueBook = box<DueBook>(emptyDue()), noteBook = box<NoteBook>(emptyNotes()), voiceKept = box<VoiceKept | null>(null);
let onBooks: () => void = () => {};
export const whenBooksChange = (f: () => void) => void (onBooks = f);
export const setDue = (b: DueBook, mine = true): boolean => { if (b === dueBook.get()) return true; const ok = write("due.json", b); dueBook.set(b); if (mine) onBooks(); return ok; };
export const setNotes = (b: NoteBook, mine = true): boolean => { if (b === noteBook.get()) return true; const ok = write("notes.json", b); noteBook.set(b); if (mine) onBooks(); return ok; };
const loadVoice = () => readSafe<VoiceKept>("/data/voice.json");
/** From another device: the maker of the state (ownVoice.ts) reads it again. */
let voiceStore = freshVoice();
function freshVoice() {
  return makeVoice({
    load: loadVoice,
    save: (next) => {
      const was: VoiceKept = loadVoice() ?? { on: true, card: [], edited: false, samples: [], learned: 0 };
      if (!setVoice(voiceChanged(was, next, serverNow()))) return false;
      onBooks();
      return true;
    },
  });
}
export const voice = () => voiceStore;
export function setVoice(v: VoiceKept): boolean {
  if (shut) return false;
  try { writeSafe("/data/voice.json", JSON.stringify(v)); } catch { return false; }
  voiceKept.set(v);
  return true;
}
export const voiceCameIn = (v: VoiceKept): boolean => { const ok = setVoice(v); voiceStore = freshVoice(); return ok; };
export const voiceNow = (): VoiceKept => loadVoice() ?? { on: true, card: [], edited: false, samples: [], learned: 0 };

// ---- what the Mac's files keep, as the screens watch it ----
export const classes = box<Klass[]>([], (a, b) => JSON.stringify(a) === JSON.stringify(b)), library = box<LibItem[]>([]), works = box<WorkItem[]>([]);
const sign = (l: { id: string; updated: number; classId: string | null }[]) => l.map((x) => `${x.id} ${x.updated} ${x.classId}`).join("|");
export function refresh(): void {
  classes.set(loadClasses().classes);
  const l = listItems(), w = work.list();
  if (sign(l) !== sign(library.get())) library.set(l.map((x) => ({ ...x })));
  if (sign(w) !== sign(works.get())) works.set(w);
}
export const className = (id: string | null) => classes.get().find((c) => c.id === id)?.name ?? "";
export const dueAll = (b: DueBook, k: Klass[]): DueAll => ({ items: dueItems(b, k).map(({ dueAt: _t, typed, ...x }) => ({ ...x, mine: typed })), read: b.school?.read ?? 0, from: b.school?.from ?? "" });
export const noteList = (b: NoteBook, k: Klass[]): Note[] => Object.entries(b.notes).map(([id, n]) => ({ id, title: n.title, classId: k.some((c) => c.id === n.classId) ? n.classId : null, course: k.find((c) => c.id === n.classId)?.name ?? n.course, body: n.body, at: n.at })).sort((a, b2) => b2.at - a.at);

/** Read everything of the student who is signed in. Once, before any screen. */
export function load(): void {
  fs.mkdirSync(CHATS, { recursive: true });
  chats.set(loadChats());
  dueBook.set(cleanDue(readSafe(`${DIR}/due.json`)));
  const n = readSafe<NoteBook>(`${DIR}/notes.json`);
  noteBook.set(n?.v === 1 && n.notes && n.gone ? n : emptyNotes());
  voiceKept.set(loadVoice());
  setOwnVoice(() => voicePrompt(voice().get()));
  refresh();
  onLibraryChange(refresh);
  onWorkChange(refresh);
}
export const saveLive = (v: unknown) => (v === null ? fs.rmSync(`${DIR}/live.json`, { force: true }) : write("live.json", v));
export const readLive = () => readSafe<Record<string, { words: string }>>(`${DIR}/live.json`);
