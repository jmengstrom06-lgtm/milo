// Two ids turned out to be one class (classMerge.ts): what this Mac has filed under the other id goes along to the one that stays,
// and notes, which go by the class's name, get its new name. Safe to do again: what has moved already isn't there any more.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { classFileName } from "./classFiles";
import { moveRule } from "./classRulesStore";
import { prefs, setPrefs } from "./prefs";
import { readSafe, writeSafe } from "./safeFile";

const at = (...p: string[]) => path.join(app.getPath("userData"), ...p);
/** Everywhere in it that says exactly this id. */
const swap = (v: unknown, from: string, to: string): unknown => (v === from ? to : Array.isArray(v) ? v.map((x) => swap(x, from, to)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "classId" || typeof x === "object" ? swap(x, from, to) : x])) : v);

export function moveClassFiles(from: string, to: string): void {
  if (from === to) return;
  const doing = (what: string, f: () => void) => { try { f(); } catch (e) { bb("classes", "move_failed", { what, error: (e as Error).message.slice(0, 80) }); } };
  // its kept files and its exam map (with what the student said about the exam): one file each
  for (const dir of ["material-index", "exam-map"]) doing(dir, () => {
    const a = at(dir, classFileName(from)), b = at(dir, classFileName(to));
    if (!fs.existsSync(a)) return;
    if (fs.existsSync(b)) return; // (both have one: the one of the class that stays counts)
    const v = readSafe<object>(a);
    if (v) writeSafe(b, JSON.stringify(swap(v, from, to))), fs.rmSync(a, { force: true });
  });
  doing("class-files", () => {
    const c = readSafe<{ off?: string[]; told?: string[] }>(at("class-files.json"));
    if (c && [...(c.off ?? []), ...(c.told ?? [])].includes(from)) writeSafe(at("class-files.json"), JSON.stringify({ off: [...new Set((c.off ?? []).map((x) => (x === from ? to : x)))], told: [...new Set((c.told ?? []).map((x) => (x === from ? to : x)))] }, null, 1));
  });
  doing("rules", () => moveRule(from, to));
  doing("scores", () => {
    const s = readSafe<Record<string, { classId?: string; exam?: string }>>(at("exam-scores.json"));
    if (!s || !Object.values(s).some((e) => e?.classId === from)) return;
    const out: typeof s = {};
    for (const [k, e] of Object.entries(s)) if (e?.classId !== from) out[k] = e;
    for (const e of Object.values(s)) if (e?.classId === from) out[`${to}|${e.exam}`] ??= { ...e, classId: to };
    writeSafe(at("exam-scores.json"), JSON.stringify(out, null, 1));
  });
  doing("lectures", () => {
    for (const f of fs.existsSync(at("lectures")) ? fs.readdirSync(at("lectures")) : []) {
      const file = at("lectures", f, "meta.json"), m = fs.existsSync(file) ? readSafe<{ classId?: string }>(file) : null;
      if (m?.classId === from) writeSafe(file, JSON.stringify({ ...m, classId: to }));
    }
  });
  doing("prefs", () => {
    const p = prefs();
    if (p.noRecord.includes(from)) setPrefs({ noRecord: [...p.noRecord.filter((x) => x !== from), to] });
    else if (p.okRecord.includes(from) && !p.noRecord.includes(to)) setPrefs({ okRecord: [...p.okRecord.filter((x) => x !== from), to] });
  });
}
/** Notes go by the class's name. */
export function renameNotes(from: string, to: string): void {
  try {
    const l = readSafe<{ course?: string }[]>(at("notes.json"), Array.isArray), is = (n: { course?: string }) => typeof n?.course === "string" && n.course.toLowerCase() === from.toLowerCase() && n.course !== to;
    if (l?.some(is)) writeSafe(at("notes.json"), JSON.stringify(l.map((n) => (is(n) ? { ...n, course: to } : n))));
  } catch (e) {
    bb("classes", "notes_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
