// Unit tests for the Canvas, Blackboard and Moodle adapters' pure mappers, on recorded shapes from each LMS's
// public API docs (the same shapes the fake servers serve).
import { describe, expect, it } from "vitest";
import { canvasDone, canvasEvent, canvasGrades, canvasWork, canvasQuizWork, nextLink, type CvAssignment } from "../src/main/lms/canvasAdapter";
import { bbDone, bbGrades, bbKind, bbUltra, bbWork, type BbColumn, type BbContent } from "../src/main/lms/blackboardAdapter";
import { moodleAssignDone, moodleAssignWork, moodleError, moodleEvent, moodleGrades, moodleQuizWork, moodleForumWork, moodleCurrent } from "../src/main/lms/moodleAdapter";
import { retryAfterMs, getWithRetry, getJson, LmsSignIn, LmsFailed, parseLinkHeader } from "../src/main/lms/http";
import { runningGrade } from "../src/main/lms/compute";

const TZ = "America/Chicago";
const base = "https://school.instructure.com";

describe("Canvas mapper", () => {
  const a = (over: Partial<CvAssignment> = {}): CvAssignment => ({ id: 5, name: "Essay 2", due_at: "2026-12-02T05:59:00Z", lock_at: "2026-12-04T05:59:00Z", unlock_at: "2026-11-20T06:00:00Z", points_possible: 100, submission_types: ["online_upload"], published: true, assignment_group_id: 1, ...over });
  it("turn-in status from workflow_state, submitted_at, excused and missing", () => {
    expect(canvasDone(a(), { workflow_state: "unsubmitted" })).toBe(false);
    expect(canvasDone(a(), { workflow_state: "submitted", submitted_at: "2026-11-30T00:00:00Z" })).toBe(true);
    expect(canvasDone(a(), { workflow_state: "pending_review" })).toBe(true);
    expect(canvasDone(a(), { workflow_state: "graded", submitted_at: null })).toBe(true);
    expect(canvasDone(a(), { workflow_state: "unsubmitted", excused: true })).toBe(true);
    expect(canvasDone(a(), { workflow_state: "graded", missing: true })).toBe(false);
    // turned in outside Canvas: unknown, never "not turned in"
    expect(canvasDone(a({ submission_types: ["on_paper"] }), { workflow_state: "unsubmitted" })).toBeNull();
    expect(canvasDone(a({ submission_types: ["none"] }), { workflow_state: "unsubmitted" })).toBeNull();
    expect(canvasDone(a(), null)).toBeNull();
  });
  it("lock_at closes, unlock_at opens; quizzes and discussions by submission type; unpublished left out", () => {
    const w = canvasWork("9", a({ submission: { workflow_state: "unsubmitted" }, description: "<p>Write <b>1000</b> words​</p>" }))!;
    expect(w).toMatchObject({ id: "assignment:5", kind: "assignment", due: Date.parse("2026-12-02T05:59:00Z"), closes: Date.parse("2026-12-04T05:59:00Z"), opens: Date.parse("2026-11-20T06:00:00Z"), done: false, about: "Write 1000 words" });
    expect(canvasWork("9", a({ submission_types: ["online_quiz"] }))!.kind).toBe("quiz");
    expect(canvasWork("9", a({ submission_types: ["discussion_topic"] }))!.kind).toBe("discussion");
    expect(canvasWork("9", a({ name: "Midterm Exam" }))!.kind).toBe("exam");
    expect(canvasWork("9", a({ published: false }))).toBeNull();
    expect(canvasWork("9", a({ due_at: null, lock_at: undefined }))).toMatchObject({ due: null, closes: null });
    expect(canvasQuizWork("9", { id: 3, title: "Practice", assignment_id: 7 })).toBeNull(); // graded: already an assignment
    expect(canvasQuizWork("9", { id: 3, title: "Practice", assignment_id: null, due_at: null })).toMatchObject({ id: "quiz:q3", done: null });
  });
  it("grades: Canvas's own score when shown, hidden totals = none, unposted scores not graded yet, weights only when weighted", () => {
    const course = { id: 1, apply_assignment_group_weights: true, enrollments: [{ type: "student", computed_current_score: 88.13, computed_current_grade: "B+" }] };
    const groups = [{ id: 1, name: "Essays", group_weight: 60, rules: { drop_lowest: 1 } }, { id: 2, name: "Quizzes", group_weight: 40 }];
    const g = canvasGrades(course, [a({ submission: { score: 90, grade: "90", workflow_state: "graded" } }), a({ id: 6, assignment_group_id: 2, submission: { score: null, workflow_state: "submitted" } }), a({ id: 7, submission: { excused: true } })], groups);
    expect(g.reported).toEqual({ pct: 88.13, shown: "B+ (88.13%)" });
    expect(g.categories).toEqual([{ name: "Essays", weight: 60, dropLowest: 1, dropHighest: 0 }, { name: "Quizzes", weight: 40, dropLowest: 0, dropHighest: 0 }]);
    expect(g.grades.map((x) => [x.id, x.score, x.category, x.excluded])).toEqual([["5", 90, "Essays", false], ["6", null, "Quizzes", false], ["7", null, "Essays", true]]);
    const hidden = canvasGrades({ ...course, apply_assignment_group_weights: false, enrollments: [{ type: "student" }] }, [], groups);
    expect(hidden.reported).toBeNull();
    expect(hidden.categories.every((k) => k.weight === null)).toBe(true);
  });
  it("all-day events land on their date in the student's zone", () => {
    const e = canvasEvent({ id: 1, title: "Field day", all_day: true, all_day_date: "2026-12-02", start_at: "2026-12-02T06:00:00Z" }, TZ)!;
    expect(new Date(e.start).toISOString()).toBe("2026-12-02T06:00:00.000Z");
    expect(canvasEvent({ id: 2, title: "No date" }, TZ)).toBeNull();
  });
  it("Link paging: next on the same site only", () => {
    expect(nextLink(`<${base}/api/v1/courses?page=2&per_page=2>; rel="next", <${base}/api/v1/courses?page=3>; rel="last"`, base)).toBe(`${base}/api/v1/courses?page=2&per_page=2`);
    expect(nextLink(`<${base}/api/v1/courses?page=3>; rel="last"`, base)).toBeNull();
    expect(nextLink(undefined, base)).toBeNull();
    expect(() => nextLink(`<https://evil.example.com/api/v1/x>; rel="next"`, base)).toThrow(LmsFailed);
  });
  it("Link headers parsed per RFC 8288: commas inside <> and quoted values, several rels, odd spacing", () => {
    expect(parseLinkHeader(`<${base}/a?x=1,2>; rel="next"; title="a, b; c", <${base}/z>;rel=last`)).toEqual([{ href: `${base}/a?x=1,2`, rel: ["next"] }, { href: `${base}/z`, rel: ["last"] }]);
    expect(parseLinkHeader(`<${base}/p2>; rel="prev next"`)).toEqual([{ href: `${base}/p2`, rel: ["prev", "next"] }]);
    expect(nextLink(`<${base}/api/v1/courses?ids=1,2&page=2>; rel="next"`, base)).toBe(`${base}/api/v1/courses?ids=1,2&page=2`);
  });
  it("a paging header that can't be read is a failed read, never 'that was the last page'", () => {
    for (const bad of [`${base}/p2; rel="next"`, `<${base}/p2; rel="next"`, `<${base}/p2>; rel="next`, `<${base}/p2> garbage`]) expect(() => nextLink(bad, base), bad).toThrow(LmsFailed);
    expect(() => nextLink(`<http://[bad>; rel="next"`, base)).toThrow(LmsFailed);
  });
});

