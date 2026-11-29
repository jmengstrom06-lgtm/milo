// A paper in progress, kept on disk after every step. If the student stops it, quits Milo, the Mac sleeps or
// Google signs out at the last second, nothing is lost: Milo offers to finish it and writes only what's left.

import fs from "node:fs";
import path from "node:path";
import type { Answers, Spec } from "./assignmentSpec";
import { partsLeft, type WriteState } from "./assignmentWriter";
import type { OpenedAssignment } from "./assignmentOpen";

export type Saved = { v: 1; at: number; key: string; a: OpenedAssignment; spec: Spec; answers: Answers; studentName?: string; state: WriteState | null };
const KEEP_DAYS = 14;

let dir = "";
/** Where the file lives (set once at startup; tests point it at a temp folder). */
export function saveDir(d: string) {
  dir = d;
}
const file = () => path.join(dir, "writing-in-progress.json");

export function savePaper(s: Omit<Saved, "v" | "at">) {
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, at: Date.now(), ...s }));
  fs.renameSync(tmp, file()); // never a half-written file if Milo quits mid-save
}
export function loadPaper(now = Date.now()): Saved | null {
  if (!dir) return null;
  try {
    const s = JSON.parse(fs.readFileSync(file(), "utf8")) as Saved;
    if (s.v !== 1 || !s.a?.text || !s.spec?.parts?.length || now - s.at > KEEP_DAYS * 864e5) return null;
    return s;
  } catch {
    return null;
  }
}
export function clearPaper() {
  if (!dir) return;
  try {
    fs.rmSync(file(), { force: true });
  } catch {
    /* nothing to clear */
  }
}
/** What to tell the student about a saved paper: how far it got. (pure) */
export function pendingOf(s: Saved | null): { name: string; course: string; done: number; of: number } | null {
  if (!s) return null;
  const of = s.spec.parts.length;
  const done = s.state ? of - partsLeft(s.state).length : 0;
  return { name: s.a.name, course: s.a.course.short || s.a.course.name, done, of };
}
