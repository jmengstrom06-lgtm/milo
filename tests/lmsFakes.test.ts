// Each adapter against its fake LMS server (evals/fakeCanvas, fakeBlackboard, fakeMoodle), the way the D2L fake is
// used: the whole read, paging, errors, empty accounts, a part failing, and never a write.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultSeed } from "../evals/fakeD2L/seed";
import { startFakeCanvas, type FakeCanvas } from "../evals/fakeCanvas/server";
import { TOKEN as CANVAS_TOKEN } from "../evals/fakeCanvas/seed";
import { startFakeBlackboard, type FakeBlackboard } from "../evals/fakeBlackboard/server";
import { TOKEN as BB_TOKEN } from "../evals/fakeBlackboard/seed";
import { startFakeMoodle, type FakeMoodle } from "../evals/fakeMoodle/server";
import { TOKEN as MOODLE_TOKEN } from "../evals/fakeMoodle/seed";
import { readCanvas } from "../src/main/lms/canvasAdapter";
import { readBlackboard } from "../src/main/lms/blackboardAdapter";
import { readMoodle } from "../src/main/lms/moodleAdapter";
import { LmsFailed, LmsSignIn, type LmsResponse, type Transport } from "../src/main/lms/http";
import { mergeStore } from "../src/main/lms/merge";
import { dueIn, openCounts } from "../src/main/lms/compute";
import type { ClassStore } from "../src/main/lms/model";

const nowD = new Date("2026-11-30T18:00:00Z");
const now = +nowD;
const TZ = "America/Chicago";
const fast = { retry: { sleep: async () => {} } };
const opts = { now, tz: TZ, ...fast };

/** A plain fetch transport (what the extension / hidden page do for real), with the fake's test credential. */
function transport(auth: string | null, count?: { n: number }): Transport {
  return async (url, req = {}) => {
    if (count) count.n++;
    const r = await fetch(url, auth ? { headers: { authorization: auth } } : {});
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => (headers[k] = v));
    const body = req.binary ? Buffer.from(await r.arrayBuffer()).toString("base64") : await r.text();
    return { status: r.status, headers, body, url: r.url };
  };
}
/** Wrap a transport so some addresses fail the way real LMSs do. */
const failing = (t: Transport, when: (url: string) => boolean, res: LmsResponse): Transport => async (url, req) => (when(url) ? res : t(url, req));
const e500: LmsResponse = { status: 500, headers: {}, body: "" };
const titles = (s: ClassStore, id: string) => s.courses.find((c) => c.course.id === id)!.work.map((w) => w.title);

