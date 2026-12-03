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

  it("only the failed source keeps its old items; the others were read in full and still list theirs", () => {
    const next = store(2, [course("1", { unread: ["quizzes"], work: [w("assignment:a", { done: true }), w("discussion:d", { kind: "discussion" }), w("cal:x", { from: "calendar" })] }), course("2", { work: [w("assignment:b")] })]);
    const m = mergeStore(prev, next);
    expect(m.courses[0].work.map((x) => x.id).sort()).toEqual(["assignment:a", "cal:x", "discussion:d", "quiz:q"]);
  });

  it("the guard: a source that comes back empty failed (its items stay, marked unread), even if the read 'worked'", () => {
    const next = store(2, [course("1", { work: [w("assignment:a", { done: true })] }), course("2")]);
    const m = mergeStore(prev, next);
    expect(m.courses[0].work.map((x) => x.id).sort()).toEqual(["assignment:a", "cal:x", "discussion:d", "quiz:q"]);
    expect(m.courses[0].unread).toEqual(expect.arrayContaining(["quizzes", "discussions", "calendar"]));
    expect(m.courses[1].work.map((x) => x.id)).toEqual(["assignment:b"]); // 1 -> 0: kept, never "really gone"
    expect(m.courses[1].unread).toEqual(["assignments"]);
  });

  it("the guard: under half of 4 or more failed; a complete read that passes the guard really drops what's gone", () => {
    const four = store(1, [course("1", { work: ["a", "b", "c", "d"].map((x) => w(`assignment:${x}`)) })]);
    const shrunk = mergeStore(four, store(2, [course("1", { work: [w("assignment:a")] })]));
    expect(shrunk.courses[0].work).toHaveLength(4);
    expect(shrunk.courses[0].unread).toEqual(["assignments"]);
    const fine = mergeStore(four, store(2, [course("1", { work: ["a", "b", "c"].map((x) => w(`assignment:${x}`)) })]));
    expect(fine.courses[0].work.map((x) => x.id)).toEqual(["assignment:a", "assignment:b", "assignment:c"]); // d is really gone
    expect(fine.courses[0].unread).toEqual([]);
  });

  it("identity: the same title due within 2 hours is the same item (status carried), further apart is a repeat", () => {
    const p = store(1, [course("1", { work: ["a", "b", "c"].map((x) => w(`assignment:${x}`)).concat(w("assignment:old-id", { title: "Weekly Quiz", due: 10 * 3600e3, done: true, doneAt: 1 })) })]);
    const n = mergeStore(p, store(2, [course("1", { work: ["a", "b", "c"].map((x) => w(`assignment:${x}`)).concat(w("assignment:new-id", { title: "weekly quiz", due: 11 * 3600e3 })) })]));
    expect(n.courses[0].work.find((x) => x.id === "assignment:new-id")!.done).toBe(true);
    expect(n.courses[0].work.some((x) => x.id === "assignment:old-id")).toBe(false);
  });

  it("the course list: empty, or under half of 4 or more, keeps the missing classes (marked unread)", () => {
    const many = store(1, ["1", "2", "3", "4"].map((id) => course(id, { work: [w(`assignment:${id}`)] })));
    expect(mergeStore(many, store(2, [course("1", { work: [w("assignment:1")] })])).courses.map((c) => [c.course.id, c.unread.includes("class list")])).toEqual([["1", false], ["2", true], ["3", true], ["4", true]]);
    expect(mergeStore(many, store(2, [])).courses).toHaveLength(4);
    expect(mergeStore(many, store(2, ["1", "2", "3"].map((id) => course(id, { work: [w(`assignment:${id}`)] })))).courses).toHaveLength(3);
  });

  it("turn-in status: a fresh answer wins and is stamped; unread status keeps the last known while trusted (30 min); 'turned in' sticks", () => {
    const first = mergeStore(null, prev); // stamped at 1
    expect(first.courses[0].work[0].doneAt).toBe(1);
    const n1 = mergeStore(first, store(2, [course("1", { unread: ["turn-in status"], work: prev.courses[0].work.map((x) => ({ ...x, done: null })) }), course("2", { work: [w("assignment:b")] })]));
    expect(n1.courses[0].work[0]).toMatchObject({ done: true, doneAt: 1 });
    const n2 = mergeStore(first, store(2, [course("1", { work: [w("assignment:a", { done: false })].concat(prev.courses[0].work.slice(1)) }), course("2", { work: [w("assignment:b")] })]));
    expect(n2.courses[0].work[0]).toMatchObject({ done: false, doneAt: 2 });
    // "not turned in", last said over 30 minutes ago and not re-read: unknown again
    const stale = mergeStore(store(1, [course("1", { work: [w("assignment:z", { done: false, doneAt: 0 })] })]), store(31 * 60e3, [course("1", { work: [w("assignment:z")] })]));
    expect(stale.courses[0].work[0].done).toBeNull();
    const sticky = mergeStore(store(1, [course("1", { work: [w("assignment:z", { done: true, doneAt: 0 })] })]), store(5 * 3600e3, [course("1", { work: [w("assignment:z")] })]));
    expect(sticky.courses[0].work[0].done).toBe(true);
  });

  it("a class the (successful, complete) course list doesn't show any more is gone; a new class is added", () => {
    const m = mergeStore(prev, store(2, [course("1"), course("3", { work: [w("assignment:c")] })]));
    expect(m.courses.map((c) => c.course.id)).toEqual(["1", "3"]);
  });

  it("a different LMS replaces the store (no mixing Canvas and Moodle ids)", () => {
    const m = mergeStore(prev, { ...store(2, [course("9")]), source: "moodle" });
    expect(m.courses.map((c) => c.course.id)).toEqual(["9"]);
  });
});
