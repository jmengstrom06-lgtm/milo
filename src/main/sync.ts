// Sync: a student's class folders, class list, game plans and chats follow them to any device they sign in on.
// One row per item in Supabase (sync_items, each student sees only their own). Newest edit wins.
// (Chats are never "newest wins": chatSync.ts.)
// Runs after sign-in, at startup, a few seconds after any change, and every 5 minutes.

import { app, ipcMain, type BrowserWindow } from "electron";
import { log as bb } from "./blackbox";
import path from "node:path";
import { account, accountFull, clockAhead, mine, onAccountChange, rest, restAs, roomAgain, storageAs, userId } from "./account";
import { applyLibraryRows, librarySyncRows, onLibraryChange, type SyncRow } from "./library";
import { loadClasses, onClassesChange, saveClasses } from "./classes";
import { chatFiles } from "./chatFiles";
import { makeFileSync } from "./chatFileSync";
import { askFrom, makeChatSync, type ChatAsk, type ChatSay } from "./chatSync";
import { readSafe, writeSafe } from "./safeFile";
import { MAX_ITEMS, onWorkChange, work, workGone, workGoneOk } from "./work";
import { joinWork, makeWorkSync } from "./workSync";
import { applyStudyRows, onStudyChange, studySyncRows } from "./studyStore";

type Kind = "library" | "classes" | "gameplan";
type Remote = { item_id: string; updated: number | string; deleted: boolean; data?: unknown };

const q = (id: string) => `"${id.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Papers and slides too big for a server that hasn't been brought up to date: tried once each as they are, by themselves, so
 *  they never hold up the rest. */
const tooBig = new Set<string>();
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
  let batch: unknown[] = [];
  let bytes = 0, stuck = false;
  const flush = async () => {
    if (!batch.length) return true;
    const ok = await rest("sync_items?on_conflict=user_id,kind,item_id", { method: "POST", body: batch, prefer: "resolution=merge-duplicates,return=minimal" });
    batch = [];
    bytes = 0;
    return ok !== null;
  };
  for (const l of up) {
    const row = { user_id: uid, kind, item_id: l.id, updated: l.updated, deleted: !!l.deleted, data: l.deleted ? null : (l.data ?? null) };
    const size = JSON.stringify(row).length, as = `${uid} ${kind} ${l.id} ${l.updated}`;
    if (tooBig.has(as)) continue;
    if (size > 350_000) {
      if ((await restAs("sync_items?on_conflict=user_id,kind,item_id", { method: "POST", body: [row], prefer: "resolution=merge-duplicates,return=minimal" })).status >= 400) tooBig.add(as), bb("sync", "too_big", { kind, size });
      continue;
    }
    if (bytes + size > 1_500_000 || batch.length >= 40) if (!(await flush())) stuck = true;
    batch.push(row);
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
export const syncWork = makeWorkSync({ who: whoNow, rest: (p, i) => restAs(p, i), ...note("work-sync.json"), log: (what, d) => bb("sync", what, d), work: { list: () => work.list(), take: (put, drop) => work.take(put, drop, joinWork), gone: workGone, goneOk: workGoneOk, most: MAX_ITEMS } });

/** Their chats first; then, in the background, the files in them. */
async function syncChats(a: ChatAsk): Promise<ChatSay> {
  const r = await chats.exchange(a);
  if (r.state === "ok" && !r.want.length && !r.down.length && !r.more) void chatFileSync.look(a.files); // (the window and the account have the same chats now)
  if (r.goneOk.length) roomAgain();
  return { ...r, ...(chatFileSync.isFull() || accountFull() ? { full: true as const } : {}) };
}

let win: BrowserWindow | null = null;
let home: () => BrowserWindow | null = () => null;
let running = false;
let again = false;

/** Library + classes here in the main process; game plans live in the window, so it's told to sync its own. */
export async function syncNow(reason: string) {
  if (!account().signedIn || !mine()) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const changed: (Kind | "study")[] = [];
    // the study memory's rows travel as "library" rows (ids "sm2:..."): each side takes only its own
    const lib = await exchange("library", [...librarySyncRows(), ...studySyncRows()]);
    if (lib && applyLibraryRows(lib)) changed.push("library");
    if (lib && applyStudyRows(lib)) changed.push("study");

    const c = loadClasses();
    // classes set up before sync existed have no edit time: count them as very old, so a newer list elsewhere wins
    const stamp = c.updated || (c.classes.length ? 1 : 0);
    const cls = await exchange("classes", stamp ? [{ id: "all", updated: stamp, data: { classes: c.classes } }] : []);
    const newer = cls?.find((r) => r.id === "all" && !r.deleted);
    if (newer && Array.isArray((newer.data as { classes?: unknown })?.classes)) {
      saveClasses({ classes: (newer.data as { classes: never[] }).classes, active: c.active }, newer.updated);
      changed.push("classes");
    }
    if (lib === null) bb("sync", "offline", { reason });
    home()?.webContents.send("milo:sync-now", changed); // (Aevos: something Milo made on another device can be shown now)
    win?.webContents.send("milo:sync-now", changed); // the window syncs its game plans, and refreshes what changed
    await syncWork();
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
  let debounce: ReturnType<typeof setTimeout> | null = null;
  const soon = (reason: string) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(reason), 4000);
  };
  onLibraryChange(() => soon("library_change"));
  onStudyChange(() => soon("study_change"));
  onWorkChange(() => soon("work_change"));
  onClassesChange(() => soon("classes_change"));
  onAccountChange(() => account().signedIn && void syncNow("signed_in"));
  setTimeout(() => void syncNow("startup"), 6000);
  setInterval(() => void syncNow("every_5_min"), 5 * 60e3);
  // the window's own kinds (game plans) go through the same exchange
  ipcMain.handle("milo:sync-exchange", (_e, kind: Kind | "chat", rows: SyncRow[]) =>
    kind === "chat" ? syncChats(askFrom(rows)) : kind === "gameplan" && Array.isArray(rows) ? exchange(kind, rows.slice(0, 200)) : null
  );
}
