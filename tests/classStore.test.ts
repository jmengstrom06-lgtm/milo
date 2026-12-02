// The class store (src/main/lms): exact date windows in the student's time zone, the running grade, one count
// of open work, the syllabus lookup, and the D2L adapter. Pure: no D2L, no AI.
import { describe, expect, it } from "vitest";
import { asksSyllabus, dueIn, gradeLine, openCounts, runningGrade, storeFacts, syllabusLookup } from "../src/main/lms/compute";
import { buildD2lStore, fromD2lClass } from "../src/main/lms/d2lAdapter";
import type { ClassStore, CourseData, GradeItem, WorkItem } from "../src/main/lms/model";
import { dayOffset, dueText, startOfDay, windowForDays, windowOf, zonedTime } from "../src/main/lms/when";
import type { ClassInfo, Snapshot } from "../src/main/classData";
import { answerContent } from "../src/main/classesAsk";
import { emptyRadar, listDue, listLine, mergeScan, pendingAlerts, upcoming } from "../src/renderer/radar";
import { whereGoes } from "../src/renderer/exact";

const CHI = "America/Chicago";
const at = (y: number, m: number, d: number, hh = 23, mm = 59, tz = CHI) => zonedTime(y, m, d, hh, mm, tz);

describe("date windows in the student's time zone", () => {
  it("today, tomorrow, this week: calendar days, tomorrow never includes today", () => {
    const now = at(2026, 12, 1, 12, 0); // Tue noon in Fort Worth
    const t = windowOf("tomorrow", now, CHI);
    expect(t.from).toBe(at(2026, 12, 2, 0, 0));
    expect(t.to).toBe(at(2026, 12, 3, 0, 0));
    expect(windowOf("today", now, CHI)).toEqual({ name: "today", from: now, to: at(2026, 12, 2, 0, 0) });
    expect(windowOf("week", now, CHI).to).toBe(at(2026, 12, 9, 0, 0)); // today through 7 days out
    expect(windowOf("overdue", now, CHI).to).toBe(now);
    expect(windowForDays(0)).toBe("today");
    expect(windowForDays(1)).toBe("tomorrow");
    expect(windowForDays(7)).toBe("week");
    expect(windowForDays(14)).toBe("two_weeks");
    expect(windowForDays(Infinity)).toBe("all");
  });
  it("midnight edges: 11:59 PM is today, 12:00 AM is tomorrow", () => {
    const now = at(2026, 12, 1, 23, 58);
    expect(dayOffset(at(2026, 12, 1, 23, 59), now, CHI)).toBe(0);
    expect(dayOffset(at(2026, 12, 2, 0, 0), now, CHI)).toBe(1);
    expect(dayOffset(at(2026, 12, 2, 23, 59), now, CHI)).toBe(1);
    expect(dayOffset(at(2026, 11, 30, 23, 59), now, CHI)).toBe(-1);
  });
  it("the same instant is a different day in a different zone", () => {
    const t = Date.parse("2026-12-02T03:00:00Z"); // 9 PM Dec 1 in Chicago, Dec 2 in UTC
    const now = Date.parse("2026-12-01T18:00:00Z");
    expect(dayOffset(t, now, CHI)).toBe(0);
    expect(dayOffset(t, now, "UTC")).toBe(1);
    expect(dueText(t, now, CHI)).toBe("today at 9:00 PM");
  });
  it("daylight saving: fall back (25-hour day) and spring forward (23-hour day)", () => {
    // Nov 1 2026, Chicago: 2 AM -> 1 AM
    expect(startOfDay(at(2026, 11, 1, 12, 0), CHI, 1) - startOfDay(at(2026, 11, 1, 12, 0), CHI)).toBe(25 * 3600e3);
    expect(dayOffset(at(2026, 11, 2, 0, 30), at(2026, 10, 31, 23, 30), CHI)).toBe(2);
    const tomorrow = windowOf("tomorrow", at(2026, 10, 31, 20, 0), CHI);
    expect(tomorrow.to - tomorrow.from).toBe(25 * 3600e3);
    // Mar 8 2026: 2 AM -> 3 AM
    expect(startOfDay(at(2026, 3, 8, 12, 0), CHI, 1) - startOfDay(at(2026, 3, 8, 12, 0), CHI)).toBe(23 * 3600e3);
    expect(dayOffset(at(2026, 3, 9, 0, 1), at(2026, 3, 7, 23, 59), CHI)).toBe(2);
    expect(dueText(at(2026, 3, 8, 23, 59), at(2026, 3, 8, 1, 0), CHI)).toBe("today at 11:59 PM");
  });
});