describe("Blackboard mapper", () => {
  const col = (over: Partial<BbColumn> = {}): BbColumn => ({ id: "_1_1", name: "Lab 4", contentId: "_9_1", grading: { type: "Attempts", due: "2026-12-01T05:59:00Z" }, score: { possible: 50 }, availability: { available: "Yes" }, ...over });
  const content = (handler: string, over: Partial<BbContent> = {}): BbContent => ({ id: "_9_1", title: "Lab 4", body: "<p>Do the lab</p>", contentHandler: { id: handler }, availability: { available: "Yes", adaptiveRelease: { start: "2026-11-20T06:00:00Z", end: "2026-12-03T05:59:00Z" } }, ...over });
  it("Ultra vs Original: Original says assignment or test by handler; Ultra shares one handler, so the name decides", () => {
    expect(bbUltra({ id: "x", ultraStatus: "Ultra" })).toBe(true);
    expect(bbUltra({ id: "x", ultraStatus: "Classic" })).toBe(false);
    expect(bbUltra({ id: "x", ultraStatus: "Undecided" })).toBe(false);
    expect(bbKind(col(), content("resource/x-bb-assignment"), false)).toBe("assignment");
    expect(bbKind(col({ name: "Chapter 3" }), content("resource/x-bb-asmt-test-link"), false)).toBe("quiz");
    expect(bbKind(col({ name: "Lab 4" }), content("resource/x-bb-asmt-test-link"), true)).toBe("assignment");
    expect(bbKind(col({ name: "Quiz 5" }), content("resource/x-bb-asmt-test-link"), true)).toBe("quiz");
    expect(bbKind(col({ name: "Exam 3 Review Quiz" }), content("resource/x-bb-asmt-test-link"), true)).toBe("quiz");
    expect(bbKind(col({ name: "Midterm" }), content("resource/x-bb-asmt-test-link"), true)).toBe("exam");
    expect(bbKind(col({ name: "Week 3 post" }), content("resource/x-bb-forumlink"), true)).toBe("discussion");
  });
  it("due date is the column's due; availability end closes, start opens (never mixed up)", () => {
    const [w] = bbWork("c1", [col()], new Map([["_9_1", content("resource/x-bb-assignment")]]), new Map(), new Map(), false, "https://x.blackboard.com");
    expect(w.id).toBe("column:_1_1"); // stable whatever kind the name suggests
    expect(w).toMatchObject({ due: Date.parse("2026-12-01T05:59:00Z"), closes: Date.parse("2026-12-03T05:59:00Z"), opens: Date.parse("2026-11-20T06:00:00Z"), done: null, about: "Do the lab" });
    const [closeOnly] = bbWork("c1", [col({ grading: { type: "Attempts", due: null } })], new Map([["_9_1", content("resource/x-bb-assignment")]]), new Map(), new Map(), false, "");
    expect(closeOnly).toMatchObject({ due: null, closes: Date.parse("2026-12-03T05:59:00Z") });
    // hidden column or hidden content, and the overall grade column, are not work
    expect(bbWork("c1", [col({ availability: { available: "No" } }), col({ id: "_2_1", externalGrade: true })], new Map(), new Map(), new Map(), false, "")).toEqual([]);
    expect(bbWork("c1", [col()], new Map([["_9_1", content("resource/x-bb-assignment", { availability: { available: "No" } })]]), new Map(), new Map(), false, "")).toEqual([]);
  });
  it("turn-in status from the grade record, else the attempts; unchecked is unknown", () => {
    expect(bbDone({ columnId: "x", status: "NeedsGrading" }, undefined)).toBe(true);
    expect(bbDone({ columnId: "x", status: "Graded", score: 9 }, undefined)).toBe(true);
    expect(bbDone({ columnId: "x", exempt: true }, undefined)).toBe(true);
    expect(bbDone(undefined, undefined)).toBeNull();
    expect(bbDone(undefined, [])).toBe(false);
    expect(bbDone(undefined, [{ status: "Completed" }])).toBe(true);
    expect(bbDone(undefined, [{ status: "InProgress" }])).toBe(false);
  });
  it("grades: the Overall Grade column is the LMS's number; no weights invented; exempt / not counted excluded", () => {
    const cols = [col(), col({ id: "_3_1", name: "Quiz 1", gradebookCategoryId: "_c_1", includeInCalculations: false }), col({ id: "_4_1", name: "Overall Grade", externalGrade: true, contentId: undefined, score: { possible: 100 }, grading: { type: "Calculated" } })];
    const grades = new Map([["_1_1", { columnId: "_1_1", score: 45, displayGrade: { text: "45" } }], ["_3_1", { columnId: "_3_1", score: 8 }], ["_4_1", { columnId: "_4_1", score: 88.13, displayGrade: { text: "B+" } }]]);
    const g = bbGrades(cols, grades, [{ id: "_c_1", title: "Quizzes" }]);
    expect(g.reported).toEqual({ pct: 88.13, shown: "B+" });
    expect(g.grades.map((x) => [x.name, x.score, x.category, x.excluded, x.weight])).toEqual([["Lab 4", 45, null, false, null], ["Quiz 1", 8, "Quizzes", true, null]]);
    expect(g.categories).toEqual([{ name: "Quizzes", weight: null, dropLowest: 0, dropHighest: 0 }]);
  });
});

