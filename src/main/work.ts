// The work Milo brings home: every homework he answers is saved on this Mac first, whether Home base is open or not, and
// Home base reads it from here. (Before Dec 25 2026 the answers lived only on the card on screen: closed, they were gone.)
// It holds homework answers: with an email it is in the student's own account too, so it is on every device (workSync.ts), and
// it goes nowhere else.
import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { readSafe, writeSafe } from "./safeFile";

export type WorkLine = { label: string; answer: string; filled: boolean; /** he wants the student to look at this one */ check?: boolean; /** when it was answered (0 or not there: from before that was kept, so older than any that has a time) */ at?: number };
export type WorkItem = {
  id: string;
  title: string;
  course: string;
  classId: string | null;
  /** which homework it is (its address), "" = not known. "Now do the rest" of the same one adds to it. */
  of: string;
  /** what the student asked for */
  said: string;
  lines: WorkLine[];
  at: number;
  updated: number;
  /** one problem worked out step by step, that the student saved from the card: the lines are the steps, then the answer */
  solved?: boolean;
};
export type WorkSaid = { title?: string; course?: string; classId?: string | null; of?: string; said?: string; lines?: unknown; check?: unknown; solved?: boolean };

export const MAX_ITEMS = 200;
const MAX_LINES = 200;
/** the same homework, asked about again within this time, is the same piece of work */
const SAME_MS = 12 * 3600e3;
const text = (x: unknown, most: number) => String(x ?? "").replace(/\s+\n/g, "\n").trim().slice(0, most);

/** The lines as they are kept: named, with an answer, each label once (the newest answer wins). */
export function cleanLines(raw: unknown, check: unknown = []): WorkLine[] {
  const look = new Set((Array.isArray(check) ? check : []).map((x) => text(x, 200)));
  const out = new Map<string, WorkLine>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const label = text((r as WorkLine)?.label, 200);
    if (!label) continue;
    const answer = text((r as WorkLine)?.answer, 8000);
    const at = (r as WorkLine)?.at;
    out.set(label, { label, answer, filled: !!(r as WorkLine)?.filled, ...(typeof at === "number" && at > 0 ? { at } : {}), ...(look.has(label) || !answer ? { check: true } : {}) });
  }
  return [...out.values()].slice(0, MAX_LINES);
}

/** One piece as it is kept and sent, whoever it comes from. Null: it isn't one. */
export function cleanItem(v: unknown, id?: string): WorkItem | null {
  const x = v as Partial<WorkItem> | null, num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
  if (!x || typeof x !== "object" || typeof (id ?? x.id) !== "string" || !Array.isArray(x.lines)) return null;
  const lines = cleanLines(x.lines, x.lines.flatMap((l) => (l?.check ? [l.label] : []))).map((l) => ({ ...l, at: l.at ?? 0 }));
  return lines.length ? { id: id ?? x.id!, title: text(x.title, 160) || "Homework", course: text(x.course, 120), classId: typeof x.classId === "string" ? x.classId : null, of: text(x.of, 500), said: text(x.said, 400), lines, at: num(x.at) || num(x.updated), updated: num(x.updated), ...(x.solved ? { solved: true } : {}) } : null;
}

