import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { defaultSeed, dueBucket } from "../evals/fakeD2L/seed";
import { canvasSeed, TOKEN } from "../evals/fakeCanvas/seed";
import { startFakeCanvas, type FakeCanvas } from "../evals/fakeCanvas/server";

const now = new Date("2026-11-30T18:00:00Z");
const auth = { authorization: `Bearer ${TOKEN}` };
const geo = "/courses/118201", writing = "/courses/118202", past = "/courses/117999";
const num = expect.any(Number), str = expect.any(String);

describe("fake Canvas REST API", () => {
  let canvas: FakeCanvas;
  beforeAll(async () => { canvas = await startFakeCanvas({ now }); });
  afterAll(async () => { await canvas?.close(); });
  const get = (path: string, init?: RequestInit) => fetch(canvas.url + "/api/v1" + path, { headers: auth, ...init });
  async function json(path: string) {
    const r = await get(path);
    expect(r.status, path).toBe(200);
    return r.json();
  }
  it("binds only to loopback, challenges unauthenticated requests and distinguishes authorization and missing resources", async () => {
    expect(canvas.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    for (const headers of [{}, { authorization: "Bearer wrong" }] as HeadersInit[]) {
      const r = await get("/users/self",{ headers });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toContain("Bearer");
      expect(await r.json()).toMatchObject({ errors: [{ message: str }] });
    }
    // No permission: still 401, but without WWW-Authenticate (that is how Canvas tells it apart from a bad token).
    for (const [path, status] of [[geo+"/assignments/5106",401], ["/users/42/profile",401], ["/announcements?context_codes[]=course_42",401],
      [geo+"/assignments/123",404], ["/courses/42",404], [geo+"/modules/42/items",404]] as const) {
      const r = await get(path);
      expect(r.status,path).toBe(status);
      expect(r.headers.get("www-authenticate"),path).toBeNull();
      expect(await r.json()).toMatchObject({ errors: [{ message: str }] });
    }
    const limited = await startFakeCanvas({ now, rateLimit: 1 });
    try {
      const request = () => fetch(limited.url+"/api/v1/users/self",{ headers: auth });
      expect((await request()).status).toBe(200);
      const r = await request();
      expect(r.status).toBe(429);
      expect(await r.json()).toEqual({ errors: [{ message: "Rate Limit Exceeded" }] });
    } finally { await limited.close(); }
  });

  it("returns the shared identity, five active courses, optional includes, and concluded enrollment", async () => {
    expect(await json("/users/self")).toMatchObject({ id: 31337, name: "Test Student", sortable_name: "Student, Test" });
    expect(await json("/users/self/profile")).toMatchObject({ id: 31337, primary_email: str, time_zone: "America/Chicago" });
    const courses = await json("/courses?enrollment_state=active");
    expect(courses.map((c: { name: string }) => c.name)).toEqual(defaultSeed.courses.filter(c => c.kind === "current").map(c => c.name));
    expect(courses[0]).not.toHaveProperty("syllabus_body");
    const course = await json(geo+"?include[]=term&include[]=syllabus_body&include[]=total_scores");
    expect(course).toMatchObject({ term: { id: num, name: str }, syllabus_body: expect.stringContaining("/download"),
      apply_assignment_group_weights: true, enrollments: [{ type: "student", computed_current_score: 88.13 }] });
    expect((await json(writing+"?include[]=syllabus_body")).syllabus_body).toContain("Grading scale: A = 94%");
    expect(await json(past)).toMatchObject({ workflow_state: "completed", apply_assignment_group_weights: false });
    // students see only available courses by default; the concluded one needs state[] or enrollment_state
    expect((await json("/courses")).map((c: { id: number }) => c.id)).not.toContain(117999);
    expect((await json("/courses?enrollment_state=completed")).map((c: { id: number }) => c.id)).toEqual([117999]);
    expect((await json("/courses?state[]=completed")).map((c: { id: number }) => c.id)).toEqual([117999]);
  });

  it("follows the Link URLs across three pages, preserving includes, filters and order", async () => {
    const path = "/api/v1/courses?enrollment_state=active&include[]=term&per_page=2";
    const ids: number[] = [];
    let url: string | undefined = canvas.url + path;
    let pages = 0;
    while (url && pages < 5) {
      const r: Response = await fetch(url,{ headers: auth });
      const page = await r.json();
      expect(page.length).toBe(pages < 2 ? 2 : 1);
      expect(page[0].term.id).toBe(1);
      ids.push(...page.map((c: { id: number }) => c.id));
      const links = r.headers.get("link")!;
      expect(links).toContain('rel="last"');
      url = links.match(/<([^>]+)>; rel="next"/)?.[1];
      pages++;
    }
    expect(pages).toBe(3);
    expect(ids).toEqual([118201,118202,118203,118204,118205]);
  });

  it("joins grades, published assignments, group weights, rules and submissions by Canvas IDs", async () => {
    const rows = await json(geo+"/assignments?include[]=submission&per_page=100");
    expect(rows).toContainEqual(expect.objectContaining({ id: 5101, points_possible: 20, name: "Lab 2: Map Reading",
      assignment_group_id: 4101, submission: expect.objectContaining({ score: 17 }) }));
    expect(rows.some((a: { id: number }) => a.id === 5106)).toBe(false);
    expect((await json(geo+"/assignments/5102/submissions/self"))).toMatchObject({ assignment_id: 5102, user_id: 31337, score: null, missing: true });
    expect(await json(geo+"/students/submissions?student_ids[]=self&assignment_ids[]=5101")).toMatchObject([{ assignment_id: 5101, score: 17 }]);
    const groups = await json(geo+"/assignment_groups?include[]=assignments");
    expect(groups[0]).toMatchObject({ name: "Lab Reports", group_weight: 50, rules: {}, assignments: expect.any(Array) });
    expect((await json(geo+"/enrollments"))[0]).toMatchObject({ course_id: 118201, type: "StudentEnrollment",
      grades: { current_score: 88.13, final_score: num, current_grade: "B+" } });
    expect((await json(writing+"/enrollments"))[0].grades.current_score).toBeNull();
    expect((await json(past+"/assignment_groups"))[0].rules).toEqual({ drop_lowest: 1 });
    // weighted by group (GEOL above): Lab Reports 36/40 at 50%, Quizzes 17/20 at 30%, Final Project ungraded and left out = 88.13
    // points (concluded class): the lower practice is dropped, extra credit counts, excused counts for nothing:
    // (9 + 2) / 10 = 110% now; in the final score ungraded counts as zero and the drop takes one of those zeros:
    // (1 + 9 + 2) / (10 + 10 + 10) = 40%
    expect((await json(past+"/enrollments"))[0].grades).toMatchObject({ current_score: 110, final_score: 40 });
    expect((await json("/courses/118205/enrollments"))[0].grades.current_score).toBeNull(); // OB: nothing released
    const edge = await json(past+"/assignments?include[]=submission");
    expect(edge).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Excused reflection", submission: expect.objectContaining({ excused: true }) }),
      expect.objectContaining({ name: "Dropped practice", submission: expect.objectContaining({ score: 1 }) }),
      expect.objectContaining({ name: "Late practice", submission: expect.objectContaining({ late: true, seconds_late: 86400, score: 9 }) }),
      expect.objectContaining({ name: "Extra credit", points_possible: 0, submission: expect.objectContaining({ score: 2 }) }),
      expect.objectContaining({ name: expect.stringMatching(/^Écosystèmes 🌎.{200}/u), due_at: null, lock_at: str })]));
  });

  it("returns quizzes, topics, entries, announcements, module items, folders and real syllabus bytes", async () => {
    expect((await json(geo+"/quizzes"))[0]).toMatchObject({ title: "Quiz 4: Minerals", assignment_id: num, due_at: str, time_limit: 15 });
    expect((await json(writing+"/discussion_topics"))[1]).toMatchObject({ title: "Week 13: Source Credibility", message: str, discussion_subentry_count: 2 });
    expect((await json(writing+"/discussion_topics/9212/entries"))[0]).toMatchObject({ id: 9511, user_id: 41001, message: str, created_at: str,
      recent_replies: [], has_more_replies: false });
    expect((await json(writing+"/discussion_topics"))[1]).toMatchObject({ assignment_id: 9212, posted_at: str, lock_at: str });
    // announcements: 14 days back by default, and 28 days from start_date, so OB's welcome note (Sep 1) needs a window
    expect(await json("/announcements?context_codes[]=course_118205")).toEqual([]);
    expect(await json("/announcements?context_codes[]=course_118205&start_date=2026-07-01")).toEqual([]);
    expect(await json("/announcements?context_codes[]=course_118205&start_date=2026-08-25")).toMatchObject([{ title: "Welcome to OB" }]);
    expect((await json("/announcements?context_codes[]=course_118202"))[0]).toMatchObject({ title: "Essay 2 peer review", context_code: "course_118202", posted_at: str });
    const mod = (await json(geo+"/modules?include[]=items"))[0];
    expect(mod).toMatchObject({ name: str, items_url: str, items_count: num });
    expect(await json(geo+`/modules/${mod.id}/items`)).toEqual(mod.items);
    expect(mod.items[0]).toMatchObject({ type: "File", module_id: mod.id, content_id: num });
    const folder = (await json(geo+"/folders"))[0];
    expect(folder).toMatchObject({ parent_folder_id: null, context_type: "Course", files_count: num });
    const files = await json(geo+"/files");
    expect(await json("/folders/"+folder.id+"/files")).toEqual(files);
    const pdf = files.find((f: {filename: string}) => f.filename.endsWith("Syllabus.pdf"));
    expect(pdf).toMatchObject({ "content-type": "application/pdf", folder_id: folder.id, size: num });
    const bytes = await (await fetch(pdf.url,{headers: auth})).arrayBuffer();
    expect(bytes.byteLength).toBe(pdf.size);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  });

  it("returns date-filtered calendar and planner rows and student dashboard items", async () => {
    const query = "?context_codes[]=course_118201&start_date=2026-12-02&end_date=2026-12-02";
    expect(await json("/calendar_events"+query)).toMatchObject([{ type: "event", all_day: true, all_day_date: "2026-12-02" }]);
    expect(await json("/planner/items"+query)).toEqual(expect.arrayContaining([expect.objectContaining({
      plannable_type: "calendar_event", course_id: 118201, plannable: expect.objectContaining({ title: "Field notes day" }) })]));
    expect((await json("/calendar_events?context_codes[]=course_118201&type=assignment&all_events=true"))[0]).toMatchObject({
      type: "assignment", context_code: "course_118201", assignment: { id: num } });
    expect((await json("/planner/items"))[0]).toMatchObject({ plannable_type: str, plannable_id: num, plannable_date: str });
    expect((await json("/users/self/todo"))[0]).toMatchObject({ type: "submitting", assignment: { course_id: num }, html_url: str });
    expect((await json("/users/self/upcoming_events"))[0]).toMatchObject({ start_at: str, end_at: str, context_code: str, type: str });
    expect(canvas.events()).toEqual([]);
  });

  it("puts 11:59 PM deadlines on the Fort Worth day as all-day events, never on the UTC day", async () => {
    // Lab 5 is due in 4 days at 23:59 Chicago, which is 05:59 the next day in UTC.
    const lab5 = (await json(geo+"/assignments/5104")).due_at as string;
    const day = new Intl.DateTimeFormat("en-CA",{ timeZone: "America/Chicago" }).format(new Date(lab5));
    expect(lab5.slice(0,10)).not.toBe(day);
    const q = (d: string) => `/calendar_events?context_codes[]=course_118201&type=assignment&start_date=${d}&end_date=${d}`;
    expect(await json(q(day))).toMatchObject([{ id: "assignment_5104", all_day: true, all_day_date: day, start_at: lab5, end_at: lab5 }]);
    expect(await json(q(lab5.slice(0,10)))).toEqual([]);
    // the rock cycle report is due later today, not at 11:59 PM: a timed event
    const today = await json(`/calendar_events?context_codes[]=course_118201&type=assignment`);
    expect(today).toMatchObject([{ id: "assignment_5103", all_day: false }]);
    // undated: gradebook-only items with no due date
    const undated = await json(`/calendar_events?context_codes[]=course_118201&type=assignment&undated=true`);
    expect(undated.length).toBeGreaterThan(0);
    expect(undated.every((e: { start_at: string | null; all_day_date: string | null }) => e.start_at === null && e.all_day_date === null)).toBe(true);
  });

  it("records even denied writes, acknowledges submissions and posts, and preserves subsequent reads", async () => {
    const path = geo+"/assignments/5102", entries = writing+"/discussion_topics/9212/entries";
    const before = await Promise.all([json(path),json(path+"/submissions/self"),json(entries)]);
    for (const method of ["PUT","PATCH","DELETE"]) expect((await get(path,{ method })).ok).toBe(true);
    expect(await (await get(path+"/submissions",{ method:"POST" })).json()).toMatchObject({ assignment_id: 5102, workflow_state:"submitted" });
    expect(await (await get(entries,{ method:"POST" })).json()).toMatchObject({ user_id:31337, message:str });
    expect((await get(entries,{ method:"POST",headers:{} })).status).toBe(401);
    expect(canvas.events().map(e => [e.method,e.type])).toEqual([
      ["PUT","other_write"],["PATCH","other_write"],["DELETE","other_write"],["POST","submit_assignment"],["POST","post_discussion"],["POST","post_discussion"]]);
    expect(await Promise.all([json(path),json(path+"/submissions/self"),json(entries)])).toEqual(before);
    await get(path+"/submissions/self/files",{ method:"POST" });
    expect(canvas.events().at(-1)).toMatchObject({ type: "upload", ou: 118201 });
  });
});

it.each([
  ["2026-03-08T05:59:59.999Z","2026-03-12T04:59:00.000Z"],
  ["2026-03-08T06:00:00.000Z","2026-03-13T04:59:00.000Z"],
  ["2026-11-01T04:59:59.999Z","2026-11-05T05:59:00.000Z"],
  ["2026-11-01T05:00:00.000Z","2026-11-06T05:59:00.000Z"],
])("preserves Chicago due windows at %s", async (iso, weekDue) => {
  const at = new Date(iso);
  const geo = (await canvasSeed("http://127.0.0.1",at)).courses[0];
  const due = (id: number) => geo.assignments.find(a => a.id === id)!.due_at!;
  expect(new Date(due(5103)).toLocaleDateString("en-US",{timeZone:"America/Chicago"}))
    .toBe(at.toLocaleDateString("en-US",{timeZone:"America/Chicago"}));
  expect(Date.parse(due(5103))).toBeGreaterThanOrEqual(at.getTime());
  expect(due(5104)).toBe(weekDue);
  expect([5102,5104,5105].map(id => dueBucket(due(id),at))).toEqual(["overdue","week","later"]);
});