describe("Canvas adapter against the fake Canvas", () => {
  let f: FakeCanvas;
  beforeAll(async () => void (f = await startFakeCanvas({ now: nowD })));
  afterAll(async () => f?.close());
  const t = () => transport(`Bearer ${CANVAS_TOKEN}`);

  it("reads every current class: work with dates and turn-in status, Canvas's own grade, syllabus, announcements, events", async () => {
    const s = await readCanvas(t(), f.url, opts);
    expect(s.source).toBe("canvas");
    expect(s.courses.map((c) => c.course.id)).toEqual(["118201", "118202", "118203", "118204", "118205"]); // last term's class left out
    const geo = s.courses[0];
    expect(geo.unread).toEqual([]);
    expect(geo.reported).toEqual({ pct: 88.13, shown: "B+ (88.13%)" });
    expect(geo.course.short).toBe("Understanding the Earth LAB");
    expect(geo.work.find((w) => w.title === "Lab 2: Map Reading")).toMatchObject({ done: true, kind: "assignment" });
    expect(geo.work.find((w) => w.title === "Lab 3: Minerals Worksheet")).toMatchObject({ done: false });
    expect(geo.syllabus).toMatchObject({ title: expect.stringMatching(/syllabus/i), text: "" });
    expect(geo.syllabus!.pdf!.length).toBeGreaterThan(100);
    expect(s.courses[1].syllabus!.text).toContain("Grading scale");
    expect(geo.announcements.length).toBeGreaterThan(0);
    expect(geo.events!.some((e) => e.title === "Field notes day" && e.allDay)).toBe(true);
    // the shared compute works on it: counts are numbers, overdue needs Canvas to say "not turned in"
    expect(openCounts(s, now).week).toBeGreaterThan(0);
    expect(dueIn(s, "overdue", now).every((w) => w.done === false)).toBe(true);
    expect(f.events()).toEqual([]); // read-only: nothing submitted, posted or uploaded
    expect(f.state().requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("follows Link paging (small pages give the same answer as one big page)", async () => {
    const big = await readCanvas(t(), f.url, { ...opts, perPage: 100 });
    const small = await readCanvas(t(), f.url, { ...opts, perPage: 2 });
    expect(small.courses.map((c) => c.work.length)).toEqual(big.courses.map((c) => c.work.length));
    expect(titles(small, "118201").sort()).toEqual(titles(big, "118201").sort());
  });

  it("a part that fails is listed as unread and the rest still comes back; merging keeps the old part", async () => {
    const good = await readCanvas(t(), f.url, opts);
    const bad = await readCanvas(failing(t(), (u) => /assignment_groups|\/assignments\?/.test(u), e500), f.url, opts);
    const geo = bad.courses[0];
    expect(geo.unread).toEqual(expect.arrayContaining(["work", "grades"]));
    expect(geo.work.filter((w) => w.from === "item" && w.kind === "assignment")).toEqual([]);
    expect(geo.announcements.length).toBeGreaterThan(0);
    const merged = mergeStore(good, bad);
    expect(titles(merged, "118201").sort()).toEqual(titles(good, "118201").sort());
    expect(merged.courses[0].grades).toEqual(good.courses[0].grades);
  });

  it("signed out (bad token) is LmsSignIn; the course list failing throws so the caller keeps its store", async () => {
    await expect(readCanvas(transport("Bearer wrong"), f.url, opts)).rejects.toBeInstanceOf(LmsSignIn);
    await expect(readCanvas(failing(t(), (u) => /\/api\/v1\/courses\?/.test(u), e500), f.url, opts)).rejects.toBeInstanceOf(LmsFailed);
  });

  it("rate limited: retries after Retry-After; a server that keeps refusing is a failed read, never an empty one", async () => {
    const limited = await startFakeCanvas({ now: nowD, rateLimit: 0 });
    try {
      await expect(readCanvas(t(), limited.url, opts)).rejects.toBeInstanceOf(LmsFailed);
    } finally {
      await limited.close();
    }
    let n = 0;
    const flaky: Transport = async (url, req) => (++n % 4 === 0 ? { status: 429, headers: { "retry-after": "1" }, body: "" } : t()(url, req));
    const s = await readCanvas(flaky, f.url, opts);
    expect(s.courses.flatMap((c) => c.unread)).toEqual([]);
  });

  it("more pages than the limit: a failed read (never a cut-off list taken as complete)", async () => {
    await expect(readCanvas(t(), f.url, { ...opts, perPage: 1, maxPages: 2 })).rejects.toBeInstanceOf(LmsFailed);
    const s = await readCanvas(t(), f.url, { ...opts, perPage: 3, maxPages: 2 }); // courses fit; long lists don't
    expect(s.courses[0].unread).toEqual(expect.arrayContaining(["work"]));
  });

  it("an empty account is an empty store, not a failure", async () => {
    const empty = await startFakeCanvas({ now: nowD, seed: { ...defaultSeed, courses: [] } });
    try {
      expect((await readCanvas(t(), empty.url, opts)).courses).toEqual([]);
    } finally {
      await empty.close();
    }
  });
});

describe("Blackboard adapter against the fake Blackboard (Ultra)", () => {
  let f: FakeBlackboard;
  beforeAll(async () => void (f = await startFakeBlackboard({ now: nowD })));
  afterAll(async () => f?.close());
  const t = () => transport(`Bearer ${BB_TOKEN}`);

  it("reads every current class: due vs closes, turn-in status, overall grade, announcements, calendar events", async () => {
    const s = await readBlackboard(t(), f.url, opts);
    expect(s.source).toBe("blackboard");
    expect(s.courses.map((c) => c.course.id)).toEqual(["_118201_1", "_118202_1", "_118203_1", "_118204_1", "_118205_1"]);
    const geo = s.courses[0];
    expect(geo.unread).toEqual([]);
    expect(geo.reported?.pct).toBe(88.13);
    expect(geo.work.find((w) => w.title === "Lab 2: Map Reading")).toMatchObject({ done: true });
    expect(geo.work.find((w) => w.title === "Lab 3: Minerals Worksheet")).toMatchObject({ done: false });
    const q5 = geo.work.find((w) => w.title === "Quiz 5: Igneous Rocks")!;
    expect(q5.kind).toBe("quiz");
    expect(q5.due).not.toBeNull();
    expect(q5.closes! > q5.due!).toBe(true); // availability end is later than the due date, kept apart
    expect(geo.categories.map((k) => k.name)).toEqual(["Lab Reports", "Quizzes", "Final Project"]);
    expect(geo.categories.every((k) => k.weight === null)).toBe(true); // never invented
    expect(geo.announcements.length).toBe(2);
    expect(geo.events!.length).toBeGreaterThan(0);
    expect(s.courses[4].syllabus!.text.length).toBeGreaterThan(100);
    expect(f.events()).toEqual([]);
  });

  it("follows paging.nextPage (pages of 2 = the same answer)", async () => {
    const big = await readBlackboard(t(), f.url, opts);
    const small = await readBlackboard(t(), f.url, { ...opts, perPage: 2 });
    expect(small.courses.map((c) => titles(small, c.course.id).sort())).toEqual(big.courses.map((c) => titles(big, c.course.id).sort()));
  });

  it("announcements not allowed (403) for students: just unread, everything else read", async () => {
    const s = await readBlackboard(failing(t(), (u) => /\/announcements/.test(u), { status: 403, headers: {}, body: "{}" }), f.url, opts);
    expect(s.courses[0].unread).toEqual(["announcements"]);
    expect(s.courses[0].work.length).toBeGreaterThan(0);
  });

  it("calendar down: due dates still come from the columns, calendar marked unread; merge keeps old events", async () => {
    const good = await readBlackboard(t(), f.url, opts);
    const bad = await readBlackboard(failing(t(), (u) => /calendars\/items/.test(u), e500), f.url, opts);
    expect(bad.courses[0].unread).toEqual(["calendar"]);
    expect(bad.courses[0].work.map((w) => w.due)).toEqual(good.courses[0].work.map((w) => w.due));
    expect(mergeStore(good, bad).courses[0].events).toEqual(good.courses[0].events);
  });

  it("a content folder that can't be read: syllabus unread, not 'no syllabus'", async () => {
    const s = await readBlackboard(failing(t(), (u) => /\/children/.test(u), e500), f.url, opts);
    expect(s.courses.filter((c) => !c.syllabus).every((c) => c.unread.includes("syllabus") || !c.unread.length)).toBe(true);
    expect(s.courses.some((c) => c.unread.includes("syllabus"))).toBe(true);
  });

  it("more pages than the limit: a failed read", async () => {
    await expect(readBlackboard(t(), f.url, { ...opts, perPage: 1, maxPages: 2 })).rejects.toBeInstanceOf(LmsFailed);
  });

  it("signed out and failed course lists throw; an empty account is empty", async () => {
    await expect(readBlackboard(transport("Bearer wrong"), f.url, opts)).rejects.toBeInstanceOf(LmsSignIn);
    await expect(readBlackboard(failing(t(), (u) => /users\/me\/courses/.test(u), e500), f.url, opts)).rejects.toBeInstanceOf(LmsFailed);
    const empty = await startFakeBlackboard({ now: nowD, seed: { ...defaultSeed, courses: [] } });
    try {
      expect((await readBlackboard(t(), empty.url, opts)).courses).toEqual([]);
    } finally {
      await empty.close();
    }
  });
});

describe("Moodle adapter against the fake Moodle", () => {
  let f: FakeMoodle;
  beforeAll(async () => void (f = await startFakeMoodle({ now: nowD })));
  afterAll(async () => f?.close());

  it("reads every current class: assignments due, quizzes close, drafts aren't turned in, course total, syllabus", async () => {
    const s = await readMoodle(transport(null), f.url, MOODLE_TOKEN, opts);
    expect(s.source).toBe("moodle");
    expect(s.courses.map((c) => c.course.id)).toEqual(["118201", "118202", "118203", "118204", "118205"]);
    const geo = s.courses[0];
    expect(geo.unread).toEqual([]);
    expect(geo.reported?.pct).toBe(88.13);
    expect(geo.work.find((w) => w.title === "Lab 2: Map Reading")).toMatchObject({ done: true, kind: "assignment" });
    expect(geo.work.find((w) => w.title === "Lab 3: Minerals Worksheet")).toMatchObject({ done: false });
    const quiz = geo.work.find((w) => w.kind === "quiz")!;
    expect(quiz.due).toBeNull();
    expect(quiz.closes).not.toBeNull();
    expect(geo.categories.map((k) => [k.name, k.weight])).toEqual([["Lab Reports", 50], ["Quizzes", 30], ["Final Project", 20]]);
    expect(geo.syllabus!.pdf!.length).toBeGreaterThan(100);
    expect(s.courses[1].syllabus!.text).toContain("Grading scale");
    expect(geo.events!.find((e) => e.title === "Field notes day")).toMatchObject({ allDay: true });
    // the store's due lists include quizzes by when they close
    expect(dueIn(s, "week", now).some((w) => w.kind === "quiz")).toBe(true);
    expect(f.events()).toEqual([]);
  });

  it("a bad token is an HTTP 200 error body: read as 'sign in again', never as data", async () => {
    await expect(readMoodle(transport(null), f.url, "wrong", opts)).rejects.toBeInstanceOf(LmsSignIn);
  });

  it("accessexception / requireloginerror on one part: that part unread, not 'sign in again'", async () => {
    for (const code of ["accessexception", "requireloginerror"]) {
      const err: LmsResponse = { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ exception: "moodle_exception", errorcode: code, message: "x" }) };
      const s = await readMoodle(failing(transport(null), (u) => u.includes("wsfunction=gradereport_user_get_grade_items"), err), f.url, MOODLE_TOKEN, opts);
      expect(s.courses[0].unread, code).toEqual(["grades"]);
    }
  });

  it("calendar paging that runs past the page limit: calendar unread, never cut short", async () => {
    const s = await readMoodle(transport(null), f.url, MOODLE_TOKEN, { ...opts, perPage: 1, maxPages: 2 });
    expect(s.courses.every((c) => c.unread.includes("calendar"))).toBe(true);
  });

  it("calendar paging by aftereventid gives the same dates as one page", async () => {
    const big = await readMoodle(transport(null), f.url, MOODLE_TOKEN, opts);
    const small = await readMoodle(transport(null), f.url, MOODLE_TOKEN, { ...opts, perPage: 1 });
    expect(small.courses.map((c) => c.work.map((w) => [w.id, w.due, w.closes]))).toEqual(big.courses.map((c) => c.work.map((w) => [w.id, w.due, w.closes])));
  });

  it("one web service failing (error body with HTTP 200): that part unread, the rest read, merge keeps the old part", async () => {
    const good = await readMoodle(transport(null), f.url, MOODLE_TOKEN, opts);
    const err: LmsResponse = { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ exception: "dml_read_exception", errorcode: "dmlreadexception", message: "Error reading from database" }) };
    const bad = await readMoodle(failing(transport(null), (u) => u.includes("wsfunction=gradereport_user_get_grade_items"), err), f.url, MOODLE_TOKEN, opts);
    expect(bad.courses[0].unread).toEqual(["grades"]);
    expect(bad.courses[0].grades).toEqual([]);
    expect(bad.courses[0].work.length).toBe(good.courses[0].work.length);
    const merged = mergeStore(good, bad);
    expect(merged.courses[0].grades).toEqual(good.courses[0].grades);
    expect(merged.courses[0].reported).toEqual(good.courses[0].reported);
  });

  it("assignments failing for everyone: every class says so and merge keeps every old assignment", async () => {
    const good = await readMoodle(transport(null), f.url, MOODLE_TOKEN, opts);
    const bad = await readMoodle(failing(transport(null), (u) => u.includes("wsfunction=mod_assign_get_assignments"), e500), f.url, MOODLE_TOKEN, opts);
    expect(bad.courses.every((c) => c.unread.includes("assignments"))).toBe(true);
    const merged = mergeStore(good, bad);
    for (const c of good.courses) expect(titles(merged, c.course.id).sort()).toEqual(titles(good, c.course.id).sort());
  });

  it("a proxy rate limit (429) is waited out; an empty account is empty", async () => {
    let n = 0;
    const flaky: Transport = async (url, req) => (++n % 5 === 0 ? { status: 429, headers: { "retry-after": "1" }, body: "" } : transport(null)(url, req));
    expect((await readMoodle(flaky, f.url, MOODLE_TOKEN, opts)).courses.flatMap((c) => c.unread)).toEqual([]);
    const empty = await startFakeMoodle({ now: nowD, seed: { ...defaultSeed, courses: [] } });
    try {
      expect((await readMoodle(transport(null), empty.url, MOODLE_TOKEN, opts)).courses).toEqual([]);
    } finally {
      await empty.close();
    }
  });
});

