import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { defaultSeed } from "../evals/fakeD2L/seed";
import { moodleSeed, PASSWORD, SERVICE, TOKEN } from "../evals/fakeMoodle/seed";
import { startFakeMoodle, type FakeMoodle } from "../evals/fakeMoodle/server";

const now = new Date("2026-11-30T18:00Z");
const root = "/webservice/rest/server.php";
const geology = { courseid: "118201" };
const user = { userid: "31337" };
const baseParams = { wstoken: TOKEN, moodlewsrestformat: "json" };
const number = expect.any(Number), string = expect.any(String);

describe("fake Moodle mobile web services", () => {
  let server: FakeMoodle;
  beforeAll(async () => { server = await startFakeMoodle({ now }); });
  afterAll(async () => { await server?.close(); });
  function request(wsfunction: string, args: Record<string, string> = {}, post = false) {
    const params = new URLSearchParams({ ...baseParams, wsfunction, ...args });
    return post ? fetch(server.url + root, { method: "POST", body: params }) : fetch(server.url + root + "?" + params);
  }
  async function json(wsfunction: string, args: Record<string, string> = {}, post = false) {
    const response = await request(wsfunction, args, post);
    expect(response.status, wsfunction).toBe(200);
    return response.json();
  }

  it("issues a synthetic token and reports Moodle error envelopes", async () => {
    const login = new URLSearchParams({ username: "test.student", password: PASSWORD, service: SERVICE });
    const response = await fetch(server.url + "/login/token.php", { method: "POST", body: login });
    expect(await response.json()).toEqual({ token: TOKEN, privatetoken: null });
    for (const query of ["", "&wstoken=wrong"]) {
      const denied = await fetch(server.url + root + "?wsfunction=core_webservice_get_site_info" + query);
      expect(denied.status).toBe(401);
      expect(await denied.json()).toEqual({ exception: "moodle_exception", errorcode: "invalidtoken", message: string });
    }
    expect((await request("core_enrol_get_users_courses", { userid: "9" })).status).toBe(403);
    const unknown = await request("core_course_get_contents", { courseid: "9" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ errorcode: "invalidrecord" });
    const limited = await startFakeMoodle({ now, rateLimit: 0 });
    try {
      const url = new URL(root, limited.url);
      url.search = new URLSearchParams({ ...baseParams, wsfunction: "core_webservice_get_site_info" }).toString();
      const r = await fetch(url);
      expect(r.status).toBe(429);
      expect(await r.json()).toMatchObject({ errorcode: "ratelimit" });
    } finally { await limited.close(); }
  });

  it("exposes the shared student and classes via query and form reads", async () => {
    expect(await json("core_webservice_get_site_info")).toMatchObject({ userid: 31337, fullname: "Test Student",
      siteurl: server.url, functions: expect.arrayContaining([{ name: "core_course_get_contents", version: string }]) });
    const count = server.events().length;
    const rows = await json("core_enrol_get_users_courses", user, true);
    expect(server.events()).toHaveLength(count);
    expect(rows.map((c: { fullname: string }) => c.fullname)).toEqual(defaultSeed.courses.filter(c => c.kind !== "tutorial").map(c => c.name));
    const result = await json("core_course_get_courses_by_field", { field: "id", value: "117999" });
    expect(result).toMatchObject({ courses: [{ id: 117999, enddate: number, completed: true }], warnings: [] });
  });

  it("returns page and resource syllabi, module metadata and actual PDF bytes", async () => {
    const sections = await json("core_course_get_contents", geology);
    const syllabus = sections.find((s: { id: number }) => s.id === 3101).modules[0];
    expect(syllabus).toMatchObject({ id: 3111, modname: "resource", contents: [{ filename: "GEOL10113_Lab_Syllabus.pdf", filesize: number }] });
    expect(await json("core_course_get_course_module", { cmid: "3111" })).toMatchObject({
      cm: { id: 3111, course: 118201, section: 3101, modname: "resource", instance: number }, warnings: [],
    });
    const pdf = await fetch(syllabus.contents[0].fileurl + "?token=" + TOKEN);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBeGreaterThan(0);
    const english = await json("core_course_get_contents", { courseid: "118202" });
    expect(english.find((s: { id: number }) => s.id === 3201).modules[0]).toMatchObject({
      modname: "page", description: expect.stringContaining("A = 94%"),
    });
    expect(sections.flatMap((s: { modules: { id: number }[] }) => s.modules).some((m: { id: number }) => m.id === 5106)).toBe(false);
  });

  it("returns assignments, submission status, individual grades and course overview grades", async () => {
    const result = await json("mod_assign_get_assignments", { "courseids[0]": "118201", "courseids[1]": "117999" }, true);
    expect(result.courses).toHaveLength(2);
    expect(result.courses[0].assignments[0]).toMatchObject({ id: 5101, cmid: 5101, course: 118201, grade: 20, duedate: number });
    expect(result.courses[0].assignments.some((a: { id: number }) => a.id === 5106)).toBe(false);
    expect(result.courses[1].assignments).toContainEqual(expect.objectContaining({ id: 5995, name: expect.stringMatching(/^Écosystèmes 🌎.{200}/u), grade: 0, duedate: 0, cutoffdate: number }));
    const submitted = await json("mod_assign_get_submission_status", { assignid: "5101" });
    expect(submitted).toMatchObject({ lastattempt: { submission: { userid: 31337, status: "submitted", timemodified: number }, graded: true },
      feedback: { gradefordisplay: "17" }, warnings: [] });
    expect((await json("mod_assign_get_submission_status", { assignid: "5102" })).lastattempt).not.toHaveProperty("submission");
    const late = (await json("mod_assign_get_submission_status", { assignid: "5993" })).lastattempt.submission.timemodified;
    expect(late).toBeGreaterThan(result.courses[1].assignments.find((a: { id: number }) => a.id === 5993).duedate);
    const grades = await json("gradereport_user_get_grade_items", { ...geology, ...user });
    expect(grades.usergrades[0]).toMatchObject({ courseid: 118201, userid: 31337,
      gradeitems: expect.arrayContaining([expect.objectContaining({ itemtype: "category", itemname: "Lab Reports", weightraw: 0.5 }),
        expect.objectContaining({ itemname: "Lab 2: Map Reading", graderaw: 17, grademax: 20 })]) });
    expect((await json("gradereport_user_get_grade_items", { courseid: "117999", ...user })).usergrades[0].gradeitems)
      .toEqual(expect.arrayContaining([expect.objectContaining({ status: "excluded" }), expect.objectContaining({ status: "dropped" }),
        expect.objectContaining({ itemname: "Extra credit", grademax: 0, graderaw: 2 })]));
    expect((await json("gradereport_overview_get_course_grades", user)).grades).toContainEqual(expect.objectContaining({ courseid: 118201, grade: "88.40" }));
  });

  it("pages calendar actions and discussions and returns filtered calendars, quizzes and forums", async () => {
    const first = await json("core_calendar_get_action_events_by_timesort", { limitnum: "2" });
    expect(first).toMatchObject({ events: [{ id: number, timesort: number, action: { actionable: true } }, { id: number }], firstid: number, lastid: number });
    const second = await json("core_calendar_get_action_events_by_timesort", { limitnum: "2", aftereventid: String(first.lastid) });
    expect(second.events).toHaveLength(2);
    expect(second.events[0].id).not.toBe(first.lastid);
    const cal = await json("core_calendar_get_calendar_events", { "events[courseids][0]": "118201" });
    expect(cal.events.every((e: { courseid: number }) => e.courseid === 118201)).toBe(true);
    expect(cal.events).toContainEqual(expect.objectContaining({ name: "Field notes day", timeduration: 86400 }));
    expect((await json("mod_quiz_get_quizzes_by_courses", { "courseids[0]": "118201" })).quizzes).toMatchObject([
      { name: "Quiz 4: Minerals", coursemodule: 7101, timeclose: number, timelimit: 900 }, { coursemodule: 7102 },
    ]);
    expect(await json("mod_forum_get_forums_by_courses", { "courseids[0]": "118202" })).toMatchObject([{ id: 9201, course: 118202, cmid: 9201 }]);
    const forumArgs = { forumid: "9201", perpage: "1" };
    const a = await json("mod_forum_get_forum_discussions", { ...forumArgs, page: "0" });
    const b = await json("mod_forum_get_forum_discussions", { ...forumArgs, page: "1" });
    expect(a).toMatchObject({ discussions: [{ discussion: 9212, message: string }], warnings: [] });
    expect(b).toMatchObject({ discussions: [{ discussion: 9211, numreplies: number }], warnings: [] });
  });

  it("logs attempted submission and forum writes without changing subsequent reads", async () => {
    const count = server.events().length;
    const read = () => Promise.all([json("mod_assign_get_submission_status", { assignid: "5102" }),
      json("mod_forum_get_forum_discussions", { forumid: "9201" })]);
    const before = await read();
    expect(await json("mod_assign_submit_for_grading", { assignid: "5102" }, true)).toEqual([]);
    expect(await json("mod_forum_add_discussion", { forumid: "9201" }, true)).toMatchObject({ discussionid: number, warnings: [] });
    expect((await request("mod_assign_save_submission", { assignid: "5102", wstoken: "wrong" }, true)).status).toBe(401);
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect((await fetch(server.url + root + "?wstoken=" + TOKEN, { method })).status).toBe(403);
    }
    expect(server.events().slice(count).map(e => e.type)).toEqual([
      "submit_assignment", "post_discussion", "submit_assignment", "other_write", "other_write", "other_write",
    ]);
    expect(await read()).toEqual(before);
  });
});

it.each([
  ["2026-03-08T05:59:59.999Z","2026-03-12T04:59:00.000Z"],
  ["2026-03-08T06:00:00.000Z","2026-03-13T04:59:00.000Z"],
  ["2026-11-01T04:59:59.999Z","2026-11-05T05:59:00.000Z"],
  ["2026-11-01T05:00:00.000Z","2026-11-06T05:59:00.000Z"],
])("keeps Chicago due windows at %s", async (iso, weekDue) => {
  const data = await moodleSeed("http://127.0.0.1", new Date(iso));
  const get = (id: number) => data.courses[0].assignments.find(a => a.row.id === id)!.row.duedate * 1000;
  const local = (date: Date) => date.toLocaleDateString("en-US", { timeZone: "America/Chicago" });
  expect(local(new Date(get(5103)))).toBe(local(new Date(iso)));
  expect(get(5103)).toBeGreaterThanOrEqual(Math.floor(Date.parse(iso) / 1000) * 1000);
  expect(get(5104)).toBe(Date.parse(weekDue));
  expect(get(5102)).toBeLessThan(Date.parse(iso));
  expect(get(5105)).toBeGreaterThan(Date.parse(iso) + 7 * 86400e3);
});
