// Sync: a student's class folders, class list, game plans and chats follow them to any device they sign in on.
// One row per item in Supabase (sync_items, each student sees only their own). Newest edit wins.
// (Chats, homework and the class list are never "newest wins": chatSync.ts, workSync.ts, classMerge.ts.)
// Runs after sign-in, at startup, a few seconds after any change, and every 5 minutes.

import { app, ipcMain, type BrowserWindow } from "electron";
import { log as bb } from "./blackbox";
import path from "node:path";
import { account, accountFull, clockAhead, mine, onAccountChange, rest, restAs, roomAgain, storageAs, userId } from "./account";
import { nowId, removedIds, syncClasses } from "./classMerge";
import { moveClassFiles, renameNotes } from "./classMove";
import { applyLibraryRows, librarySyncRows, moveClass, onLibraryChange, unfileClasses, type SyncRow } from "./library";
import { loadClasses, onClassesChange, saveClasses } from "./classes";
import { chatFiles } from "./chatFiles";
import { makeFileSync } from "./chatFileSync";
import { askFrom, makeChatSync, type ChatAsk, type ChatSay } from "./chatSync";
import { classNamed } from "./classOf";
import { dueBook, followDates, nowThere, onDueChange } from "./dueStore";
import { makeDueSync } from "./dueSync";
import { allNotes, onNotesChange, takeNotes, type Note } from "./kitipc";
import { cleanNote, makeNoteSync, type NoteBook, type NoteDoc } from "./noteSync";
import { onVoiceChange, voiceBook } from "./ownVoiceIpc";
import type { RowHost } from "./rowSync";
import { readSafe, writeSafe } from "./safeFile";
import { makeVoiceSync } from "./voiceSync";
import { MAX_ITEMS, onWorkChange, work, workGone, workGoneOk } from "./work";
import { makeWorkSync } from "./workSync";
import { applyStudyRows, onStudyChange, studyAka, studySyncRows } from "./studyStore";

type Kind = "library" | "gameplan";
type Remote = { item_id: string; updated: number | string; deleted: boolean; data?: unknown };