describe("Moodle mapper", () => {
  it("errors come with HTTP 200: told apart from data", () => {
    expect(moodleError({ exception: "moodle_exception", errorcode: "invalidtoken", message: "Invalid token" })).toEqual({ errorcode: "invalidtoken", message: "Invalid token" });
    expect(moodleError({ error: "Invalid login", errorcode: "invalidlogin" })).toMatchObject({ errorcode: "invalidlogin" });
    expect(moodleError([])).toBeNull();
    expect(moodleError({ courses: [], warnings: [] })).toBeNull();
  });
  it("Unix seconds; 0 = not set; assign vs quiz (quizzes close, they have no due date)", () => {
    const w = moodleAssignWork({ id: 1, cmid: 11, course: 7, name: "Essay", duedate: 1796191140, cutoffdate: 0, allowsubmissionsfromdate: 0, intro: "<p>Hi</p>" }, "https://m.school.edu", false);
    expect(w).toMatchObject({ id: "assignment:11", courseId: "7", due: 1796191140000, closes: null, opens: null, about: "Hi" });
    expect(moodleQuizWork({ id: 2, coursemodule: 22, course: 7, name: "Quiz 1", timeopen: 0, timeclose: 1796191140 }, "")).toMatchObject({ kind: "quiz", due: null, closes: 1796191140000, opens: null });
    expect(moodleForumWork({ id: 3, cmid: 33, course: 7, type: "news", name: "Announcements", duedate: 1796191140 }, "")).toBeNull();
    expect(moodleForumWork({ id: 3, cmid: 33, course: 7, type: "general", name: "Week 1", duedate: 0 }, "")).toBeNull();
    expect(moodleForumWork({ id: 3, cmid: 33, course: 7, type: "general", name: "Week 1", duedate: 1796191140 }, "")).toMatchObject({ kind: "discussion", due: 1796191140000 });
  });
  it("turn-in status: only 'submitted' (or graded) is turned in; a saved draft is not", () => {
    const a = { id: 1, cmid: 1, course: 1 };
    expect(moodleAssignDone({ lastattempt: { submission: { status: "submitted" } } }, a)).toBe(true);
    expect(moodleAssignDone({ lastattempt: { submission: { status: "draft" } } }, a)).toBe(false);
    expect(moodleAssignDone({ lastattempt: { submission: { status: "new" } } }, a)).toBe(false);
    expect(moodleAssignDone({ lastattempt: { submissionsenabled: true } }, a)).toBe(false);
    expect(moodleAssignDone({ lastattempt: { teamsubmission: { status: "submitted" }, submission: { status: "new" } } }, { ...a, teamsubmission: 1 })).toBe(true);
    expect(moodleAssignDone({ lastattempt: {} }, { ...a, nosubmissions: 1 })).toBeNull();
    expect(moodleAssignDone(undefined, a)).toBeNull();
  });
  it("grades: course total, category weights, dropped/excluded out, extra credit, hidden items skipped", () => {
    const g = moodleGrades([
      { id: 1, itemname: "Lab 1", itemtype: "mod", categoryid: 10, graderaw: 45, grademax: 50, gradeformatted: "45.00", status: "used" },
      { id: 2, itemname: "Dropped practice", itemtype: "mod", categoryid: 10, graderaw: 1, grademax: 10, status: "dropped" },
      { id: 3, itemname: "Extra credit", itemtype: "manual", categoryid: 10, graderaw: 2, grademax: 0, status: "extra" },
      { id: 4, itemname: "Secret", itemtype: "mod", categoryid: 10, gradeishidden: true },
      { id: 10, itemname: "Labs total", itemtype: "category", iteminstance: 10, weightraw: 0.5, graderaw: 90, grademax: 100 },
      { id: 99, itemname: null, itemtype: "course", graderaw: 88.13, grademax: 100, gradeformatted: "88.13" },
    ]);
    expect(g.reported).toEqual({ pct: 88.13, shown: "88.13" });
    expect(g.categories).toEqual([{ name: "Labs", weight: 50, dropLowest: 0, dropHighest: 0 }]);
    expect(g.grades.map((x) => [x.name, x.excluded, x.bonus, x.category])).toEqual([["Lab 1", false, false, "Labs"], ["Dropped practice", true, false, "Labs"], ["Extra credit", false, true, "Labs"]]);
    expect(moodleGrades([{ id: 99, itemtype: "course", graderaw: null, grademax: 100 }]).reported).toBeNull();
  });
  it("all-day events (no flag in Moodle: a whole day from local midnight)", () => {
    const midnight = Date.parse("2026-12-02T06:00:00Z") / 1000;
    expect(moodleEvent({ id: 1, name: "Field day", timestart: midnight, timeduration: 86400 }, TZ)).toMatchObject({ allDay: true, end: null });
    expect(moodleEvent({ id: 2, name: "Review", timestart: midnight + 3600, timeduration: 3600 }, TZ)).toMatchObject({ allDay: false, end: (midnight + 7200) * 1000 });
    expect(moodleEvent({ id: 3, name: "Nothing", timestart: 0 }, TZ)).toBeNull();
  });
  it("current courses: visible, not hidden, not ended, not completed", () => {
    const now = Date.parse("2026-11-30T18:00:00Z");
    expect(moodleCurrent({ id: 1, visible: 1, enddate: 0 }, now)).toBe(true);
    expect(moodleCurrent({ id: 1, visible: 1, enddate: now / 1000 - 10 }, now)).toBe(false);
    expect(moodleCurrent({ id: 1, visible: 0 }, now)).toBe(false);
    expect(moodleCurrent({ id: 1, hidden: true }, now)).toBe(false);
    expect(moodleCurrent({ id: 1, completed: true }, now)).toBe(false);
  });
});

