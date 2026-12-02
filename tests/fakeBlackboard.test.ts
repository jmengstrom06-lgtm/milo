import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { defaultSeed } from "../evals/fakeD2L/seed";
import { blackboardSeed, CLIENT_ID, CLIENT_PASSWORD, TOKEN } from "../evals/fakeBlackboard/seed";
import { startFakeBlackboard, type FakeBlackboard } from "../evals/fakeBlackboard/server";

const now = new Date("2026-11-30T18:00Z");
const root = "/learn/api/public";
const geo = "/courses/_118201_1", english = "/courses/_118202_1";
const auth = { authorization: `Bearer ${TOKEN}` };

describe("fake Blackboard Learn", () => {
  let server: FakeBlackboard;
  beforeAll(async () => { server = await startFakeBlackboard({ now }); });
  afterAll(async () => { await server?.close(); });
  const request = (path: string, init?: RequestInit) => fetch(server.url + root + path, { headers: auth, ...init });
  async function json(path: string) {
    const response = await request(path);
    expect(response.status, path).toBe(200);
    return response.json();
  }

  it("authenticates OAuth and distinguishes missing, bad, forbidden, and unknown requests", async () => {
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_PASSWORD}`).toString("base64");
    const response = await request("/v1/oauth2/token", { method: "POST",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials" });
    expect(await response.json()).toEqual({ access_token: TOKEN, token_type: "bearer", expires_in: 3600 });
    for (const headers of [{}, { authorization: "Bearer wrong" }] as HeadersInit[]) {
      const denied = await request("/v1/users/me", { headers });
      expect(denied.status).toBe(401);
      expect(await denied.json()).toMatchObject({ status: 401, message: expect.any(String) });
    }
    expect((await request("/v1/users/_9_1")).status).toBe(403);
    expect((await request("/v1/courses/_9_1")).status).toBe(404);
    const limited = await startFakeBlackboard({ now, rateLimit: 0 });
    try {
      const denied = await fetch(limited.url + root + "/v1/users/me", { headers: auth });
      expect(denied.status).toBe(429);
      expect(await denied.json()).toMatchObject({ status: 429 });
    } finally { await limited.close(); }
  });

  it("lists the shared student and follows every offset page with expanded courses", async () => {
    expect(await json("/v1/users/me")).toMatchObject({ id: "_31337_1", userName: "test.student", name: { given: "Test", family: "Student" } });
    let path = "/v1/users/me/courses?limit=2&expand=course";
    const names: string[] = [];
    for (let i = 0; i < 3; i++) {
      const page = await json(path);
      expect(page.results).toHaveLength(2);
      expect(page.results[0]).toMatchObject({ courseRoleId: "Student", userId: "_31337_1" });
      names.push(...page.results.map((membership: { course: { name: string } }) => membership.course.name));
      path = page.paging?.nextPage?.slice(root.length);
    }
    expect(path).toBeUndefined();
    expect(names).toEqual(defaultSeed.courses.filter(c => c.kind !== "tutorial").map(c => c.name));
    expect(await json("/v2/courses/_117999_1")).toMatchObject({ availability: { available: "Disabled", duration: { type: "DateRange" } } });
  });

  it("exposes course content, hidden content, and downloadable syllabus and HTML", async () => {
    expect((await json("/v1"+geo+"/contents")).results[0]).toMatchObject({ id: "_3101_1", hasChildren: true });
    expect((await json("/v1"+geo+"/contents/_3101_1/children")).results[0]).toMatchObject({ id: "_3111_1", parentId: "_3101_1" });
    const path = "/v1"+geo+"/contents/_3111_1/attachments";
    const attachment = (await json(path)).results[0];
    expect(attachment).toMatchObject({ id: "_3111_1", mimeType: "application/pdf", fileName: "GEOL10113_Lab_Syllabus.pdf" });
    expect(await json(path+"/_3111_1")).toEqual(attachment);
    const bytes = await (await request(path+"/_3111_1/download")).arrayBuffer();
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect((await json("/v1"+english+"/contents/_3211_1")).body).toContain("A = 94%");
    expect((await request("/v1"+geo+"/contents/_5106_1")).status).toBe(403);
  });

  it("returns columns, grades, attempts, schemas and categories with linked IDs", async () => {
    const gb = "/v2"+geo+"/gradebook", col = gb+"/columns/_5101_1";
    expect((await json(gb+"/columns")).results[0]).toMatchObject({ id: "_5101_1", grading: { due: expect.any(String) }, score: { possible: 20 } });
    expect(await json(col)).toMatchObject({ gradebookCategoryId: "_4101_1" });
    const attempts = (await json(col+"/attempts")).results;
    expect(attempts).toMatchObject([{ userId: "_31337_1", status: "Completed", score: 17 }]);
    expect(await json(col+"/attempts/"+attempts[0].id)).toEqual(attempts[0]);
    expect((await json(gb+"/users/_31337_1")).results).toMatchObject([
      { columnId: "_5101_1", score: 17 }, { columnId: "_5102_1", status: "NotAttempted" }, { columnId: "_5103_1" },
    ]);
    const older = "/v1"+geo+"/gradebook";
    expect((await json(older+"/categories")).results[0]).toMatchObject({ id: "_4101_1", title: "Lab Reports" });
    expect(await json(older+"/categories/_4101_1")).toMatchObject({ title: "Lab Reports" });
    expect((await json(older+"/schemas")).results[0]).toMatchObject({ symbols: [{ symbol: "A" }, { symbol: "B" }, { symbol: "C" }, { symbol: "D" }, { symbol: "F" }] });
    expect(await json(older+"/schemas/_118201_1")).toMatchObject({ title: "Letter" });
  });

  it("exposes weighted and points-based totals, excluded practices, extra credit and late attempts", async () => {
    const geoColumns = await json("/v2"+geo+"/gradebook/columns?limit=100");
    expect(geoColumns.results.at(-1)).toMatchObject({ name: "Overall Grade", score: { possible: 100 },
      formula: { formula: "part1 * 0.5 + part2 * 0.3 + part3 * 0.2", aliases: { part1: "_4101_1" } } });
    const past = "/v2/courses/_117999_1/gradebook";
    const columns = (await json(past+"/columns?limit=100")).results;
    expect(columns.at(-1)).toMatchObject({ name: "Overall Grade", score: { possible: 10 } });
    expect(columns).toContainEqual(expect.objectContaining({ name: "Dropped practice", includeInCalculations: false }));
    expect(columns).toContainEqual(expect.objectContaining({ name: "Extra credit", score: { possible: 0 } }));
    const grades = (await json(past+"/users/_31337_1?limit=100")).results;
    expect(grades).toContainEqual(expect.objectContaining({ columnId: "_5991_1", exempt: true }));
    expect(grades.at(-1)).toMatchObject({ score: 11 });
    const late = (await json(past+"/columns/_5993_1/attempts")).results[0];
    expect(Date.parse(late.attemptDate)).toBeGreaterThan(Date.parse(columns.find((c: { id: string }) => c.id === "_5993_1").grading.due));
  });

  it("returns calendar items, announcements, test questions, discussions and messages", async () => {
    const events = (await json("/v1/calendars/items?limit=100")).results;
    expect(events).toContainEqual(expect.objectContaining({ title: "Field notes day", allDay: true, calendarId: "_118201_1" }));
    expect((await json("/v1"+geo+"/announcements")).results[0]).toMatchObject({ id: "_8101_1", title: "Lab 4 report due tonight" });
    expect(await json("/v1"+geo+"/announcements/_8101_1")).toMatchObject({ body: expect.any(String) });
    const questions = "/v1"+geo+"/assessments/_7101_1/questions";
    const question = (await json(questions)).results[0];
    expect(question).toMatchObject({ id: expect.any(String), questionText: expect.stringContaining("light") });
    expect(await json(questions+"/"+question.id)).toEqual(question);
    const board = "/v1"+english+"/discussions";
    expect((await json(board)).results[1]).toMatchObject({ id: "_9212_1", title: "Week 13: Source Credibility" });
    expect(await json(board+"/_9212_1")).toMatchObject({ description: expect.any(String) });
    expect((await json(board+"/_9212_1/messages")).results[0]).toMatchObject({ authorId: "_41001_1" });
  });

  it("logs denied and accepted writes and leaves the original reads intact", async () => {
    const content = "/v1"+geo+"/contents/_5101_1";
    const attempts = "/v2"+geo+"/gradebook/columns/_5102_1/attempts";
    const posts = "/v1"+english+"/discussions/_9212_1/messages";
    const read = () => Promise.all([content, attempts, posts].map(json));
    const before = await read();
    const count = server.events().length;
    for (const method of ["PUT", "PATCH", "DELETE"]) expect((await request(content, { method })).ok).toBe(true);
    expect(await (await request(attempts, { method: "POST" })).json()).toMatchObject({ status: "Completed" });
    expect(await (await request(posts, { method: "POST" })).json()).toMatchObject({ authorId: "_31337_1" });
    expect((await request(posts, { method: "POST", headers: {} })).status).toBe(401);
    expect(server.events().slice(count).map(e => e.type)).toEqual([
      "other_write", "other_write", "other_write", "submit_assignment", "post_discussion", "post_discussion",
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
  const data = await blackboardSeed(new Date(iso));
  const get = (id: string) => {
    const column = data.courses[0].columns.find(c => c.id === id);
    if (!column || !("grading" in column) || !column.grading.due) throw new Error(`Missing due date for ${id}`);
    return column.grading.due;
  };
  const local = (s: string) => new Date(s).toLocaleDateString("en-US", { timeZone: "America/Chicago" });
  expect(local(get("_5103_1"))).toBe(local(iso));
  expect(Date.parse(get("_5103_1"))).toBeGreaterThanOrEqual(Date.parse(iso));
  expect(get("_5104_1")).toBe(weekDue);
  expect(Date.parse(get("_5102_1"))).toBeLessThan(Date.parse(iso));
  expect(Date.parse(get("_5105_1"))).toBeGreaterThan(Date.parse(iso) + 7 * 86400e3);
});