const q = (id: string) => `"${id.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** What the server wouldn't take (no room, or too big for it): tried once by itself, and again only when it changes, something was
 *  deleted, or at the next start. So it never holds up the rest, and isn't sent every 5 minutes for nothing. */
const tooBig = new Set<string>(), PUT = "sync_items?on_conflict=user_id,kind,item_id";
/** Push what's newer here, pull what's newer there. Returns what came down (or null if offline / signed out). */
export async function exchange(kind: Kind, local: SyncRow[]): Promise<SyncRow[] | null> {
  const uid = userId();
  if (!uid || !mine()) return null; // (another student's things never go to this account)
  const remote = (await rest(`sync_items?select=item_id,updated,deleted&kind=eq.${kind}&limit=5000`)) as Remote[] | null;
  if (!Array.isArray(remote)) return null;
  const there = new Map(remote.map((r) => [r.item_id, Number(r.updated)]));
  const here = new Map(local.map((l) => [l.id, l.updated]));

  // up: anything new or edited here
  const up = local.filter((l) => !there.has(l.id) || l.updated > (there.get(l.id) ?? 0));
  let batch: { as: string; row: { deleted: boolean } }[] = [];
  let bytes = 0, stuck = false;
  const flush = async () => {
    if (!batch.length) return true;
    const l = batch;
    batch = [];
    bytes = 0;
    if ((await rest(PUT, { method: "POST", body: l.map((x) => x.row), prefer: "resolution=merge-duplicates,return=minimal" })) !== null) {
      if (tooBig.size && l.some((x) => x.row.deleted)) tooBig.clear(), roomAgain();
      return true;
    }
    // one of them wasn't taken, and then none is: each by itself. After ten in a row there is no room for the others either
    let row = 0;
    for (const x of l) {
      if (row >= 10 && !x.row.deleted) { tooBig.add(x.as); continue; }
      const how = await alone(x);
      if (how === "off") return false;
      row = how === "no" ? row + 1 : 0;
    }
    return true;
  };
  const alone = async (x: { as: string; row: unknown }): Promise<"ok" | "no" | "off"> => {
    const { status } = await restAs(PUT, { method: "POST", body: [x.row], prefer: "resolution=merge-duplicates,return=minimal" });
    if (status >= 200 && status < 300) return "ok";
    if (![400, 403, 409, 413, 422].includes(status)) return "off";
    return tooBig.add(x.as), bb("sync", "refused", { kind, status }), "no";
  };
  for (const l of up) {
    const row = { user_id: uid, kind, item_id: l.id, updated: l.updated, deleted: !!l.deleted, data: l.deleted ? null : (l.data ?? null) };
    const size = JSON.stringify(row).length, as = `${uid} ${account().guest ? "guest" : ""} ${kind} ${l.id} ${l.updated}`;
    if (tooBig.has(as)) continue;
    if (size > 350_000) {
      if ((await alone({ as, row })) === "off") stuck = true;
      continue;
    }
    if (bytes + size > 1_500_000 || batch.length >= 40) if (!(await flush())) stuck = true;
    batch.push({ as, row });
    bytes += size;
  }
  if (!(await flush())) stuck = true; // (no room, or no internet: what is new elsewhere still comes down)

  // down: anything new or edited on another Mac
  const down = remote.filter((r) => !here.has(r.item_id) || Number(r.updated) > (here.get(r.item_id) ?? 0)).map((r) => r.item_id);
  const got: SyncRow[] = [];
  for (let i = 0; i < down.length; i += 30) {
    const ids = down.slice(i, i + 30).map(q).join(",");
    const rows = (await rest(`sync_items?select=item_id,updated,deleted,data&kind=eq.${kind}&item_id=in.(${encodeURIComponent(ids)})`)) as Remote[] | null;
    if (!Array.isArray(rows)) return null;
    for (const r of rows) got.push({ id: r.item_id, updated: Number(r.updated), deleted: r.deleted, data: r.data });
  }
  if (stuck && !got.length) return null;
  if (up.length || got.length) bb("sync", "exchanged", { kind, up: up.length, down: got.length });
  return got;
}

const whoNow = () => {
  const id = userId();
  return id && mine() ? { id, guest: account().guest || !account().email } : null;
};
/** Written down beside the student's other things. Not written: it is looked at again next time, and nothing is lost. */
const note = (name: string) => ({
  load: () => readSafe(path.join(app.getPath("userData"), name)),
  save: (s: object) => {
    try {
      writeSafe(path.join(app.getPath("userData"), name), JSON.stringify(s));
    } catch (e) {
      bb("sync", "state_failed", { name, error: (e as Error).message });
    }
  },
});
/** The files in those chats. */
export const chatFileStore = chatFiles(() => path.join(app.getPath("userData"), "chat-files"));
export const chatFileSync = makeFileSync({ who: whoNow, rest: (p, i) => restAs(p, i), store: (p, i) => storageAs(p, i), files: chatFileStore, ...note("chat-files-sync.json"), log: (what, d) => bb("sync", what, d) });

/** The student's chats. The window that has them asks (chatSync.ts); what was sent and seen is written down beside them. */
export const chats = makeChatSync({ ahead: () => clockAhead(), who: whoNow, rest: (p, i) => restAs(p, i), ...note("chat-sync.json"), log: (what, d) => bb("sync", what, d) });

/** Homework Milo brought home. */
export const syncWork = makeWorkSync({ who: whoNow, rest: (p, i) => restAs(p, i), ...note("work-sync.json"), log: (what, d) => bb("sync", what, d), work: { list: () => work.list(), take: (put, drop, join) => work.take(put, drop, join), gone: workGone, goneOk: workGoneOk, most: MAX_ITEMS } });

// ---- dates, notes and Write Like Me (docs/phone.md, section 3) ----
const rowHost = (name: string): RowHost => ({ who: whoNow, rest: (p, i) => restAs(p, i), ...note(name), now: nowThere, log: (what, d) => bb("sync", what, d) });
export const syncDue = makeDueSync({ ...rowHost("due-sync.json"), mac: true, book: dueBook });
const syncVoice = makeVoiceSync({ ...rowHost("voice-sync.json"), book: voiceBook });
/** The notes file as the account's rows. What a note's class was when it was written goes along (`meta`): a class that only got
 *  another name is no change of the note, or two Macs would write over each other for ever. */
const noteGone = note("notes-gone.json"), noteMeta = note("notes-meta.json");
type Meta = Record<string, { at: number; classId: string | null; course: string }>;
const notesBook = {
  get(): NoteBook {
    const classes = loadClasses().classes, meta = (noteMeta.load() as Meta | null) ?? {};
    let news = false;
    const docs = allNotes().map((n) => {
      if (meta[n.id]?.at !== n.updated) (meta[n.id] = { at: n.updated, classId: classNamed(n.course, classes), course: n.course }), (news = true);
      const m = meta[n.id];
      return [n.id, cleanNote({ v: 1, title: n.title, classId: m.classId, course: m.course, body: n.body, at: n.updated, created: n.created, kind: n.kind, doc: n.doc })] as const;
    });
    if (news) noteMeta.save(meta);
    return { v: 1, notes: Object.fromEntries(docs.filter((x): x is [string, NoteDoc] => !!x[1])), gone: (noteGone.load() as Record<string, number> | null) ?? {} };
  },
  set(b: NoteBook): boolean {
    const was = this.get(), classes = loadClasses().classes;
    const put = Object.entries(b.notes).filter(([id, n]) => JSON.stringify(n) !== JSON.stringify(was.notes[id])), drop = Object.keys(was.notes).filter((id) => !b.notes[id]);
    const l = put.map(([id, n]): Note => ({ id, title: n.title, course: classes.find((c) => c.id === n.classId)?.name ?? n.course, body: n.body, created: n.created, updated: n.at, ...(n.doc ? { doc: n.doc } : {}), ...(n.kind ? { kind: n.kind } : {}) }));
    if ((l.length || drop.length) && !takeNotes(l, drop)) return false;
    noteMeta.save({ ...((noteMeta.load() as Meta | null) ?? {}), ...Object.fromEntries(put.map(([id, n]) => [id, { at: n.at, classId: n.classId, course: n.course }])) });
    noteGone.save(b.gone);
    return true;
  },
};
const syncNotes = makeNoteSync({ ...rowHost("notes-sync.json"), book: notesBook });

/** Their chats first; then, in the background, the files in them. */
export async function syncChats(a: ChatAsk): Promise<ChatSay> {
  const r = await chats.exchange(a);
  if (r.state === "ok" && !r.want.length && !r.down.length && !r.more) void chatFileSync.look(a.files); // (the window and the account have the same chats now)
  if (r.goneOk.length) roomAgain();
  if (r.state === "guest") return r; // (they have no chats there to delete: Settings asks them to sign in)
  return { ...r, ...(chatFileSync.isFull() || accountFull() ? { full: true as const } : {}) };
}

let win: BrowserWindow | null = null;
let home: () => BrowserWindow | null = () => null;
let running = false;
let again = false;

/** The class list, joined with the account's (classMerge.ts). */
export const classesNow = () =>
  syncClasses({
    uid: () => (mine() ? userId() : null),
    rest,
    load: loadClasses,
    keep: (l, moved, renamed) => {
      // what is filed goes first: saving the list sweeps away what belongs to no class
      for (const [from, to] of Object.entries(moved)) moveClassFiles(from, to);
      for (const [from, to] of renamed) renameNotes(from, to);
      saveClasses({ ...l, active: l.active }, l.updated ?? 1);
      bb("sync", "classes", { n: l.classes.length, moved: Object.keys(moved).length, renamed: renamed.length });
    },
    now: () => Date.now() + (clockAhead() ?? 0),
  });
/** What is filed under an id that is another class's now goes along, also what a device that was offline sends later. */
function moveAlong(): boolean {
  const l = loadClasses(), aka = l.aka ?? {}, off = removedIds(l);
  let n = 0;
  if (Object.keys(aka).length) studyAka(aka);
  for (const id of Object.keys(aka)) (n += moveClass(id, nowId(aka, id))), work.moveClass(id, nowId(aka, id));
  // a class removed on any device: its things here are unfiled, as they are there. Exactly those: one Milo doesn't know yet may be on its way
  if (off.length) (n += unfileClasses(off)), work.unfile(off);
  followDates(aka, off, (id) => nowId(aka, id));
  return n > 0;
}

/** Library + classes here in the main process; game plans live in the window, so it's told to sync its own. */
export async function syncNow(reason: string) {
  if (!account().signedIn || !mine()) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const changed: (Kind | "classes" | "study")[] = [];
    // the study memory's rows travel as "library" rows (ids "sm2:..."): each side takes only its own
    const lib = await exchange("library", [...librarySyncRows(), ...studySyncRows()]);
    if (lib && applyLibraryRows(lib)) changed.push("library");
    if (lib && applyStudyRows(lib)) changed.push("study");

    if ((await classesNow()) === "changed") changed.push("classes");
    if (moveAlong() && !changed.includes("library")) changed.push("library");
    if (lib === null) bb("sync", "offline", { reason });
    if ((await syncNotes()).changed && !changed.includes("library")) changed.push("library"); // (the lists of what they have are read again)
    home()?.webContents.send("milo:sync-now", changed); // (Aevos: something Milo made on another device can be shown now)
    win?.webContents.send("milo:sync-now", changed); // the window syncs its game plans, and refreshes what changed
    await syncWork();
    await syncDue();
    await syncVoice();
  } catch (e) {
    bb("sync", "error", { reason, error: (e as Error).message });
  } finally {
    running = false;
    if (again) {
      again = false;
      setTimeout(() => void syncNow("queued"), 1500);
    }
  }
}

export function startSync(w: BrowserWindow, homeWindow: () => BrowserWindow | null = () => null) {
  win = w;
  home = homeWindow;
  moveAlong();
  let debounce: ReturnType<typeof setTimeout> | null = null;
  const soon = (reason: string) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(reason), 4000);
  };
  onLibraryChange(() => soon("library_change"));
  onStudyChange(() => soon("study_change"));
  onWorkChange(() => soon("work_change"));
  onClassesChange(() => soon("classes_change"));
  onDueChange(() => soon("due_change"));
  onVoiceChange(() => soon("voice_change"));
  onNotesChange((gone) => {
    if (gone) noteGone.save({ ...((noteGone.load() as Record<string, number> | null) ?? {}), [gone]: nowThere() });
    soon("notes_change");
  });
  onAccountChange(() => account().signedIn && void syncNow("signed_in"));
  setTimeout(() => void syncNow("startup"), 6000);
  setInterval(() => void syncNow("every_5_min"), 5 * 60e3);
  // the window's own kinds (game plans) go through the same exchange
  ipcMain.handle("milo:sync-exchange", (_e, kind: Kind | "chat", rows: SyncRow[]) =>
    kind === "chat" ? syncChats(askFrom(rows)) : kind === "gameplan" && Array.isArray(rows) ? exchange(kind, rows.slice(0, 200)) : null
  );
}
