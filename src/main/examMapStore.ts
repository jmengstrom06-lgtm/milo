// The kept Exam Map of each class, the student's own answers about it, and the real D2L behind examMap.ts. One file per
// class in userData/exam-map, on this Mac only: never synced, and the words in it never reach a log.
import { app } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { readClasses, syllabusOf } from "./classData";
import { classFilesOn, firstUse, indexClass, loadIndex, onFilesOff } from "./classFiles";
import type { GuideDeps } from "./classGuide";
import { guideDeps } from "./classGuideWire";
import { courses, d2lOrigin, type Course } from "./d2l";
import { examMap, type ExamMap, type MapInput, type StudentSaid } from "./examMap";
import { examKey } from "./examText";
import { signInPage } from "./officeText";
import { pdfPages } from "./pdfText";
import { courseForClass, type TaskClass } from "./taskClass";

type ClassRef = { id: string; name: string; code: string; subject?: TaskClass["subject"] };
/** What D2L last said, kept so an answer of the student makes the map again without asking D2L. */
type Sources = Pick<MapInput, "calendar" | "quizzes" | "announcements" | "syllabus" | "graded"> & { /** a part didn't come: what is made of it is old from the start */ holes?: true };
/** `saidFor`: the exam the student's answers are about. `been`: exams whose day is over. `site`: the school's D2L, the only place its files may open. */
type Kept = { v: 1; classId: string; map: ExamMap | null; said: StudentSaid; saidFor: string; been: string[]; sources: Sources | null; site: string };

// ---------- the file ----------
const folder = () => path.join(app.getPath("userData"), "exam-map");
/** An id that isn't a plain file name gets a safe one of its own, so it can't leave the folder. */
const fileName = (id: string) => (/^[a-z0-9_-]{1,80}$/.test(id) ? `${id}.json` : `${id.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40)}-${createHash("sha1").update(id).digest("hex").slice(0, 16)}.json`);
const isMap = (m: ExamMap | null | undefined): m is ExamMap =>
  m?.v === 1 && Array.isArray(m.files) && Array.isArray(m.news) && Array.isArray(m.topics) && m.topics.every((t) => typeof t?.key === "string" && typeof t.name === "string" && !!t.said && Array.isArray(t.files) && t.files.every((f) => typeof f?.key === "string" && Array.isArray(f.pieces)));
function load(classId: string): Kept {
  const none: Kept = { v: 1, classId, map: null, said: {}, saidFor: "", been: [], sources: null, site: "" };
  try {
    const k = JSON.parse(fs.readFileSync(path.join(folder(), fileName(classId)), "utf8")) as Kept;
    if (k?.v !== 1 || k.classId !== classId) return none;
    return { ...none, ...k, map: isMap(k.map) ? k.map : null, said: k.said && typeof k.said === "object" ? k.said : {}, been: Array.isArray(k.been) ? k.been : [] };
  } catch {
    return none;
  }
}
function keep(classId: string, part: Partial<Kept>): void {
  const file = path.join(folder(), fileName(classId));
  try {
    fs.mkdirSync(folder(), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...load(classId), ...part }));
    fs.renameSync(`${file}.tmp`, file); // never half a map
  } catch (e) {
    bb("exam_map", "save_failed", { error: (e as Error).message.slice(0, 80) });
  }
}
export const loadMap = (classId: string): ExamMap | null => load(classId).map;
export const saveMap = (m: ExamMap): void => keep(m.classId, { map: m });
export const loadSaid = (classId: string): StudentSaid => load(classId).said;
export const saveSaid = (classId: string, said: StudentSaid): void => keep(classId, { said, saidFor: said.exam ? "" : examOf(load(classId).map) });
export const mapSite = (classId: string): string => load(classId).site;
const examOf = (m: ExamMap | null) => (m?.exam ? examKey(m.exam.name) : "");