// ---------- grades ----------
const item = (name: string, score: number | null, outOf: number, o: Partial<GradeItem> = {}): GradeItem => ({ id: name, name, category: null, score, outOf, weight: null, shown: "", feedback: "", updated: null, bonus: false, excluded: false, ...o });
const course = (o: Partial<CourseData> = {}): CourseData => ({ course: { id: "1", name: "Calculus I 020", short: "Calculus I", code: "" }, reported: null, categories: [], grades: [], work: [], syllabus: null, announcements: [], unread: [], detail: true, ...o });

describe("the running grade", () => {
  it("D2L's own number wins when it shows one", () => {
    expect(runningGrade(course({ reported: { pct: 84.6, shown: "84.6 %" }, grades: [item("x", 1, 10)] }))).toMatchObject({ pct: 84.6, basis: "lms" });
    expect(gradeLine(course({ reported: { pct: 84.6, shown: "" } }))).toBe("You've got a 84.6% in Calculus I right now.");
  });
  it("item weights, no categories (the calc class): ungraded items don't count as zeros", () => {
    const c = course({
      grades: [item("Homework", 92, 100, { weight: 20 }), item("Quizzes", 41, 50, { weight: 15 }), item("Exam 1", 84, 100, { weight: 20 }), item("Exam 2", 77, 100, { weight: 20 }), item("Final Exam", null, 100, { weight: 25 })],
    });
    const g = runningGrade(c)!;
    expect(g).toMatchObject({ pct: 83.9, basis: "weights", notYet: ["Final Exam"] });
    expect(g.counted).toEqual(["Homework", "Quizzes", "Exam 1", "Exam 2"]);
    expect(gradeLine(c)).toBe("You're at about 83.9% in Calculus I so far, worked out from your scored work and its weights in D2L. Final Exam not graded yet.");
  });
  it("weighted categories, points inside each; a category with nothing scored is left out", () => {
    const cats = [
      { name: "Labs", weight: 50, dropLowest: 0, dropHighest: 0 },
      { name: "Quizzes", weight: 30, dropLowest: 0, dropHighest: 0 },
      { name: "Final", weight: 20, dropLowest: 0, dropHighest: 0 },
    ];
    const g = runningGrade(course({ categories: cats, grades: [item("L1", 19, 20, { category: "Labs" }), item("L2", 17, 20, { category: "Labs" }), item("Q1", 8, 10, { category: "Quizzes" }), item("Q2", 9, 10, { category: "Quizzes" }), item("F", null, 100, { category: "Final" })] }))!;
    expect(g).toMatchObject({ pct: 88.1, basis: "weights", counted: ["Labs", "Quizzes"], notYet: ["Final"] }); // (90*50 + 85*30) / 80
  });
  it("drops the lowest score when the professor does", () => {
    const cats = [{ name: "Quizzes", weight: 100, dropLowest: 1, dropHighest: 0 }];
    const g = runningGrade(course({ categories: cats, grades: [item("Q1", 2, 10, { category: "Quizzes" }), item("Q2", 9, 10, { category: "Quizzes" }), item("Q3", 8, 10, { category: "Quizzes" })] }))!;
    expect(g.pct).toBe(85);
  });
  it("extra credit adds points, never 'out of'; excluded items don't count", () => {
    const g = runningGrade(course({ grades: [item("Exam", 80, 100), item("Bonus", 5, 5, { bonus: true }), item("Practice", 0, 50, { excluded: true })] }))!;
    expect(g).toMatchObject({ pct: 85, basis: "points" });
    expect(g.notes[0]).toMatch(/no weights/);
  });
  it("missing weights: categories without one aren't counted (and it says so); none at all = points", () => {
    const g = runningGrade(course({ categories: [{ name: "Exams", weight: 60, dropLowest: 0, dropHighest: 0 }, { name: "Other", weight: null, dropLowest: 0, dropHighest: 0 }], grades: [item("E1", 70, 100, { category: "Exams" }), item("O1", 10, 10, { category: "Other" })] }))!;
    expect(g).toMatchObject({ pct: 70, basis: "weights", counted: ["Exams"] });
    expect(g.notes.join(" ")).toMatch(/no weight/);
  });
  it("nothing scored: no grade, never a made-up one", () => {
    expect(runningGrade(course({ grades: [item("Final", null, 100, { weight: 25 })] }))).toBeNull();
    expect(gradeLine(course())).toBeNull();
  });
});

