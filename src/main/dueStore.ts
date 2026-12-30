// What is due, on this Mac (due.json): the dates the student typed, what they ticked off, and what a Mac last read from the
// school. The rules are in dueSync.ts; sync.ts exchanges it with the account. The windows ask over one channel, "milo:due".
import { app, BrowserWindow, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { clockAhead } from "./account";
import { log as bb } from "./blackbox";
import type { DueResult } from "./classData";
import { loadClasses } from "./classes";
import { classOfName } from "./classOf";
import { addDate, cleanDue, dropDate, dueItems, dueKey, editDate, moveDates, readHow, schoolFrom, tick, withSchool, type DueBook, type Typed } from "./dueSync";
import { readSafe, writeSafe } from "./safeFile";

const file = () => path.join(app.getPath("userData"), "due.json");
/** By the server's clock, so a tick on a Mac that runs behind doesn't lose to an older one. */
export const nowThere = () => Date.now() + (clockAhead() ?? 0);
let book: DueBook | null = null;
const listeners: (() => void)[] = [];
/** A date was typed, ticked or read here (not: came in from the account). */
export const onDueChange = (fn: () => void) => void listeners.push(fn);
const tell = () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("milo:due-changed"); };
export const dueBook = {
  get: (): DueBook => (book ??= cleanDue(readSafe(file))),
  /** false: it couldn't be written down, and nothing changed */
  set(b: DueBook): boolean {
    try {
      writeSafe(file(), JSON.stringify(b));
    } catch (e) {
      bb("due", "save_failed", { error: (e as Error).message.slice(0, 80) });
      return false;
    }
    book = b;
    tell();
    return true;
  },
};
const put = (b: DueBook): boolean => {
  if (b === dueBook.get()) return true;
  const ok = dueBook.set(b);
  if (ok) for (const fn of listeners) fn();
  return ok;
};

/** This Mac's own name, as the student gave it ("Jake's MacBook Air"). */
let macName = os.hostname().replace(/\.(?:local|lan|home)$/i, "").replace(/-/g, " ").slice(0, 60) || "My Mac";
export const thisMac = () => macName;
export function learnMacName() {
  if (process.platform === "darwin") execFile("/usr/sbin/scutil", ["--get", "ComputerName"], { timeout: 4000 }, (e, out) => void (!e && out.trim() && (macName = out.trim().slice(0, 60))));
}

const localIso = (d: Date) => { const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
/** A date with no zone is this Mac's own time; only a day is the end of that day. */
const instant = (iso?: string) => (iso ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T23:59` : iso) : NaN);
/** The school was really read, all of it: the phone may show it, with the time. */
export function schoolRead(portal: string, r: DueResult) {
  if (r.pending) return; // (some of it was still being asked: the whole list follows)
  try {
    const classes = loadClasses().classes, host = new URL(/^\w+:\/\//.test(portal) ? portal : `https://${portal}`).hostname, now = nowThere();
    const l = [...r.items, ...(r.closing ?? [])].map((x) => ({ ...x, done: x.done === true })), done = (r.covers.turnedIn ?? []).map((x) => ({ ...x, done: true, kind: "assignment", url: undefined as string | undefined }));
    const s = schoolFrom({ read: now, from: macName, host, items: [...l, ...done].map((x) => ({ title: x.title, course: x.course, classId: classOfName(x.course, classes)?.id ?? null, due_iso: x.due_iso, dueAt: instant(x.due_iso), kind: x.kind, done: x.done, url: x.url })) });
    const had = dueBook.get().school;
    // (the same as a few minutes ago: not sent again for the time alone. After 20 minutes it is, so the phone knows it is fresh)
    if (had && now - had.read < 20 * 60e3 && JSON.stringify(had.items) === JSON.stringify(s.items) && had.from === s.from) return;
    put(withSchool(dueBook.get(), s));
  } catch (e) {
    bb("due", "read_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
/** The school's list without what the student ticked off themselves: those count as turned in, for every list Milo makes here. */
export function withoutTicked<T extends DueResult>(r: T): T {
  const marks = dueBook.get().marks, off = (x: { course: string; title: string; due_iso?: string }) => marks[dueKey(x.course, x.title, x.due_iso)]?.done === true;
  const all = [...r.items, ...(r.closing ?? [])].filter(off);
  if (!all.length) return r;
  return { ...r, items: r.items.filter((x) => !off(x)), ...(r.closing ? { closing: r.closing.filter((x) => !off(x)) } : {}), covers: { ...r.covers, turnedIn: [...(r.covers.turnedIn ?? []), ...all.map((x) => ({ title: x.title, course: x.course, ...(x.due_iso ? { due_iso: x.due_iso } : {}), ticked: true as const }))] } };
}

export type DueRow = { /** a typed one's own id, or the name one from the school goes by */ key: string; title: string; course: string; classId: string | null; due: string; due_iso: string; dueAt: number; allDay: boolean; kind: string; done: boolean; typed: boolean };
export type DueSaid = { rows: DueRow[]; /** names of things from the school they ticked off */ ticked: string[]; how: "none" | "old" | "fresh"; read: number | null; from: string };
function said(): DueSaid {
  const b = dueBook.get(), how = readHow(b, nowThere());
  const words = (at: number, allDay: boolean) => new Date(at).toLocaleString("en-US", allDay ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return {
    rows: dueItems(b, loadClasses().classes).map((x) => ({ key: x.key, title: x.title, course: x.course, classId: x.classId, due: words(x.dueAt, x.allDay), due_iso: localIso(new Date(x.dueAt)), dueAt: x.dueAt, allDay: x.allDay, kind: x.kind, done: x.done, typed: x.typed })),
    ticked: Object.entries(b.marks).filter(([, m]) => m.done).map(([k]) => k), ...how,
  };
}
type Do = { do: "list" } | { do: "add"; typed: Typed } | { do: "edit"; id: string; typed: Partial<Typed> } | { do: "drop"; id: string } | { do: "tick"; key: string; done: boolean };
export function registerDue() {
  learnMacName();
  ipcMain.handle("milo:due", (_e, a: Do): { ok: boolean; said: DueSaid } => {
    const b = dueBook.get(), now = nowThere();
    let n: DueBook | null = b;
    if (a?.do === "add") n = addDate(b, a.typed, randomUUID(), now)?.book ?? null;
    else if (a?.do === "edit") n = b.mine[a.id] ? editDate(b, String(a.id), a.typed ?? {}, now) : null;
    else if (a?.do === "drop") n = dropDate(b, String(a.id), now);
    else if (a?.do === "tick") n = tick(b, String(a.key).slice(0, 400), a.done === true, now);
    const ok = !!n && put(n);
    return { ok, said: said() };
  });
}
/** A class that is another one now, or was removed: its typed dates go along. */
export function followDates(aka: Record<string, string>, off: string[], nowId: (id: string) => string) {
  let b = dueBook.get();
  for (const id of new Set(Object.values(b.mine).map((m) => m.classId))) if (id) b = aka[id] ? moveDates(b, id, nowId(id)) : off.includes(id) ? moveDates(b, id, null) : b;
  if (b !== dueBook.get()) put(b);
}
