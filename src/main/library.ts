// The class library: everything Milo makes (drawings, sheets, study sets, plans) is filed under the class
// you were working on, so "the cell diagram from bio last week" is one tap away. Stored on this Mac.

import { app, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { countTakes, joinAnswers } from "./lessonPlace";
import { readSafe, writeSafe } from "./safeFile";

export type LibApp = "sketch" | "sheet" | "study" | "planner" | /** a document and slides (docShape.ts) */ "doc" | "slides";
export type LibItem = {
  id: string;
  classId: string | null; // null = not filed under a class
  app: LibApp;
  title: string;
  created: number;
  updated: number;
  data: unknown; // the sketch / table / study set / plan itself
};

const APPS: LibApp[] = ["sketch", "sheet", "study", "planner", "doc", "slides"];
const MAX_ITEMS = 600; // past this the oldest drawings and plans go. Never a paper, slides, a table or a study set
const MAX_BYTES = 400_000; // per item (big SVG drawings fit; runaway data doesn't)
const MAX_BYTES_DOC = 1_400_000; // a paper or slides with a few pictures in them, and how it was before the last change

const file = () => path.join(app.getPath("userData"), "library.json");
const goneFile = () => path.join(app.getPath("userData"), "library-deleted.json");
let cache: LibItem[] | null = null;
// Deletes are remembered (for 60 days) so sync can tell your other Macs, and a deleted thing never comes back.
let gone: { id: string; at: number }[] | null = null;
const KEEP_GONE_MS = 60 * 86400e3;
function tombstones() {
  if (gone) return gone;
  return (gone = readSafe<{ id: string; at: number }[]>(goneFile, Array.isArray) ?? []);
}
// "Something changed": sync uses this to follow up a few seconds after you edit.
const listeners: (() => void)[] = [];
export const onLibraryChange = (fn: () => void) => listeners.push(fn);
let quiet = false; // while applying changes that came FROM sync, don't announce them back

function all(): LibItem[] {
  if (cache) return cache;
  return (cache = readSafe<LibItem[]>(file, Array.isArray) ?? []);
}
/** False: it isn't on the disk. */
function persist(): boolean {
  let ok = false;
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    const tmp = file() + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(cache ?? []));
    fs.renameSync(tmp, file()); // never leave a half-written library
    ok = true;
    const cutoff = Date.now() - KEEP_GONE_MS;
    gone = tombstones().filter((t) => t.at > cutoff).slice(-2000);
    writeSafe(goneFile(), JSON.stringify(gone));
  } catch (e) {
    bb("library", "save_failed", { error: (e as Error).message });
  }
  if (!quiet) for (const fn of listeners) fn();
  return ok;
}

