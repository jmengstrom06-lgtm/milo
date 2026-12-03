// A failed scan never drops anything: the store-merge rules (lms/merge.ts).
import { describe, expect, it } from "vitest";
import { mergeStore } from "../src/main/lms/merge";
import type { ClassStore, CourseData, WorkItem } from "../src/main/lms/model";

const w = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({ id, courseId: "1", kind: "assignment", title: id, due: 1000, closes: null, opens: null, done: null, from: "item", ...over });
const course = (id: string, over: Partial<CourseData> = {}): CourseData => ({ course: { id, name: id, short: id, code: "" }, reported: null, categories: [], grades: [], work: [], syllabus: null, announcements: [], unread: [], detail: true, ...over });
const store = (at: number, courses: CourseData[]): ClassStore => ({ source: "canvas", at, tz: "UTC", courses });
const grade = { id: "g", name: "Lab", category: null, score: 9, outOf: 10, weight: null, shown: "9", feedback: "", updated: null, bonus: false, excluded: false };

describe("a failed scan never drops items", () => {
  const prev = store(1, [
    course("1", { work: [w("assignment:a", { done: true }), w("quiz:q", { kind: "quiz" }), w("discussion:d", { kind: "discussion" }), w("cal:x", { from: "calendar" })], grades: [grade], reported: { pct: 90, shown: "A-" }, announcements: [{ title: "Hi", body: "b", at: 1 }], syllabus: { title: "S", text: "t", from: "lms" }, events: [{ id: "e", title: "Trip", start: 5, end: null, allDay: false }] }),
    course("2", { work: [w("assignment:b")] }),
  ]);

  it("first read: every part gets its read time", () => {
    const m = mergeStore(null, prev);
    expect(m.courses[0].readAt).toEqual({ work: 1, grades: 1, announcements: 1, syllabus: 1, events: 1 });
  });

  it("everything failed for a class: all of its old data stays, with its old read times", () => {
    const first = mergeStore(null, prev);
    const next = store(2, [course("1", { unread: ["work", "grades", "announcements", "syllabus", "calendar", "turn-in status"] }), course("2", { work: [w("assignment:b")] })]);
    const m = mergeStore(first, next);
    const c = m.courses[0];
    expect(c.work.map((x) => x.id).sort()).toEqual(["assignment:a", "cal:x", "discussion:d", "quiz:q"]);
    expect(c.grades).toEqual([grade]);
    expect(c.reported).toEqual({ pct: 90, shown: "A-" });
    expect(c.announcements).toHaveLength(1);
    expect(c.syllabus?.title).toBe("S");
    expect(c.events).toHaveLength(1);
    expect(c.readAt).toEqual({ work: 1, grades: 1, announcements: 1, syllabus: 1, events: 1 });
    expect(m.courses[1].readAt?.work).toBe(2);
  });

  it("only the failed source keeps its old items; a source that was read and no longer lists an item drops it", () => {
    const next = store(2, [course("1", { unread: ["quizzes"], work: [w("assignment:a", { done: true })] }), course("2")]);
    const m = mergeStore(prev, next);
    expect(m.courses[0].work.map((x) => x.id).sort()).toEqual(["assignment:a", "quiz:q"]); // discussion and calendar sources were read: gone
    expect(m.courses[1].work).toEqual([]); // read fine, lists nothing: really gone
  });

  it("turn-in status that couldn't be checked keeps the known status; a fresh status wins", () => {
    const n1 = mergeStore(prev, store(2, [course("1", { unread: ["turn-in status"], work: [w("assignment:a")] }), course("2")]));
    expect(n1.courses[0].work[0].done).toBe(true);
    const n2 = mergeStore(prev, store(2, [course("1", { work: [w("assignment:a", { done: false })] }), course("2")]));
    expect(n2.courses[0].work[0].done).toBe(false);
  });

  it("a class the (successful) course list doesn't show any more is gone; a new class is added", () => {
    const m = mergeStore(prev, store(2, [course("1"), course("3", { work: [w("assignment:c")] })]));
    expect(m.courses.map((c) => c.course.id)).toEqual(["1", "3"]);
  });

  it("a different LMS replaces the store (no mixing Canvas and Moodle ids)", () => {
    const m = mergeStore(prev, { ...store(2, [course("9")]), source: "moodle" });
    expect(m.courses.map((c) => c.course.id)).toEqual(["9"]);
  });
});
