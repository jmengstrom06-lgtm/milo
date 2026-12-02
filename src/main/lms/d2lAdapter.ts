// D2L Brightspace -> the class store (model.ts). Fills it from what Milo already reads (classData.readClass for
// a class's grades, quizzes, discussions and turn-ins; d2l.calendarDue for every due date). Pure: the reading
// itself stays in d2l.ts / classData.ts. Canvas, Blackboard and Moodle get their own adapter like this one.

import type { ClassInfo } from "../classData";
import type { CalendarDue, Course } from "../d2l";
import type { ClassStore, CourseData, LmsCourse, WorkItem, WorkKind } from "./model";

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return isNaN(t) ? null : t;
};
/** Same name and dates this close = the same item (time zones and rounding differ; weekly repeats don't). */
export const SAME_ITEM_MS = 2 * 3600e3;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const courseOf = (c: Course): LmsCourse => ({ id: String(c.id), name: c.name, short: c.short, code: c.code });

/** One class read in full. (pure) */
export function fromD2lClass(k: ClassInfo): CourseData {
  const courseId = String(k.course.id);
  const work: WorkItem[] = [
    ...k.assignments.map((a): WorkItem => ({ id: `assignment:${a.id}`, courseId, kind: /\b(final exam|midterm|exam)\b/i.test(a.name) ? "exam" : "assignment", title: a.name, due: ms(a.due), closes: null, opens: null, done: a.submitted, from: "item" })),
    ...k.quizzes.map((q): WorkItem => ({ id: `quiz:${q.id}`, courseId, kind: "quiz", title: q.name, due: ms(q.due), closes: ms(q.end), opens: ms(q.start), done: null, from: "item" })),
    ...k.discussions.map((d): WorkItem => ({ id: `discussion:${d.topicId}`, courseId, kind: "discussion", title: d.name, due: ms(d.due), closes: ms(d.end), opens: null, done: d.posted, from: "item" })),
  ];
  return {
    course: courseOf(k.course),
    reported: k.current,
    categories: k.categories.map((c) => ({ name: c.name, weight: c.weight, dropLowest: c.dropLowest ?? 0, dropHighest: c.dropHighest ?? 0 })),
    grades: k.grades.map((g) => ({
      id: String(g.id),
      name: g.name,
      category: g.category || null,
      score: g.score,
      outOf: g.outOf,
      weight: g.weight,
      shown: g.shown,
      feedback: g.feedback,
      updated: ms(g.when),
      bonus: !!g.bonus,
      excluded: !!g.excluded,
    })),
    work,
    syllabus: null,
    announcements: [],
    unread: [...k.unread],
    detail: true,
  };
}

/** A class seen only in the calendar (not read in full this time). (pure) */
const bare = (c: Course): CourseData => ({ course: courseOf(c), reported: null, categories: [], grades: [], work: [], syllabus: null, announcements: [], unread: [], detail: false });

/** The store: every class, each read class in full, and every calendar due date that isn't already one of a
 *  class's own items (same class, same name). The item's own dates win; an item with none takes the calendar's;
 *  a repeated name with another date stays its own entry. (pure) */
export function buildD2lStore(all: Course[], read: ClassInfo[], calendar: CalendarDue[], at: number, tz: string): ClassStore {
  const byId = new Map<number, CourseData>();
  for (const c of all) byId.set(c.id, bare(c));
  for (const k of read) byId.set(k.course.id, fromD2lClass(k));
  for (const e of calendar) {
    const c = byId.get(e.courseId);
    if (!c) continue;
    const n = norm(e.title);
    const at = ms(e.end);
    const same = c.work.filter((w) => norm(w.title) === n);
    // already there with (nearly) this date, its due or close date: the same item, not a repeat
    const near = (t: number | null) => t != null && at != null && Math.abs(t - at) <= SAME_ITEM_MS;
    if (same.some((w) => near(w.due) || near(w.closes))) continue;
    // an item with this name and no date takes the calendar's date (never drop a due date)
    const dateless = same.find((w) => w.due == null && w.closes == null);
    if (dateless) {
      dateless.due = at;
      continue;
    }
    // a repeat ("Weekly Quiz" every week) or a date the item doesn't have: its own entry
    const kind: WorkKind = e.kind === "quiz" || e.kind === "discussion" || e.kind === "exam" ? e.kind : "assignment";
    c.work.push({ id: `cal:${n}:${at ?? "none"}`, courseId: c.course.id, kind, title: e.title, due: at, closes: null, opens: null, done: null, from: "calendar" });
  }
  return { source: "d2l", at, tz, courses: [...byId.values()] };
}
