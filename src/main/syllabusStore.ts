// Each class's syllabus, kept on this Mac once Milo has it (read from D2L, or a file the student gave him),
// so instructions that say "see the syllabus" can always be followed, instantly, without looking again.

import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";

export type StoredSyllabus = { title: string; text: string; pdf?: string; from: "d2l" | "file"; at: number };
const dir = () => path.join(app.getPath("userData"), "syllabi");
const file = (courseId: number) => path.join(dir(), `${courseId}.json`);

export function loadSyllabus(courseId: number): StoredSyllabus | null {
  try {
    return JSON.parse(fs.readFileSync(file(courseId), "utf8"));
  } catch {
    return null;
  }
}
export function saveSyllabus(courseId: number, s: Omit<StoredSyllabus, "at">) {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(file(courseId), JSON.stringify({ ...s, at: Date.now() }));
    bb("syllabus", "saved", { course: courseId, from: s.from, chars: s.text.length, pdf: !!s.pdf });
  } catch (e) {
    bb("syllabus", "save_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