/** Its files were turned off: no name and no piece of them stays in the map. */
export function forgetMapFiles(classId: string): void {
  const m = loadMap(classId);
  if (!m) return;
  saveMap({ ...m, topics: m.topics.filter((t) => t.said.from !== "file").map((t) => ({ ...t, files: [], covered: false })), files: [], news: [], newsAt: 0, blind: "off" });
  make(classId, "off"); // (a chapter that a folder gave its name is a number again)
}
onFilesOff(forgetMapFiles);

/** Goes up when a class is removed, so a refresh that was on its way doesn't bring its map back. */
const removed = new Map<string, number>();
/** Only these classes are left: the maps of all others go. */
export function forgetMapsBut(classIds: string[]): void {
  const stay = new Set(classIds.map(fileName));
  for (const id of going.keys()) if (!classIds.includes(id)) removed.set(id, (removed.get(id) ?? 0) + 1);
  let files: string[] = [];
  try {
    files = fs.readdirSync(folder());
  } catch {
    /* no map yet */
  }
  for (const f of files) {
    if (stay.has(f.replace(/\.tmp$/, "")) && !f.endsWith(".tmp")) continue;
    try {
      fs.rmSync(path.join(folder(), f), { force: true });
    } catch (e) {
      bb("exam_map", "delete_failed", { error: (e as Error).message.slice(0, 80) });
    }
  }
}

// ---------- making it ----------
/** The map from what is on this Mac: D2L's last word, the kept index, the student's answers. `how`: without the files.
 *  Null: there is nothing to make it from yet. */
function make(classId: string, how?: "off" | "unread"): ExamMap | null {
  const k = load(classId);
  if (!k.sources && !Object.keys(k.said).length) return null;
  const now = Date.now();
  const over = k.map?.exam?.date && new Date(k.map.exam.date).setHours(23, 59, 59) < now ? [k.map.exam.name] : [];
  const been = [...new Set([...k.been, ...over])].slice(-20);
  const filesOn = how !== "off" && classFilesOn(classId);
  const { holes: _holes, ...sources } = k.sources ?? { calendar: [], quizzes: [], announcements: [], syllabus: "", graded: [] };
  const input: MapInput = { ...sources, classId, now, index: filesOn && !how ? loadIndex(classId) : null, filesOn, been, said: k.said, prev: how === "off" ? null : k.map };
  let said = k.said;
  let m = examMap(input);
  // the answers were about another exam (that one is over): they don't count for this one, the skips neither
  if (k.saidFor && m.exam && examKey(m.exam.name) !== k.saidFor && Object.keys(said).length) {
    said = {};
    m = examMap({ ...input, said });
  }
  // D2L has a day of its own now, and that one is used
  if (said.date && m.exam && m.exam.dateFrom !== "student") {
    const { date: _over, ...rest } = said;
    said = rest;
  }
  if (!k.sources || k.sources.holes || how === "unread") m = { ...m, at: 0 }; // old from the start: it is made again as soon as it can be
  keep(classId, { map: m, said, been, saidFor: Object.keys(said).length ? examOf(m) : "" });
  return m;
}
/** The student answered, or added a file: the map again, without D2L. */
export const remakeMap = (classId: string): ExamMap | null => make(classId);

