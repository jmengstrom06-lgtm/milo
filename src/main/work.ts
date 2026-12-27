// The work Milo brings home: every homework he answers is saved on this Mac first, whether Home base is open or not, and
// Home base reads it from here. (Before Dec 25 2026 the answers lived only on the card on screen: closed, they were gone.)
// Never synced and never sent anywhere: unlike the library, this file holds homework answers.
import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";

export type WorkLine = { label: string; answer: string; filled: boolean; /** he wants the student to look at this one */ check?: boolean };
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

const MAX_ITEMS = 200;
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
    out.set(label, { label, answer, filled: !!(r as WorkLine)?.filled, ...(look.has(label) || !answer ? { check: true } : {}) });
  }
  return [...out.values()].slice(0, MAX_LINES);
}

type Disk = { load: () => WorkItem[]; save: (all: WorkItem[]) => boolean };
/** The store itself, without Electron, so its rules can be tested. */
export function makeWork(disk: Disk, o: { now?: () => number; onChange?: () => void } = {}) {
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
      const t = now(), of = text(s.of, 500);
      const old = of ? items().find((x) => x.of === of && t - x.updated < SAME_MS) : undefined;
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
        lines: [...(old?.lines ?? []).filter((l) => !labels.has(l.label)), ...lines].slice(-MAX_LINES),
        at: old?.at ?? t,
        updated: t,
      };
      return { ok: keep([item, ...items().filter((x) => x.id !== item.id)].slice(0, MAX_ITEMS)), item };
    },
    remove(id: string): boolean {
      const left = items().filter((x) => x.id !== id);
      return left.length === items().length ? false : keep(left);
    },
  };
}

const file = () => path.join(app.getPath("userData"), "work.json");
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
        const tmp = file() + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
        fs.renameSync(tmp, file()); // never a half-written file
        return true;
      } catch (e) {
        bb("work", "save_failed", { error: (e as Error).message });
        return false;
      }
    },
  },
  {
    onChange: () => {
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
