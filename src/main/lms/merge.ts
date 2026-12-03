// A new scan of the LMS joins the class store safely. The rule: a failed read drops nothing. An item leaves the
// store only when every source that could list it was read successfully and none lists it any more.
//
// - The course list itself failed: keep the whole previous store (the caller just doesn't call this).
// - A course the (successful) course list no longer shows: gone (the student dropped it, the term ended).
// - A part of a course that couldn't be read this time (its name is in `unread`): the previous data for that part
//   stays, with its old read time, so the answer can say how old it is.
// - Turn-in status that couldn't be checked this time: an item keeps the status it had (unknown never erases
//   a known "turned in").

import type { ClassStore, CourseData, CoursePart, WorkItem } from "./model";

/** Which work items each `unread` name covers. Adapters use these names. */
const WORK_PARTS: Record<string, (w: WorkItem) => boolean> = {
  work: (w) => w.from === "item",
  assignments: (w) => w.from === "item" && (w.kind === "assignment" || w.kind === "exam"),
  quizzes: (w) => w.from === "item" && w.kind === "quiz",
  discussions: (w) => w.from === "item" && w.kind === "discussion",
  calendar: (w) => w.from === "calendar",
};
const PART_OF_UNREAD: Record<string, CoursePart> = { grades: "grades", announcements: "announcements", syllabus: "syllabus", calendar: "events" };

/** One course: the fresh read, with whatever couldn't be read this time carried over from the last read. (pure) */
export function mergeCourse(prev: CourseData | undefined, next: CourseData, at: number): CourseData {
  const readAt: Partial<Record<CoursePart, number>> = { ...(prev?.readAt ?? {}) };
  const failed = new Set(next.unread);
  for (const part of ["work", "grades", "announcements", "syllabus", "events"] as CoursePart[]) {
    const bad = part === "work" ? Object.keys(WORK_PARTS).some((k) => k !== "calendar" && failed.has(k)) : [...failed].some((u) => PART_OF_UNREAD[u] === part);
    if (!bad) readAt[part] = at;
  }
  if (!prev) return { ...next, readAt };
  const out: CourseData = { ...next, readAt };
  // work: keep the previous items of every source that failed (unless the fresh read has the same item)
  const keepIf = Object.entries(WORK_PARTS).filter(([k]) => failed.has(k)).map(([, f]) => f);
  const ids = new Set(next.work.map((w) => w.id));
  const kept = prev.work.filter((w) => !ids.has(w.id) && keepIf.some((f) => f(w)));
  const prevDone = new Map(prev.work.map((w) => [w.id, w.done]));
  const statusFailed = failed.has("turn-in status");
  out.work = [...next.work.map((w) => (statusFailed && w.done == null && prevDone.get(w.id) != null ? { ...w, done: prevDone.get(w.id)! } : w)), ...kept];
  if (failed.has("grades")) {
    out.grades = next.grades.length ? next.grades : prev.grades;
    out.categories = next.categories.length ? next.categories : prev.categories;
    out.reported = next.reported ?? prev.reported;
  }
  if (failed.has("announcements") && !next.announcements.length) out.announcements = prev.announcements;
  if (failed.has("syllabus") && !next.syllabus) out.syllabus = prev.syllabus;
  if (failed.has("calendar") && !next.events?.length && prev.events) out.events = prev.events;
  return out;
}

/** The fresh store, merged over the previous one (see the rules at the top). `prev` null = first read. (pure) */
export function mergeStore(prev: ClassStore | null, next: ClassStore): ClassStore {
  if (!prev || prev.source !== next.source) return { ...next, courses: next.courses.map((c) => mergeCourse(undefined, c, next.at)) };
  const old = new Map(prev.courses.map((c) => [c.course.id, c]));
  return { ...next, courses: next.courses.map((c) => mergeCourse(old.get(c.course.id), c, next.at)) };
}