const within = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_r, no) => (t = setTimeout(() => no(new Error("slow")), ms)))]).finally(() => clearTimeout(t));
};
/** What D2L says about a class's exams, read the way the study guide reads it. Null: D2L can't be reached. */
async function readSources(portal: string, k: ClassRef, had: Kept): Promise<Sources | null> {
  const ref: TaskClass = { id: k.id, name: k.name, code: k.code, subject: k.subject ?? "other" };
  const d = await guideDeps(portal, ref, { notes: () => [], saveNote: () => ({ id: "" }), linkNote: () => {} }, () => {});
  if (!d.d2l) return null;
  const missed = new Set<string>();
  const or = <T>(what: string, p: Promise<T>, none: T) => p.catch(() => (missed.add(what), none));
  const course = courseForClass(ref, await courses(portal).catch(() => [] as Course[]));
  const [calendar, quizzes, announcements, syllabus, graded] = await Promise.all([
    or("calendar", d.calendar(), []),
    or("quiz", d.quizzes(), []),
    or("announcement", d.announcements(), []),
    or("syllabus", syllabusWords(d, portal, course), ""),
    course ? within(readClasses(portal, course.name), 25000).then((s) => s.classes.filter((c) => c.course.id === course.id).flatMap((c) => c.grades.filter((g) => g.score !== null).map((g) => g.name)), () => []) : [],
  ]);
  // a part that didn't come, and the kept map stands on it: that map is better than one with a hole in it
  const stands = new Set<string | null | undefined>([had.map?.exam?.dateFrom, ...(had.map?.topics ?? []).map((t) => t.said.from)]);
  if ((missed.has("calendar") && missed.has("quiz")) || [...missed].some((m) => stands.has(m))) return null;
  return { calendar, quizzes, announcements, syllabus: syllabus.slice(0, 300000), graded, ...(missed.has("calendar") ? { holes: true as const } : {}) };
}
/** The syllabus in words. (The guide leaves out one that is a PDF: here its pages are read.) */
async function syllabusWords(d: GuideDeps, portal: string, course: Course | null): Promise<string> {
  let text = (await d.syllabus())?.text ?? "";
  if (!text && course) {
    const s = await within(syllabusOf(portal, course), 20000);
    if (s?.pdf) text = (await pdfPages(Buffer.from(s.pdf, "base64"))).pages.join("\n\n");
  }
  if (text && signInPage(text)) throw new Error("sign-in page");
  return text;
}

export type Refreshed = ExamMap & { offline?: true };
export type RefreshOpts = { progress?: (done: number, total: number) => void };
const going = new Map<string, Promise<Refreshed>>();
/** Bring a class's map up to date from D2L. Two at the same time are one. D2L not reachable: the kept map, unchanged,
 *  with `offline`. */
export function refreshMap(portal: string, k: ClassRef, o: RefreshOpts = {}): Promise<Refreshed> {
  const now = going.get(k.id);
  if (now) return now;
  const run = refresh(portal, k, o).finally(() => going.delete(k.id));
  going.set(k.id, run);
  return run;
}
async function refresh(portal: string, k: ClassRef, o: RefreshOpts): Promise<Refreshed> {
  const t0 = Date.now();
  const turn = removed.get(k.id) ?? 0;
  const gone = () => (removed.get(k.id) ?? 0) !== turn;
  const empty: ExamMap = { v: 1, classId: k.id, at: 0, exam: null, topics: [], ask: "", files: [], news: [], newsAt: 0 };
  const had = load(k.id);
  const files = classFilesOn(k.id) ? indexClass(portal, k, { progress: o.progress }) : null;
  files?.catch(() => {}); // (looked at below)
  const sources = await readSources(portal, k, had).catch(() => null);
  if (!sources || gone()) {
    if (files && !gone()) await files.catch(() => null);
    return { ...(loadMap(k.id) ?? empty), offline: true };
  }
  keep(k.id, { sources, site: siteOf(portal) });
  // the first time: the exam and its topics are there at once, while the files are still being read
  if (!had.map && files) make(k.id, "unread");
  const read = await files?.catch(() => null);
  if (gone()) return { ...empty, offline: true };
  if (read && "index" in read && read.reached) firstUse(k.id);
  const m = make(k.id) ?? empty;
  bb("exam_map", "made", { class: k.id, exam: !!m.exam, date: !!m.exam?.date, topics: m.topics.length, covered: m.topics.filter((t) => t.covered).length, ask: m.ask, news: m.news.length, blind: m.blind ?? "", ms: Date.now() - t0 });
  return m;
}
function siteOf(portal: string): string {
  try {
    return new URL(d2lOrigin(portal)).origin;
  } catch {
    return "";
  }
}