describe("reading rules shared by every adapter", () => {
  const ok = (body: unknown, h: Record<string, string> = {}) => ({ status: 200, headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
  it("rate limits: waits for Retry-After (capped) and tries again", async () => {
    expect(retryAfterMs("2", 0)).toBe(2000);
    expect(retryAfterMs("600", 0)).toBe(8000);
    expect(retryAfterMs(undefined, 1)).toBe(1000);
    const waits: number[] = [];
    let n = 0;
    const r = await getWithRetry(async () => (++n < 3 ? { status: 429, headers: { "retry-after": "1" }, body: "" } : ok([1])), "https://x.edu/api", {}, { sleep: async (ms) => void waits.push(ms) });
    expect(r.status).toBe(200);
    expect(waits).toEqual([1000, 1000]);
  });
  it("signed out vs failed vs data: never 'no data' for a sign-in page or an error", async () => {
    const t = (res: { status: number; headers: Record<string, string>; body: string; url?: string }) => async () => res;
    await expect(getJson("Canvas", t({ status: 401, headers: { "www-authenticate": "Bearer" }, body: "" }), "https://x.edu/api/v1/a")).rejects.toBeInstanceOf(LmsSignIn);
    await expect(getJson("Canvas", t({ status: 401, headers: {}, body: "" }), "https://x.edu/api/v1/a")).rejects.toBeInstanceOf(LmsFailed); // no permission
    await expect(getJson("Blackboard", t({ status: 403, headers: {}, body: "" }), "https://x.edu/a")).rejects.toBeInstanceOf(LmsFailed);
    await expect(getJson("Canvas", t({ status: 200, headers: { "content-type": "text/html" }, body: "<form>" }), "https://x.edu/api/v1/a")).rejects.toBeInstanceOf(LmsSignIn);
    await expect(getJson("Canvas", t({ ...ok([]), url: "https://sso.school.edu/login" }), "https://x.edu/api/v1/a")).rejects.toBeInstanceOf(LmsSignIn); // sent off-site
    await expect(getJson("Canvas", t({ status: 500, headers: {}, body: "" }), "https://x.edu/api/v1/a", { sleep: async () => {} })).rejects.toBeInstanceOf(LmsFailed);
    await expect(getJson("Canvas", t({ status: 200, headers: { "content-type": "application/json" }, body: "{oops" }), "https://x.edu/api/v1/a")).rejects.toBeInstanceOf(LmsFailed);
    expect((await getJson("Canvas", t(ok([])), "https://x.edu/api/v1/a")).data).toEqual([]); // empty is data, not failure
  });
  it("a worked-out grade from adapter data never counts ungraded work as zero", () => {
    const g = canvasGrades({ id: 1, apply_assignment_group_weights: false, enrollments: [{ type: "student" }] }, [
      { id: 1, name: "A", points_possible: 10, assignment_group_id: 1, submission: { score: 9 } },
      { id: 2, name: "B", points_possible: 10, assignment_group_id: 1, submission: { score: null } },
    ], [{ id: 1, name: "Assignments" }]);
    const c = { course: { id: "1", name: "x", short: "x", code: "" }, ...g, work: [], syllabus: null, announcements: [], unread: [], detail: true };
    expect(runningGrade(c)).toMatchObject({ pct: 90, basis: "points" });
  });
});
