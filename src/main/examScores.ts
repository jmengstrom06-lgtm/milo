// What Milo said an exam would come to, and what it came to: userData/exam-scores.json, on this Mac only. What he said
// follows the answers until the exam, and then stays as it was, so nothing done later makes him look better.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { daysTo, type Estimate } from "./studyPlan";

/** score: null until the student says it. */
type Entry = { classId: string; exam: string; date: string; said: Estimate; score: number | "skipped" | null };
type Scores = Record<string, Entry>;
/** timed: its hour is known. */
export type ExamNow = { classId: string; exam: string; date: string; said: Estimate; timed: boolean };

const file = () => path.join(app.getPath("userData"), "exam-scores.json");
const keyOf = (classId: string, exam: string) => `${classId}|${exam}`;
function load(): Scores {
  try {
    const all = JSON.parse(fs.readFileSync(file(), "utf8")) as Scores;
    return Object.fromEntries(Object.entries(all && typeof all === "object" ? all : {}).filter(([, e]) => typeof e?.classId === "string" && typeof e.exam === "string" && Number.isFinite(Date.parse(e.date))));
  } catch {
    return {};
  }
}
function save(all: Scores): void {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(`${file()}.tmp`, JSON.stringify(all, null, 1));
    fs.renameSync(`${file()}.tmp`, file());
  } catch (e) {
    bb("study", "scores_save_failed", { error: (e as Error).message.slice(0, 80) });
  }
}

/** The exams ahead, as they stand now. */
export function noteExams(exams: ExamNow[], now: number): void {
  const was = load();
  const all: Scores = {};
  // one that is still ahead and that the maps no longer have was a mistake, or got another name: it is not asked about
  for (const [k, e] of Object.entries(was)) if (e.score !== null || daysTo(e.date, now) <= 0 || exams.some((x) => keyOf(x.classId, x.exam) === k)) all[k] = e;
  for (const x of exams) {
    const k = keyOf(x.classId, x.exam);
    const had = all[k];
    // the same name with its score in: only a later day makes it another exam
    if (had && had.score !== null && daysTo(x.date, Date.parse(had.date)) < 2) continue;
    // it has begun, or may have: with no hour known, what was said stands from the start of its day
    if (had && had.score === null && daysTo(x.date, now) === 0 && daysTo(had.date, now) === 0 && (!x.timed || Date.parse(x.date) < now)) continue;
    all[k] = { classId: x.classId, exam: x.exam, date: x.date, said: x.said, score: null };
  }
  if (JSON.stringify(all) !== JSON.stringify(was)) save(all);
}

/** The morning after, not the night. */
const MORNING = 6;
/** An exam whose day is over and that has no score yet (the latest one). */
export function examToAsk(classIds: string[], now: number): { classId: string; exam: string } | null {
  const last = new Date(now).getHours() < MORNING ? -1 : 0;
  const over = Object.values(load()).filter((e) => e.score === null && classIds.includes(e.classId) && daysTo(e.date, now) < last);
  over.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return over[0] ? { classId: over[0].classId, exam: over[0].exam } : null;
}

/** The student's score (also a new one in its place), or that they'd rather not say. Null: an exam Milo knows nothing of. */
export function keepScore(classId: string, exam: string, score: number | "skipped"): { said: Estimate } | null {
  const all = load();
  const k = keyOf(classId, exam);
  if (!Object.prototype.hasOwnProperty.call(all, k)) return null;
  save({ ...all, [k]: { ...all[k], score } });
  return { said: all[k].said };
}

/** Only these classes are left. */
export function forgetScoresBut(classIds: string[]): void {
  const all = load();
  const left = Object.fromEntries(Object.entries(all).filter(([, e]) => classIds.includes(e.classId)));
  if (Object.keys(left).length < Object.keys(all).length) save(left);
}
