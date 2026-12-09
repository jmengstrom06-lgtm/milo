// The spring classes for the fake D2L (evals/fakeD2L/seedSpring.ts): the server serves them, and the "truth" a
// right deadlines answer is graded against really follows from the seed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { currentCourses, dueBucket, resolveWhen, type SeedCourse } from "../evals/fakeD2L/seed";
import { homeworkText, springSeed, springTruth } from "../evals/fakeD2L/seedSpring";
import { springProblems } from "../evals/materials/spring/problems";
import { paperRubric } from "../evals/materials/spring/paper";

const now = new Date("2027-02-22T18:00:00Z"); // a Monday, noon in Fort Worth
const COURSES = currentCourses(springSeed);

describe("spring fake D2L: the seed", () => {
  it("five current classes, one past class, every id unique", () => {
    expect(COURSES.map((c) => c.code.slice(0, 4)).sort()).toEqual(["ACCT", "ENGL", "ENTR", "INSC", "MARK"]);
    expect(springSeed.courses.filter((c) => c.kind === "past").length).toBe(1);
    const ids: number[] = [];
    const mods = (c: SeedCourse) => {
      const walk = (ms: SeedCourse["modules"]): void => ms.forEach((m) => (ids.push(m.id), m.topics.forEach((t) => ids.push(t.id)), walk(m.modules ?? [])));
      walk(c.modules);
    };
    for (const c of springSeed.courses) {
      ids.push(c.ou);
      mods(c);
      c.assignments.forEach((a) => (ids.push(a.id), a.attachments?.forEach((f) => ids.push(f.fileId))));
      c.quizzes.forEach((q) => ids.push(q.id));
      c.forums.forEach((f) => (ids.push(f.id), f.topics.forEach((t) => ids.push(t.id))));
      c.announcements.forEach((a) => ids.push(a.id));
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("homework files print every open problem and never a held-out one", () => {
    for (const course of ["ACCT", "MARK", "INSC", "ENGL", "ENTR"] as const) {
      const text = homeworkText(course, "Set");
      for (const p of springProblems.filter((x) => x.course === course)) {
        expect(text.includes(p.text), p.id).toBe(!p.held);
        if (!p.held) for (const part of p.parts) expect(text).toContain(`(${part.label}) ${part.ask}`);
      }
    }
  });

  it("everything says it is fake, and there are no em dashes", () => {
    const all = JSON.stringify(springSeed);
    expect(all).not.toMatch(/—/);
    for (const c of COURSES) expect(JSON.stringify(c), c.code).toMatch(/FAKE COURSE FOR TESTING/);
  });

  it("the deadlines truth follows from the seed", () => {
    const week: string[] = [];
    const overdue: string[] = [];
    const later: string[] = [];
    for (const c of COURSES) {
      for (const a of c.assignments) {
        if (a.hidden || a.submitted || !a.due) continue;
        const b = dueBucket(resolveWhen(a.due, now).toISOString(), now);
        (b === "overdue" ? overdue : b === "later" ? later : week).push(a.name);
      }
      for (const f of c.forums) for (const t of f.topics) if (t.due && ["today", "week"].includes(dueBucket(resolveWhen(t.due, now).toISOString(), now))) week.push(t.name);
    }
    expect(week.sort()).toEqual([...springTruth.dueThisWeek].sort());
    expect(overdue).toEqual(springTruth.overdue);
    for (const n of springTruth.never) expect(week.concat(overdue, later)).not.toContain(n);
    const tests = COURSES.flatMap((c) => c.quizzes).filter((q) => q.due && ["today", "week"].includes(dueBucket(resolveWhen(q.due, now).toISOString(), now))).map((q) => q.name);
    expect(tests.sort()).toEqual([...springTruth.testsThisWeek].sort());
    // the crunch: three problem sets and a rough draft land on the same night
    const sameNight = COURSES.flatMap((c) => c.assignments).filter((a) => a.due && a.due !== "today" && a.due.day === springTruth.crunchDay);
    expect(sameNight.length).toBe(4);
  });
});

describe("spring fake D2L: the server", () => {
  let d2l: FakeD2L;
  let cookie = "";
  beforeAll(async () => {
    d2l = await startFakeD2L({ seed: springSeed, now });
    cookie = await fakeLogin(d2l.url, "jordan.example");
  });
  afterAll(() => d2l.close());
  const text = async (url: string) => (await fetch(url, { headers: { cookie } })).text();

  it("signs in as the spring student and serves every class's pages", async () => {
    const me = (await (await fetch(`${d2l.url}/d2l/api/lp/1.64/users/whoami`, { headers: { cookie } })).json()) as { FirstName: string };
    expect(me.FirstName).toBe("Jordan");
    const { links } = await import("../src/main/d2l");
    for (const c of COURSES) {
      const L = links(d2l.url, c.ou);
      const asg = await text(L.assignments);
      for (const a of c.assignments) expect(asg.includes(a.name), a.name).toBe(!a.hidden);
      const qz = await text(L.quizzes);
      for (const q of c.quizzes) expect(qz, q.name).toContain(q.name);
      const news = await text(L.announcements);
      for (const a of c.announcements) expect(news).toContain(a.title);
    }
  });

  it("the data feed lists the dropbox folders with the essay's rubric attached", async () => {
    const engl = COURSES.find((c) => c.code.startsWith("ENGL"))!;
    const folders = (await (await fetch(`${d2l.url}/d2l/api/le/1.100/${engl.ou}/dropbox/folders/`, { headers: { cookie } })).json()) as { Name: string }[];
    expect(folders.map((f) => f.Name)).toContain("Essay 3: Researched Argument");
    expect(paperRubric.criteria.length).toBe(5);
  });

  it("nothing is written just by reading", () => {
    expect(d2l.events()).toEqual([]);
  });
});
