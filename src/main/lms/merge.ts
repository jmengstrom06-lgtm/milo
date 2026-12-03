// A new scan of the LMS joins the class store safely. The rule: a failed read drops nothing. An item leaves the
// store only when every source that could list it was read in full, that read passes the guard, and none lists it.
//
// - The course list itself failed: keep the whole previous store (the caller just doesn't call this).
// - The guard (the same one the D2L radar uses, lms/trust.ts): a source that comes back with nothing, or with under
//   half of what it listed before (when it listed 4 or more), is treated as a failed read: its previous items stay
//   and it is marked unread. The same guard applies to the course list.
// - A part of a course that couldn't be read this time (its name is in `unread`): the previous data for that part
//   stays, with its old read time, so the answer can say how old it is.
// - Identity: the same id, or the same title and kind of source due within SAME_ITEM_MS (2 hours), is one item.
// - Turn-in status the fresh read didn't give: the last known status stays while it is trusted (30 minutes, like the
//   radar); a known "turned in" stays until the LMS says otherwise.

import type { ClassStore, CourseData, CoursePart, WorkItem } from "./model";
import { doneNow, scanLooksComplete } from "./trust";
import { SAME_ITEM_MS } from "./when";

/** Which work items each `unread` name covers. Adapters use these names. */
const WORK_PARTS: Record<string, (w: WorkItem) => boolean> = {
  work: (w) => w.from === "item",
  assignments: (w) => w.from === "item" && (w.kind === "assignment" || w.kind === "exam"),
  quizzes: (w) => w.from === "item" && w.kind === "quiz",
  discussions: (w) => w.from === "item" && w.kind === "discussion",
  calendar: (w) => w.from === "calendar",
};
/** The sources the guard checks one by one (each is one list read from the LMS). */
const GUARDED = ["assignments", "quizzes", "discussions", "calendar"] as const;
const PART_OF_UNREAD: Record<string, CoursePart> = { grades: "grades", announcements: "announcements", syllabus: "syllabus", calendar: "events" };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const group = (w: WorkItem) => GUARDED.find((g) => WORK_PARTS[g](w)) ?? "other";
const dueOf = (w: WorkItem) => w.due ?? w.closes;
/** One item seen twice: the same id, or the same title and source due within 2 hours. (pure) */
export function sameWork(a: WorkItem, b: WorkItem): boolean {
  if (a.id === b.id) return true;
  if (group(a) !== group(b) || norm(a.title) !== norm(b.title)) return false;
  const x = dueOf(a);
  const y = dueOf(b);
  return x == null || y == null || Math.abs(x - y) <= SAME_ITEM_MS;
}

/** One course: the fresh read, with whatever couldn't be read this time carried over from the last read. (pure) */
export function mergeCourse(prev: CourseData | undefined, next: CourseData, at: number): CourseData {
  const failed = new Set(next.unread);
  // the guard: a source that shrank too much (or to nothing) failed, whatever it said
  if (prev)
    for (const g of GUARDED) {
      if (failed.has(g) || (g !== "calendar" && failed.has("work"))) continue;
      const before = prev.work.filter(WORK_PARTS[g]).length;
      const got = next.work.filter(WORK_PARTS[g]).length;
      if (before > 0 && !scanLooksComplete(before, got)) failed.add(g);
    }
  const unread = [...failed];
  const readAt: Partial<Record<CoursePart, number>> = { ...(prev?.readAt ?? {}) };
  for (const part of ["work", "grades", "announcements", "syllabus", "events"] as CoursePart[]) {
    const bad = part === "work" ? Object.keys(WORK_PARTS).some((k) => k !== "calendar" && failed.has(k)) : [...failed].some((u) => PART_OF_UNREAD[u] === part);
    if (!bad) readAt[part] = at;
  }
  const stamp = (w: WorkItem): WorkItem => (w.done != null && w.doneAt == null ? { ...w, doneAt: at } : w);
  if (!prev) return { ...next, unread, readAt, work: next.work.map(stamp) };
  const out: CourseData = { ...next, unread, readAt };
  // match fresh items to the ones already known
  const matched = new Set<WorkItem>();
  const work = next.work.map((w) => {
    const old = prev.work.find((o) => !matched.has(o) && o.id === w.id) ?? prev.work.find((o) => !matched.has(o) && sameWork(o, w));
    if (old) matched.add(old);
    if (w.done != null || !old) return stamp(w);
    // not re-read this time: keep what the LMS last said while it's trusted, and a known "turned in"
    const keep = doneNow(old, at) !== undefined || old.done === true;
    return keep ? { ...w, done: old.done, ...(old.doneAt != null ? { doneAt: old.doneAt } : {}) } : w;
  });
  // keep the previous items of every source that failed (or tripped the guard)
  const keepIf = Object.entries(WORK_PARTS).filter(([k]) => failed.has(k)).map(([, f]) => f);
  const kept = prev.work.filter((w) => !matched.has(w) && keepIf.some((f) => f(w)));
  out.work = [...work, ...kept];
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
  const courses = next.courses.map((c) => mergeCourse(old.get(c.course.id), c, next.at));
  // the course list shrank too much (or to nothing): a failed read, so the missing classes stay, marked unread
  if (prev.courses.length > 0 && !scanLooksComplete(prev.courses.length, next.courses.length)) {
    const have = new Set(next.courses.map((c) => c.course.id));
    for (const c of prev.courses) if (!have.has(c.course.id)) courses.push({ ...c, unread: [...new Set([...c.unread, "class list"])] });
  }
  return { ...next, courses };
}
