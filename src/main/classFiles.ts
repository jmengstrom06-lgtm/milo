// "Use my class files for studying": the switch each class has, the kept index of its files, and the real D2L behind
// materialIndex.ts. The words of the files stay in this folder on this Mac: never synced, never logged. Off means off
// at once: nothing more is read, and what was kept is deleted.
import { app } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { syllabusOf } from "./classData";
import { contentTopics, courses, d2lOrigin, type Course } from "./d2l";
import { buildIndex, isPiece, type ClassIndex, type FileEntry, type IndexResult } from "./materialIndex";
import { signInPage } from "./officeText";
import { pdfPages } from "./pdfText";
import { readTopicKind } from "./syllabus";
import { courseForClass } from "./taskClass";

type ClassRef = { id: string; name: string; code: string };
const inData = (...p: string[]) => path.join(app.getPath("userData"), ...p);
/** A whole new file put in the old one's place, so a crash never leaves half of one. */
function replaceFile(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

// ---------- the switch ----------
/** `off`: classes whose files Milo leaves alone. `told`: classes he has said it for ("Milo reads your class files"). */
type Choices = { off: string[]; told: string[] };
/** A choice the disk would not take (it's full): it still holds until Milo quits. */
let unsaved: Choices | null = null;
/** Goes up each time a class is turned off, so a reading that was on its way stops even when it is turned on again. */
const turnedOff = new Map<string, number>();
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
function choices(): Choices {
  if (unsaved) return unsaved;
  try {
    const s = JSON.parse(fs.readFileSync(inData("class-files.json"), "utf8")) as Partial<Choices> | null;
    return { off: ids(s?.off), told: ids(s?.told) };
  } catch {
    return { off: [], told: [] };
  }
}
function keepChoices(c: Choices) {
  try {
    replaceFile(inData("class-files.json"), JSON.stringify(c, null, 1));
    unsaved = null;
  } catch (e) {
    unsaved = c;
    bb("class_files", "save_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
/** May Milo use this class's files for studying? Yes until the student says no. */
export function classFilesOn(classId: string | null): boolean {
  return !classId || !choices().off.includes(classId);
}
/** Told when a class's files are turned off, so what others made from them goes too (the Exam Map). */
const offListeners: ((classId: string) => void)[] = [];
export const onFilesOff = (fn: (classId: string) => void) => void offListeners.push(fn);
export function setClassFiles(classId: string, on: boolean): void {
  if (!on) for (const fn of offListeners) fn(classId);
  const c = choices();
  keepChoices({ ...c, off: on ? c.off.filter((x) => x !== classId) : [...new Set([...c.off, classId])] });
  if (!on) forgetIndex(classId);
  bb("class_files", "switch", { class: classId, on });
}
/** Delete what is kept of a class's files (they were turned off, or the class was removed). A reading that is going on
 *  stops and keeps nothing. */
export function forgetIndex(classId: string): void {
  turnedOff.set(classId, (turnedOff.get(classId) ?? 0) + 1);
  for (const f of [indexFile(classId), `${indexFile(classId)}.tmp`]) {
    try {
      fs.rmSync(f, { force: true });
    } catch (e) {
      bb("class_files", "delete_failed", { error: (e as Error).message.slice(0, 80) });
    }
  }
}
/** Has Milo not used this class's files yet? Asking doesn't change it. */
export const neverUsed = (classId: string): boolean => !choices().told.includes(classId);
/** True the first time for a class, then false. */
export function firstUse(classId: string): boolean {
  const c = choices();
  if (c.told.includes(classId)) return false;
  keepChoices({ ...c, told: [...c.told, classId] });
  return true;
}

// ---------- the kept index ----------
/** One file per class. An id that isn't a plain file name gets a safe one of its own, so it can't leave the folder. */
export function classFileName(classId: string): string {
  const plain = /^[a-z0-9_-]{1,80}$/.test(classId);
  const name = plain ? classId : `${classId.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40)}-${createHash("sha1").update(classId).digest("hex").slice(0, 16)}`;
  return `${name}.json`;
}
const indexFile = (classId: string) => inData("material-index", classFileName(classId));
export function loadIndex(classId: string): ClassIndex | null {
  try {
    const ix = JSON.parse(fs.readFileSync(indexFile(classId), "utf8")) as ClassIndex;
    if (ix?.v !== 1 || ix.classId !== classId || !Array.isArray(ix.files)) return null;
    return { ...ix, files: ix.files.map(sound).filter((f): f is FileEntry => !!f) };
  } catch {
    return null;
  }
}
/** An entry from disk with only its sound pieces. One that lost some is read again on the next build; one that isn't an
 *  entry at all is as if it was never read. */
function sound(f: FileEntry | null): FileEntry | null {
  if (!f || [f.key, f.title, f.path, f.url, f.stamp].some((x) => typeof x !== "string") || typeof f.at !== "number" || !["ok", "unreadable"].includes(f.status) || !["d2l", "syllabus", "note", "mine"].includes(f.source)) return null;
  if (!Array.isArray(f.pieces) || !Array.isArray(f.units) || !f.units.every((u) => typeof u === "number")) return null;
  const pieces = f.pieces.filter((p) => isPiece(p, f.key));
  return pieces.length === f.pieces.length ? f : { ...f, pieces, stamp: "damaged" };
}
/** Never writes for a class that is off, whoever asks. */
export function saveIndex(ix: ClassIndex): void {
  if (!classFilesOn(ix.classId)) return;
  try {
    replaceFile(indexFile(ix.classId), JSON.stringify(ix));
  } catch (e) {
    bb("class_files", "index_save_failed", { error: (e as Error).message.slice(0, 80) });
  }
}

// ---------- reading a class ----------
type SavedNote = { id: string; title: string; course: string; body: string; updated: number; kind?: string };
/** Is this saved note filed under this class? (pure) */
export function noteOfClass(n: { course?: string }, k: { name: string; code: string }): boolean {
  const c = (n.course || "").toLowerCase();
  return !!c && [k.name, k.code].filter(Boolean).some((w) => c === w.toLowerCase() || c.includes(w.toLowerCase()));
}
/** The student's own notes for a class: never a guide Milo made (that would be Milo quoting himself). */
function notesOf(k: ClassRef) {
  try {
    const all = JSON.parse(fs.readFileSync(inData("notes.json"), "utf8")) as SavedNote[];
    return all.filter((n) => n?.id && n.kind !== "guide" && noteOfClass(n, k)).map((n) => ({ id: String(n.id), title: String(n.title ?? ""), body: String(n.body ?? ""), updated: Number(n.updated) || 0 }));
  } catch {
    return [];
  }
}
/** A promise, or an error when it takes longer than `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_r, no) => (t = setTimeout(() => no(new Error("slow")), ms)))]).finally(() => clearTimeout(t));
}
/** The address inside this school's D2L; another site's stays whole (and is left out by the index). */
function inside(portal: string, url: string): string {
  try {
    const u = new URL(url);
    return u.origin === new URL(d2lOrigin(portal)).origin ? u.pathname + u.search : url;
  } catch {
    return url;
  }
}

/** Folders with one file per class, named by classFileName: the index, and the Exam Map (examMapStore.ts). */
const PER_CLASS = ["material-index", "exam-map"];
/** Told which classes are left, so what is being made for a removed one is not kept. */
const sweepListeners: ((classIds: string[]) => void)[] = [];
export const onClassesSwept = (fn: (classIds: string[]) => void) => void sweepListeners.push(fn);
/** What is kept for classes the student no longer has goes: when Milo starts, and whenever the class list changes (here, or
 *  on another Mac). Nothing is touched when the list itself can't be read. */
export function sweepRemovedClasses(): void {
  let classes: string[];
  try {
    const s = JSON.parse(fs.readFileSync(inData("classes.json"), "utf8")) as { classes?: { id?: unknown }[] };
    if (!Array.isArray(s?.classes)) return;
    classes = s.classes.map((c) => String(c?.id));
  } catch {
    return;
  }
  for (const id of going.keys()) if (!classes.includes(id)) forgetIndex(id); // (being read right now: that stops)
  for (const fn of sweepListeners) fn(classes);
  const keep = new Set(classes.map(classFileName));
  for (const folder of PER_CLASS) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(inData(folder));
    } catch {
      /* nothing kept yet */
    }
    for (const n of names) if (!keep.has(n)) {
      try {
        fs.rmSync(inData(folder, n), { force: true });
        bb("class_files", "swept", { folder });
      } catch (e) {
        bb("class_files", "delete_failed", { error: (e as Error).message.slice(0, 80) });
      }
    }
  }
}

/** The reading of each class that is going on, and which turn of its switch it belongs to. */
const going = new Map<string, { turn: number; run: Promise<IndexResult | { off: true } | { offline: true }> }>();
/** Bring a class's index up to date from D2L. Nothing is read when its files are off, and nothing is lost when D2L
 *  can't be reached. */
export async function indexClass(portal: string, k: ClassRef, o: { progress?: (done: number, total: number) => void } = {}): Promise<IndexResult | { off: true } | { offline: true }> {
  // (one that was turned off half way ends first, so its last step can't mix with a new one's)
  for (let g = going.get(k.id); g; g = going.get(k.id)) {
    if (g.turn === (turnedOff.get(k.id) ?? 0)) return g.run;
    await g.run.catch(() => {});
  }
  if (!classFilesOn(k.id)) return { off: true };
  const turn = turnedOff.get(k.id) ?? 0;
  const run = readClass(portal, k, () => !classFilesOn(k.id) || (turnedOff.get(k.id) ?? 0) !== turn, o.progress).finally(() => going.delete(k.id));
  going.set(k.id, { turn, run });
  return run;
}
async function readClass(portal: string, k: ClassRef, stopped: () => boolean, progress?: (done: number, total: number) => void): Promise<IndexResult | { off: true } | { offline: true }> {
  const course = portal ? courseForClass({ ...k, subject: "other" }, await within(courses(portal), 8000).catch(() => [] as Course[])) : null;
  if (stopped()) return { off: true };
  if (!course) return { offline: true };
  const r = await buildIndex(k.id, {
    now: () => Date.now(),
    topics: async () => (await within(contentTopics(portal, course), 15000)).map((t) => ({ ...t, Url: inside(portal, String(t.Url ?? "")) })),
    // (a download ends by itself when it stalls; this only guards against one that never does)
    readFile: (t) => within(readTopicKind(portal, t), 185000),
    syllabus: async () => {
      const s = await within(syllabusOf(portal, course), 60000);
      const text = s?.text || (s?.pdf ? (await pdfPages(Buffer.from(s.pdf, "base64"))).pages.join("\n\n") : "");
      // (thrown, not "there is none", which would be remembered for a day)
      if (text && signInPage(text)) throw new Error("sign-in page");
      return text ? { title: s?.title || "Syllabus", text } : null;
    },
    notes: () => notesOf(k),
    load: loadIndex,
    save: (ix) => void (stopped() || saveIndex(ix)),
    log: (ev, data) => bb("study", ev, data),
    progress,
    stopped,
  });
  // turned off while it was reading: what it had is not handed on either
  return stopped() ? { off: true } : r;
}
