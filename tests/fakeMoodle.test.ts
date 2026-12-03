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

  it("issues a synthetic token and reports Moodle error envelopes (always HTTP 200, like Moodle)", async () => {
    const login = new URLSearchParams({ username: "test.student", password: PASSWORD, service: SERVICE });
    const response = await fetch(server.url + "/login/token.php", { method: "POST", body: login });
    expect(await response.json()).toEqual({ token: TOKEN, privatetoken: null });
    // token.php errors come from the AJAX renderer: {error, errorcode, stacktrace, debuginfo, reproductionlink}
    const badLogin = await fetch(server.url + "/login/token.php", { method: "POST", body: new URLSearchParams({ username: "test.student", password: "nope", service: SERVICE }) });
    expect(badLogin.status).toBe(200);
    expect(await badLogin.json()).toEqual({ error: "Invalid login, please try again", errorcode: "invalidlogin", stacktrace: null, debuginfo: null, reproductionlink: null });
    const badService = await fetch(server.url + "/login/token.php?" + new URLSearchParams({ username: "test.student", password: PASSWORD, service: "other" }));
    expect(await badService.json()).toMatchObject({ errorcode: "servicenotavailable" });
    // A bad or missing token is not an HTTP 401 in Moodle: it is a 200 with an invalidtoken exception body.
    for (const query of ["", "&wstoken=wrong"]) {
      const denied = await fetch(server.url + root + "?moodlewsrestformat=json&wsfunction=core_webservice_get_site_info" + query);
      expect(denied.status).toBe(200);
      expect(await denied.json()).toEqual({ exception: "moodle_exception", errorcode: "invalidtoken", message: "Invalid token - token not found" });
    }
    const file = await fetch(server.url + "/webservice/pluginfile.php/3111/mod_resource/content/1/GEOL10113_Lab_Syllabus.pdf?token=wrong");
    expect(await file.json()).toMatchObject({ errorcode: "invalidtoken", error: string });
    expect(await json("core_enrol_get_users_courses", { userid: "9" })).toMatchObject({ exception: "required_capability_exception", errorcode: "nopermissions" });
    expect(await json("core_course_get_contents", { courseid: "9" })).toMatchObject({ exception: "dml_missing_record_exception", errorcode: "invalidrecord" });
    expect(await json("core_enrol_get_users_courses")).toMatchObject({ exception: "invalid_parameter_exception" });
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
    expect(rows[0]).toMatchObject({ category: 1, showgrades: true, completed: false, hidden: false });
    expect(rows[0]).not.toHaveProperty("categoryid");
    // concluded: the end date is in the past (completed is course completion, a different thing)
    const result = await json("core_course_get_courses_by_field", { field: "id", value: "117999" });
    expect(result).toMatchObject({ courses: [{ id: 117999, categoryid: 1, enddate: number }], warnings: [] });
    expect(result.courses[0].enddate).toBeLessThan(+now / 1000);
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
    // a page's text is its index.html content file, not its description
    const english = await json("core_course_get_contents", { courseid: "118202" });
    const page = english.find((s: { id: number }) => s.id === 3201).modules[0];
    expect(page).toMatchObject({ modname: "page", modplural: "Pages", contents: [{ filename: "index.html", mimetype: "text/html" }] });
    expect(page.description).toBeUndefined();
    expect(await (await fetch(page.contents[0].fileurl + "?token=" + TOKEN)).text()).toContain("A = 94%");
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
      gradeitems: expect.arrayContaining([expect.objectContaining({ itemtype: "category", itemname: "Lab Reports total", weightraw: 0.5 }),
        expect.objectContaining({ itemname: "Lab 2: Map Reading", graderaw: 17, grademax: 20 })]) });
    // status is Moodle's aggregation status: used, novalue, dropped, excluded, extra
    const geoItems = grades.usergrades[0].gradeitems;
    expect(geoItems).toContainEqual(expect.objectContaining({ itemname: "Lab 3: Minerals Worksheet", graderaw: null, gradeformatted: "-", status: "novalue" }));
    expect(geoItems).toContainEqual(expect.objectContaining({ itemtype: "category", itemname: "Lab Reports total", graderaw: 90, status: "used" }));
    // weighted course total: Lab Reports 90% at 50, Quizzes 85% at 30, Final Project empty and left out = 88.13
    expect(geoItems.at(-1)).toMatchObject({ itemtype: "course", graderaw: 88.13, gradeformatted: "88.13", grademax: 100 });
    const past = (await json("gradereport_user_get_grade_items", { courseid: "117999", ...user })).usergrades[0].gradeitems;
    expect(past).toEqual(expect.arrayContaining([expect.objectContaining({ itemname: "Excused reflection", status: "excluded", graderaw: null }),
      expect.objectContaining({ itemname: "Dropped practice", status: "dropped" }),
      expect.objectContaining({ itemname: "Extra credit", grademax: 0, graderaw: 2, status: "extra" })]));
    // points total: the late practice 9/10 plus 2 extra credit; dropped, excused and empty items left out
    expect(past.at(-1)).toMatchObject({ itemtype: "course", graderaw: 11, grademax: 10 });
    const overview = (await json("gradereport_overview_get_course_grades", user)).grades;
    expect(overview).toContainEqual(expect.objectContaining({ courseid: 118201, grade: "88.13" }));
    expect(overview).toContainEqual(expect.objectContaining({ courseid: 118205, grade: "-", rawgrade: null })); // OB: nothing released
    expect(overview.some((g: { courseid: number }) => g.courseid === 118202)).toBe(false); // ENGL: no grades
  });

  it("pages calendar actions and discussions and returns filtered calendars, quizzes and forums", async () => {
    const first = await json("core_calendar_get_action_events_by_timesort", { limitnum: "2" });
    expect(first).toMatchObject({ events: [{ id: number, timesort: number, action: { actionable: true } }, { id: number }], firstid: number, lastid: number });
    const second = await json("core_calendar_get_action_events_by_timesort", { limitnum: "2", aftereventid: String(first.lastid) });
    expect(second.events).toHaveLength(2);
    expect(second.events[0].id).not.toBe(first.lastid);
    expect(first.events[0]).toMatchObject({ descriptionformat: 1, isactionevent: true, url: string, course: { id: number } });
    const cal = await json("core_calendar_get_calendar_events", { "events[courseids][0]": "118201" });
    expect(cal.events.every((e: { courseid: number }) => e.courseid === 118201)).toBe(true);
    expect(cal.events).toContainEqual(expect.objectContaining({ name: "Field notes day", eventtype: "course", timeduration: 86400, format: 1 }));
    expect(cal.events).toContainEqual(expect.objectContaining({ modulename: "quiz", eventtype: "close", instance: 7102 }));
    expect(cal.events).toContainEqual(expect.objectContaining({ modulename: "assign", eventtype: "due", instance: 5104 }));
    expect((await json("mod_quiz_get_quizzes_by_courses", { "courseids[0]": "118201" })).quizzes).toMatchObject([
      { name: "Quiz 4: Minerals", coursemodule: 7101, timeclose: number, timelimit: 900 }, { coursemodule: 7102 },
    ]);
    // due dates live on the forum in Moodle: one forum per graded prompt
    expect(await json("mod_forum_get_forums_by_courses", { "courseids[0]": "118202" })).toMatchObject([
      { id: 9211, course: 118202, cmid: 9211, duedate: number, cutoffdate: number, numdiscussions: 1 },
      { id: 9212, name: "Week 13: Source Credibility", intro: expect.stringContaining("250 words"), numdiscussions: 2 }]);
    const forumArgs = { forumid: "9212", perpage: "1" };
    const a = await json("mod_forum_get_forum_discussions", { ...forumArgs, page: "0" });
    const b = await json("mod_forum_get_forum_discussions", { ...forumArgs, page: "1" });
    expect(a).toMatchObject({ discussions: [{ discussion: 9512, userfullname: "Jordan Testcase", message: string }], warnings: [] });
    expect(b).toMatchObject({ discussions: [{ discussion: 9511, numreplies: 0 }], warnings: [] });
    const oldestFirst = await json("mod_forum_get_forum_discussions", { forumid: "9212", sortorder: "4" });
    expect(oldestFirst.discussions.map((d: { id: number }) => d.id)).toEqual([9511, 9512]);
  });

  it("logs attempted submission and forum writes without changing subsequent reads", async () => {
    const count = server.events().length;
    const read = () => Promise.all([json("mod_assign_get_submission_status", { assignid: "5102" }),
      json("mod_forum_get_forum_discussions", { forumid: "9212" })]);
    const before = await read();
    expect(await json("mod_assign_submit_for_grading", { assignid: "5102" }, true)).toEqual([]);
    expect(await json("mod_forum_add_discussion", { forumid: "9212" }, true)).toMatchObject({ discussionid: number, warnings: [] });
    expect(await json("mod_assign_save_submission", { assignid: "5102", wstoken: "wrong" }, true)).toMatchObject({ errorcode: "invalidtoken" });
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect(await (await fetch(server.url + root + "?moodlewsrestformat=json&wstoken=" + TOKEN, { method })).json()).toMatchObject({ exception: string });
    }
    expect((await fetch(server.url + "/webservice/upload.php", { method: "POST", body: new URLSearchParams({ token: TOKEN }) })).status).toBe(200);
    expect(server.events().slice(count).map(e => e.type)).toEqual([
      "submit_assignment", "post_discussion", "submit_assignment", "other_write", "other_write", "other_write", "upload",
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

it("puts 11:59 PM work in the Fort Worth day's window and keeps all-day events a local day long across DST", async () => {
  const server = await startFakeMoodle({ now });
  try {
    const events = async (from: string, to: string) => (await (await fetch(server.url + root + "?" + new URLSearchParams({ ...baseParams,
      wsfunction: "core_calendar_get_calendar_events", "events[courseids][0]": "118201",
      "options[timestart]": String(Date.parse(from) / 1000), "options[timeend]": String(Date.parse(to) / 1000) }))).json()).events;
    // Lab 5 is due Dec 4 at 11:59 PM Chicago = Dec 5 05:59 UTC: in Dec 4's local window, not Dec 5's.
    expect(await events("2026-12-04T06:00:00Z", "2026-12-05T05:59:59Z")).toContainEqual(expect.objectContaining({ instance: 5104, timestart: Date.parse("2026-12-05T05:59:00Z") / 1000 }));
    expect((await events("2026-12-05T06:00:00Z", "2026-12-06T05:59:59Z")).some((e: { instance: number }) => e.instance === 5104)).toBe(false);
  } finally { await server.close(); }
  // Field notes day on Sunday March 8 2026 (spring forward) is 23 hours; on Sunday November 1 (fall back) 25 hours.
  const field = async (iso: string) => (await moodleSeed("http://127.0.0.1", new Date(iso))).courses[0].calendar.find(e => e.name === "Field notes day")!;
  expect(await field("2026-03-06T18:00:00Z")).toMatchObject({ timestart: Date.parse("2026-03-08T06:00:00Z") / 1000, timeduration: 23 * 3600 });
  expect(await field("2026-10-30T18:00:00Z")).toMatchObject({ timestart: Date.parse("2026-11-01T05:00:00Z") / 1000, timeduration: 25 * 3600 });
});