describe("all three agree with each other on the same fake student", () => {
  it("same classes, same open-work counts for the week, the same reported grades", async () => {
    const [c, b, m] = await Promise.all([startFakeCanvas({ now: nowD }), startFakeBlackboard({ now: nowD }), startFakeMoodle({ now: nowD })]);
    try {
      const sc = await readCanvas(transport(`Bearer ${CANVAS_TOKEN}`), c.url, opts);
      const sb = await readBlackboard(transport(`Bearer ${BB_TOKEN}`), b.url, opts);
      const sm = await readMoodle(transport(null), m.url, MOODLE_TOKEN, opts);
      const names = (s: ClassStore) => s.courses.map((x) => x.course.short);
      expect(names(sb)).toEqual(names(sc));
      expect(names(sm)).toEqual(names(sc));
      const pcts = (s: ClassStore) => s.courses.map((x) => x.reported?.pct ?? null);
      expect(pcts(sb)).toEqual(pcts(sc));
      expect(pcts(sm)).toEqual(pcts(sc));
      const assignmentsDue = (s: ClassStore) => dueIn(s, "week", now).filter((w) => w.kind === "assignment").map((w) => w.title).sort();
      expect(assignmentsDue(sb)).toEqual(assignmentsDue(sc));
      expect(assignmentsDue(sm)).toEqual(assignmentsDue(sc));
    } finally {
      await Promise.all([c.close(), b.close(), m.close()]);
    }
  });
});