/** Add a new item, or update it if `id` is given and exists. */
export function saveItem(input: Partial<LibItem> & { app: LibApp; data: unknown; /** when what they changed was last saved: an older page never writes over a newer thing */ base?: number }): LibItem | null {
  if (!APPS.includes(input.app)) return null;
  let size = JSON.stringify(input.data ?? null).length;
  const most = input.app === "doc" || input.app === "slides" ? MAX_BYTES_DOC : MAX_BYTES;
  // how it was before the last change is let go before the change itself is
  if (size > most && ["doc", "slides", "sheet"].includes(input.app) && (input.data as { was?: unknown } | null)?.was) {
    const { was: _was, ...rest } = input.data as { was?: unknown };
    input = { ...input, data: rest };
    size = JSON.stringify(rest).length;
  }
  if (size > most) {
    bb("library", "too_big", { app: input.app, size });
    return null;
  }
  const items = all();
  const now = Date.now();
  const i = input.id ? items.findIndex((x) => x.id === input.id) : -1;
  if (i >= 0) {
    const cur = items[i];
    if (typeof input.base === "number" && cur.updated > input.base) return null; // (it was changed since they opened it: the page looks again first)
    items[i] = {
      ...cur,
      title: String(input.title ?? cur.title).slice(0, 160),
      classId: input.classId === undefined ? cur.classId : input.classId,
      data: input.app === "study" ? countTakes(cur.data, input.data) : input.data,
      updated: now,
    };
    if (persist()) return items[i];
    items[i] = cur; // (not saved: not said to be)
    return null;
  }
  // A study set is only saved again to keep the student's place in it. Deleted meanwhile (here or on another Mac):
  // it stays deleted, it doesn't come back as a new, unfiled copy.
  if (input.id && ["study", "doc", "slides", "sheet"].includes(input.app)) return null;
  const item: LibItem = {
    id: `${input.app[0]}${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    classId: input.classId ?? null,
    app: input.app,
    title: String(input.title || "Untitled").slice(0, 160),
    created: now,
    updated: now,
    data: input.data,
  };
  items.unshift(item);
  const old = items.length > MAX_ITEMS ? [...items].reverse() /* (made in the same moment: the first one made) */.filter((x) => x !== item && (x.app === "sketch" || x.app === "planner")).sort((a, b) => a.updated - b.updated).slice(0, items.length - MAX_ITEMS) : [];
  if (old.length) cache = items.filter((x) => !old.includes(x));
  if (!persist()) {
    cache = items.filter((x) => x !== item);
    return null;
  }
  if (old.length) bb("library", "oldest_out", { n: old.length });
  bb("library", "saved", { app: item.app, filed: !!item.classId });
  return item;
}

export function listItems(f: { classId?: string | null | "all"; app?: LibApp | "all" } = {}): LibItem[] {
  return all()
    .filter((x) => f.classId === undefined || f.classId === "all" || x.classId === f.classId)
    .filter((x) => !f.app || f.app === "all" || x.app === f.app)
    .sort((a, b) => b.updated - a.updated);
}

export function moveItem(id: string, classId: string | null): LibItem | null {
  const it = all().find((x) => x.id === id);
  if (!it) return null;
  it.classId = classId;
  it.updated = Date.now();
  persist();
  return it;
}

let deleted = () => {};
/** What else goes when something is deleted. */
export const afterDelete = (f: () => void) => { deleted = f; };
export function deleteItem(id: string): boolean {
  const items = all();
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return false;
  items.splice(i, 1);
  tombstones().push({ id, at: Date.now() });
  persist();
  return true;
}

/** What comes over an item that is there, from a window or from another Mac, looked at before it is kept
 *  (studyLessonIpc.ts: main writes to a lesson too, the window's copy can be older, and an older Milo knows no lessons). */
type Said = { title?: string; data?: unknown };
let mend: (cur: LibItem, said: Said) => Said = (_cur, said) => said;
let mendRow: (cur: LibItem | undefined, row: LibItem) => LibItem = (_cur, row) => row;
export const onWindowSave = (fn: typeof mend) => void (mend = fn);
export const onRowIn = (fn: typeof mendRow) => void (mendRow = fn);

// ---- sync ----
export type SyncRow = { id: string; updated: number; deleted?: boolean; data?: unknown };
/** Everything here, plus remembered deletes, in sync's shape. */
export function librarySyncRows(): SyncRow[] {
  return [...all().map((x) => ({ id: x.id, updated: x.updated, data: x })), ...tombstones().map((t) => ({ id: t.id, updated: t.at, deleted: true }))];
}
/** Bring in newer versions from your other Macs (newest edit wins). */
export function applyLibraryRows(rows: SyncRow[]): number {
  const items = all();
  let n = 0;
  for (const r of rows) {
    if (r.id.startsWith("sm2:")) continue; // study memory rides on the same kind (studyStore.ts): not a library item, also when deleted
    const i = items.findIndex((x) => x.id === r.id);
    if (i >= 0 && items[i].updated >= r.updated) continue;
    if (r.deleted) {
      if (i < 0 && r.updated <= Date.now() - KEEP_GONE_MS) continue; // (an old delete of something that isn't here: nothing changed)
      if (i >= 0) items.splice(i, 1);
      if (!tombstones().some((t) => t.id === r.id)) tombstones().push({ id: r.id, at: r.updated });
      n++;
      continue;
    }
    const d = r.data as Partial<LibItem> | null;
    if (!d || !APPS.includes(d.app as LibApp)) continue;
    if (tombstones().some((t) => t.id === r.id && t.at >= r.updated)) continue; // deleted here after that edit
    let item = mendRow(items[i], { id: r.id, classId: d.classId ?? null, app: d.app as LibApp, title: String(d.title ?? "Untitled"), created: Number(d.created) || r.updated, updated: r.updated, data: d.data });
    // (answers given here that the newer one doesn't know: it gets them, and goes back up with them)
    const both = i >= 0 && item.app === "study" ? joinAnswers(items[i].data, item.data) : null;
    if (both) item = { ...item, data: both, updated: Math.max(Date.now(), item.updated + 1) };
    if (i >= 0) items[i] = item;
    else items.push(item);
    n++;
  }
  if (n) {
    items.sort((a, b) => b.updated - a.updated);
    quiet = true;
    persist();
    quiet = false;
  }
  return n;
}

/** How many things each class has, per app ("null" = not filed). */
export function counts(): Record<string, Record<LibApp, number>> {
  const out: Record<string, Record<LibApp, number>> = {};
  for (const it of all()) {
    const k = it.classId ?? "null";
    out[k] ??= { sketch: 0, sheet: 0, study: 0, planner: 0, doc: 0, slides: 0 };
    out[k][it.app]++;
  }
  return out;
}

/** These classes were removed: their things become unfiled instead of disappearing. How many. */
export function unfileClasses(classIds: string[]): number {
  const off = new Set(classIds), l = all().filter((x) => x.classId && off.has(x.classId));
  for (const it of l) (it.classId = null), it.updated++; // (one more, so the other devices hear of it, and anything changed there since still counts)
  if (l.length) persist();
  return l.length;
}
/** This class goes by another id now (classMerge.ts): what is filed under it goes along. How many. */
export function moveClass(from: string, to: string): number {
  const l = all().filter((x) => x.classId === from);
  for (const it of l) (it.classId = to), it.updated++;
  if (l.length) persist();
  return l.length;
}

export function registerLibrary() {
  ipcMain.handle("lib:save", (_e, item) => {
    const cur = item?.id && item.app === "study" ? all().find((x) => x.id === item.id) : undefined;
    return saveItem(cur ? { ...item, ...mend(cur, item) } : item);
  });
  ipcMain.handle("lib:list", (_e, f) => listItems(f ?? {}));
  ipcMain.handle("lib:move", (_e, id: string, classId: string | null) => moveItem(String(id), classId ? String(classId) : null));
  ipcMain.handle("lib:delete", (_e, id: string) => { const gone = deleteItem(String(id)); try { deleted(); } catch { /* the next launch does it */ } return gone; });
  ipcMain.handle("lib:counts", () => counts());
}