type Disk = { load: () => WorkItem[]; save: (all: WorkItem[]) => boolean };
/** The store itself, without Electron, so its rules can be tested. */
export function makeWork(disk: Disk, o: { now?: () => number; onChange?: () => void; /** one was deleted, by the student */ onRemove?: (id: string) => void } = {}) {
  const now = o.now ?? Date.now;
  let all: WorkItem[] | null = null;
  const items = () => (all ??= disk.load().filter((x) => x && typeof x.id === "string" && Array.isArray(x.lines)));
  const keep = (next: WorkItem[]) => {
    const ok = disk.save(next);
    all = next; // what is on screen stays right even when the disk is full; `ok` tells the caller the truth
    o.onChange?.();
    return ok;
  };
  let n = 0;
  return {
    list: () => [...items()].sort((a, b) => b.updated - a.updated),
    /** Saves a finished piece of work. null = there was nothing to save. `ok` false = it is not on the disk. */
    save(s: WorkSaid): { ok: boolean; item: WorkItem } | null {
      const lines = cleanLines(s.lines, s.check);
      if (!lines.length) return null;
      const from = now(), of = text(s.of, 500);
      const old = of ? items().find((x) => x.of === of && from - x.updated < SAME_MS) : undefined;
      const t = Math.max(from, (old?.updated ?? 0) + 1); // (after what is there, also when that came from a device whose clock is ahead)
      const labels = new Set(lines.map((l) => l.label));
      const item: WorkItem = {
        id: old?.id ?? `w${t.toString(36)}${(n++).toString(36)}`,
        title: text(s.title, 160) || old?.title || "Homework",
        course: text(s.course, 120) || old?.course || "",
        classId: s.classId ?? old?.classId ?? null,
        of,
        said: text(s.said, 400),
        ...(s.solved ? { solved: true } : {}),
        // "only problem 16", then "now do the rest": both are there, in the order he did them
        lines: [...(old?.lines ?? []).filter((l) => !labels.has(l.label)), ...lines.map((l) => ({ ...l, at: t }))].slice(-MAX_LINES),
        at: old?.at ?? t,
        updated: t,
      };
      return { ok: keep([item, ...items().filter((x) => x.id !== item.id)].slice(0, MAX_ITEMS)), item };
    },
    remove(id: string): boolean {
      const left = items().filter((x) => x.id !== id);
      return left.length === items().length ? false : (o.onRemove?.(id), keep(left));
    },
    /** This class goes by another id now: its homework goes along. */
    moveClass(from: string, to: string): void {
      if (items().some((x) => x.classId === from)) keep(items().map((x) => (x.classId === from ? { ...x, classId: to, updated: x.updated + 1 } : x)));
    },
    /** These classes were removed: their homework stays, unfiled. */
    unfile(classIds: string[]): void {
      const off = new Set(classIds), is = (x: WorkItem) => !!x.classId && off.has(x.classId);
      if (items().some(is)) keep(items().map((x) => (is(x) ? { ...x, classId: null, updated: x.updated + 1 } : x)));
    },
    /** From the student's other devices: joined with what is here. False: it isn't on the disk. */
    take(put: WorkItem[], drop: string[], join: (a: WorkItem, b: WorkItem) => WorkItem): boolean {
      const by = new Map(items().filter((x) => !drop.includes(x.id)).map((x) => [x.id, x]));
      for (const x of put) by.set(x.id, by.has(x.id) ? join(by.get(x.id)!, x) : x);
      return keep([...by.values()].sort((a, b) => b.updated - a.updated).slice(0, MAX_ITEMS));
    },
  };
}

const file = () => path.join(app.getPath("userData"), "work.json");
/** The ones they deleted that their account hasn't been told about yet. */
const goneFile = () => path.join(app.getPath("userData"), "work-deleted.json");
export const workGone = (): string[] => (readSafe<string[]>(goneFile(), Array.isArray) ?? []).filter((x) => typeof x === "string");
const setGone = (l: string[]) => {
  try {
    writeSafe(goneFile(), JSON.stringify(l.slice(-1000)));
  } catch (e) {
    bb("work", "gone_failed", { error: (e as Error).message });
  }
};
export const workGoneOk = (ids: string[]) => setGone(workGone().filter((x) => !ids.includes(x)));
const listeners: (() => void)[] = [];
export const onWorkChange = (fn: () => void) => listeners.push(fn);
export const work = makeWork(
  {
    load: () => {
      try {
        const raw = JSON.parse(fs.readFileSync(file(), "utf8"));
        return Array.isArray(raw) ? (raw as WorkItem[]) : [];
      } catch {
        return [];
      }
    },
    save: (all) => {
      try {
        writeSafe(file(), JSON.stringify(all)); // (on the disk before the account's side of it is written down)
        return true;
      } catch (e) {
        bb("work", "save_failed", { error: (e as Error).message });
        return false;
      }
    },
  },
  {
    onRemove: (id) => setGone([...workGone(), id]),
    onChange: () => {
      for (const fn of listeners) fn();
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("milo:work");
    },
  }
);

/** `about`: which homework it was, as main knows it (the overlay only has the answers). */
export function registerWork(about: (whole: boolean) => Promise<Pick<WorkSaid, "title" | "course" | "classId" | "of">>) {
  ipcMain.handle("milo:work-list", () => work.list());
  ipcMain.handle("milo:work-remove", (_e, id: string) => work.remove(String(id)));
  ipcMain.handle("milo:work-save", async (_e, s: WorkSaid & { whole?: boolean }) => {
    // Saved from the card by the student's own click: the class is the one they picked, and it is always a piece of its own.
    if (s?.solved === true) {
      const r = work.save({ lines: s.lines, said: s.said, title: s.title, course: s.course, classId: typeof s.classId === "string" ? s.classId : null, solved: true });
      bb("work", "solved_saved", { n: r?.item.lines.length ?? 0, ok: !!r?.ok, filed: !!r?.item.classId });
      return r?.ok ? r.item.id : false;
    }
    const known = await about(!!s?.whole).catch(() => ({})); // no name for it is no reason to lose the answers
    const r = work.save({ lines: s?.lines, check: s?.check, said: s?.said, ...known });
    bb("work", "saved", { n: r?.item.lines.length ?? 0, ok: !!r?.ok, filed: !!r?.item.classId });
    return !!r?.ok;
  });
}