// ---------- work ----------
const NOW = at(2026, 12, 1, 12, 0);
const work = (title: string, due: number | null, o: Partial<WorkItem> = {}): WorkItem => ({ id: title, courseId: "1", kind: "assignment", title, due, closes: null, opens: null, done: null, from: "item", ...o });
const store = (w: WorkItem[]): ClassStore => ({ source: "d2l", at: NOW, tz: CHI, courses: [course({ work: w })] });

describe("what's due and how many: one count", () => {
  const s = store([
    work("Later today", at(2026, 12, 1, 23, 59)),
    work("Tomorrow morning", at(2026, 12, 2, 9, 0)),
    work("Tomorrow night", at(2026, 12, 2, 23, 59)),
    work("Turned in", at(2026, 12, 2, 23, 59), { done: true }),
    work("Quiz closes", null, { kind: "quiz", closes: at(2026, 12, 4, 17, 0) }),
    work("Missed", at(2026, 11, 29), { done: false }),
    work("Past, unknown", at(2026, 11, 29)),
    work("No date", null),
    work("Next month", at(2027, 1, 5)),
  ]);
  it("tomorrow is only tomorrow; turned-in work never counts", () => {
    expect(dueIn(s, "tomorrow", NOW).map((x) => x.title)).toEqual(["Tomorrow morning", "Tomorrow night"]);
    expect(dueIn(s, "today", NOW).map((x) => x.title)).toEqual(["Later today"]);
    expect(dueIn(s, "week", NOW).map((x) => x.title)).toEqual(["Later today", "Tomorrow morning", "Tomorrow night", "Quiz closes"]);
  });
  it("overdue only when D2L says it wasn't turned in (unknown isn't missing)", () => {
    expect(dueIn(s, "overdue", NOW).map((x) => x.title)).toEqual(["Missed"]);
  });
  it("the same counts every time, and the facts the answerer copies", () => {
    expect(openCounts(s, NOW)).toEqual({ overdue: 1, today: 1, tomorrow: 2, week: 4, two_weeks: 4 });
    expect(openCounts(s, NOW)).toEqual(openCounts(s, NOW));
    const facts = storeFacts(s, NOW).join("\n");
    expect(facts).toContain("overdue 1, due later today 1, due tomorrow 2, due in the next 7 days (today through a week out) 4");
    expect(facts).toContain("Due tomorrow (not today): Tomorrow morning (Calculus I, assignment, tomorrow at 9:00 AM); Tomorrow night");
  });
});

describe("the deadline radar uses the same windows", () => {
  const scan = (title: string, t: number, done?: boolean) => {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, "0");
    return { title, course: "Calc", due: "", due_iso: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`, ...(done !== undefined ? { done } : {}) };
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = zonedTime(2026, 12, 1, 12, 0, tz);
  const local = (d: number, hh: number) => zonedTime(2026, 12, d, hh, 0, tz);
  it("'due tomorrow' never leads with today's things", () => {
    const r = mergeScan(emptyRadar(), [scan("Lab 4 (today)", local(1, 22)), scan("Essay 2", local(2, 23)), scan("Quiz 9", local(2, 9))], now);
    expect(upcoming(r, now, 1).map((x) => x.title)[0]).toBe("Lab 4 (today)"); // the old list: "by tomorrow"
    expect(listDue(r, now, 1).map((x) => x.title)).toEqual(["Quiz 9", "Essay 2"]);
    expect(listLine(listDue(r, now, 1), 1, now)).toMatch(/^2 things due tomorrow\. First up: Quiz 9 for Calc, due tomorrow at 9:00 AM\.$/);
  });
  it("the count is the whole list, not the first 8 on the card", () => {
    const r = mergeScan(emptyRadar(), ["Lab", "Essay", "Quiz", "Memo", "Poster", "Reading", "Survey", "Journal", "Draft", "Outline", "Review", "Project", "Worksheet"].map((t, i) => scan(t, local(2 + (i % 5), 10 + i))), now);
    expect(listLine(listDue(r, now, 7), 7, now)).toMatch(/^13 things this week\./);
  });
  it("turned-in work drops off the list and the warnings", () => {
    let r = mergeScan(emptyRadar(), [scan("Essay 2", local(2, 23))], now);
    expect(listDue(r, now, 7)).toHaveLength(1);
    r = mergeScan(r, [scan("Essay 2", local(2, 23), true)], now + 60e3);
    expect(listDue(r, now, 7)).toHaveLength(0);
    expect(pendingAlerts(r, now + 120e3)).toEqual([]);
    expect(listLine([], 1, now)).toBe("Nothing due tomorrow. You're all caught up.");
  });
});

// ---------- syllabus ----------
describe("syllabus questions", () => {
  it("knows a syllabus question from other asks", () => {
    for (const t of ["read the syllabus and tell me the late policy", "what's the late policy in geology", "what does my calc syllabus say about the final", "when are office hours for psych", "is there an attendance policy"]) expect(asksSyllabus(t), t).toBe(true);
    for (const t of ["read my stats syllabus off the screen", "what's due tomorrow", "whats my grade in calc", "the syllabus", "explain this page's late policy on my screen"]) expect(asksSyllabus(t), t).toBe(false);
  });
  it("routes them to the classes answer (which reads the syllabus), after 'learn my syllabus' and before the grade", () => {
    expect(whereGoes("read the syllabus and tell me the late policy")).toBe("syllabus:ask");
    expect(whereGoes("read my stats syllabus")).toBe("syllabus");
    expect(whereGoes("whats my grade in calc")).toBe("grade");
  });
  it("short syllabus: all of it; long: the lines about the question, in order; PDF: passed along as is", () => {
    const short = { title: "Syl", text: "Grading: Labs 50%.\nLate lab reports lose 10% per day.", from: "lms" as const };
    expect(syllabusLookup(short, "late policy")).toEqual({ title: "Syl", text: short.text, whole: true });
    const long = { title: "Guide", text: [...Array.from({ length: 300 }, (_, i) => `Week ${i + 1}: a reading about teams and culture.`), "Late work loses 5% per day, up to three days.", "Attendance is taken every class."].join("\n"), from: "lms" as const };
    const got = syllabusLookup(long, "what's the late policy", 2000);
    expect(got.whole).toBe(false);
    expect(got.text).toContain("Late work loses 5% per day, up to three days.");
    expect(got.text.length).toBeLessThanOrEqual(2000);
    expect(syllabusLookup({ title: "P", text: "", pdf: "JVBERi0=", from: "lms" }, "late")).toEqual({ title: "P", text: "", whole: true, pdf: "JVBERi0=" });
  });
  it("the answerer gets the syllabus itself (PDF as a document), or a plain 'not found'", () => {
    const snap: Snapshot = { at: NOW, all: false, classes: [] };
    const c = answerContent("late policy?", snap, NOW, [{ course: "Geology", found: true, title: "Lab Syllabus", text: "", whole: true, pdf: "JVBERi0=" }]) as { type: string; text?: string }[];
    expect(c[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf", data: "JVBERi0=" } });
    expect(c[1].text).toContain('Geology syllabus ("Lab Syllabus"): the attached PDF.');
    expect(answerContent("late policy?", snap, NOW, [{ course: "Geology", found: false }])).toContain("Geology syllabus: not found in D2L");
    expect(typeof answerContent("hi", snap, NOW)).toBe("string");
  });
});

// ---------- the D2L adapter ----------
describe("D2L adapter", () => {
  const C = { id: 7, name: "Calculus I 020 (Notreal)", short: "Calculus I", code: "MATH10524-020", subject: "MATH" };
  const k: ClassInfo = {
    course: C,
    current: null,
    categories: [{ name: "Quizzes", weight: 30, pct: 80, dropLowest: 1 }],
    grades: [{ id: 1, name: "Q1", category: "Quizzes", score: 8, outOf: 10, pct: 80, shown: "80 %", weight: null, feedback: "ok", when: "2026-11-28T20:00:00.000Z", bonus: true }],
    quizzes: [{ id: 2, name: "Quiz 9: Chain Rule", due: "2026-12-03T05:59:00.000Z", start: null, end: "2026-12-04T05:59:00.000Z", minutes: 20, attempts: 2, about: "" }],
    discussions: [{ forumId: 3, topicId: 4, name: "Week 13", forum: "F", due: null, end: "2026-12-05T05:59:00.000Z", locked: false, posted: true, replies: 1 }],
    assignments: [{ id: 5, name: "Written Homework 11", due: "2026-12-06T05:59:00.000Z", submitted: false, at: null }],
    unread: ["final grade"],
  };
  it("maps a class with no D2L field names left", () => {
    const c = fromD2lClass(k);
    expect(c.course).toEqual({ id: "7", name: C.name, short: "Calculus I", code: C.code });
    expect(c.categories).toEqual([{ name: "Quizzes", weight: 30, dropLowest: 1, dropHighest: 0 }]);
    expect(c.grades[0]).toMatchObject({ id: "1", category: "Quizzes", score: 8, outOf: 10, bonus: true, excluded: false, updated: Date.parse("2026-11-28T20:00:00.000Z") });
    expect(c.work.map((w) => [w.kind, w.title, w.done])).toEqual([
      ["assignment", "Written Homework 11", false],
      ["quiz", "Quiz 9: Chain Rule", null],
      ["discussion", "Week 13", true],
    ]);
    expect(c.work[1]).toMatchObject({ due: Date.parse("2026-12-03T05:59:00.000Z"), closes: Date.parse("2026-12-04T05:59:00.000Z") });
    expect(c.unread).toEqual(["final grade"]);
  });
  it("store: every class, calendar dates filling in only what the class's own items don't have", () => {
    const other = { id: 8, name: "Psych", short: "Psychology", code: "", subject: "" };
    const cal = [
      { title: "Quiz 9: Chain Rule", courseId: 7, course: "Calculus I", end: "2026-12-04T05:59:00.000Z", kind: "quiz" }, // already an item: its own due date wins
      { title: "Reading Check", courseId: 7, course: "Calculus I", end: "2026-12-02T05:59:00.000Z", kind: "assignment" },
      { title: "Chapter 11 Quiz", courseId: 8, course: "Psychology", end: "2026-12-02T03:00:00.000Z", kind: "quiz" },
      { title: "Elsewhere", courseId: 99, course: "", end: "2026-12-02T03:00:00.000Z", kind: "assignment" },
    ];
    const s = buildD2lStore([C, other], [k], cal, NOW, CHI);
    expect(s.source).toBe("d2l");
    expect(s.courses.map((c) => [c.course.short, c.detail, c.work.length])).toEqual([
      ["Calculus I", true, 4],
      ["Psychology", false, 1],
    ]);
    expect(s.courses[0].work.find((w) => w.title === "Quiz 9: Chain Rule")?.due).toBe(Date.parse("2026-12-03T05:59:00.000Z"));
    expect(s.courses[0].work.find((w) => w.title === "Reading Check")).toMatchObject({ from: "calendar", done: null });
  });
});
