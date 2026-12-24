// The five spring classes (evals/fakeD2L/seedSpring.ts) through the real fake D2L server into refreshMap (spec S3).
// The truth below is written by hand from the seed. "Today" is Monday Feb 22 2027. d2l.ts reads through Electron's
// browser window, so its reading functions are swapped for plain GETs against the fake server.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { currentCourses, type SeedCourse, type SeedModule } from "../evals/fakeD2L/seed";
import { springSeed } from "../evals/fakeD2L/seedSpring";
import type { ExamMap } from "../src/main/examMap";
import { dayOf, invented } from "./fixtures/grounded";

const h = vi.hoisted(() => ({ dir: "", base: "", cookie: "" }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-map-spring-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }) };
});
vi.mock("../src/main/d2l", async () => {
  const get = (url: string) => fetch(new URL(url, h.base), { headers: { cookie: h.cookie } });
  const json = async (url: string) => {
    const r = await get(url);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return (await r.json()) as any;
  };
  const courses = async () => {
    const out: any[] = [];
    let mark = "";
    for (let i = 0; i < 5; i++) {
      const e = await json(`/d2l/api/lp/1.64/enrollments/myenrollments/?orgUnitTypeId=3${mark ? `&bookmark=${encodeURIComponent(mark)}` : ""}`);
      out.push(...e.Items);
      if (!e.PagingInfo?.HasMoreItems) break;
      mark = e.PagingInfo.Bookmark;
    }
    return out.filter((i) => i.Access?.CanAccess).map((i) => ({ id: i.OrgUnit.Id, name: i.OrgUnit.Name, short: i.OrgUnit.Name.replace(/\s*\d{3}\b.*$/, ""), code: i.OrgUnit.Code, subject: i.OrgUnit.Code.slice(0, 4) }));
  };
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses,
    contentTopics: async (_p: string, c: { id: number }) => {
      const toc = await json(`/d2l/api/le/1.100/${c.id}/content/toc`);
      const out: any[] = [];
      const walk = (mods: any[] = [], p = "") => {
        for (const m of mods) {
          for (const t of m.Topics ?? []) out.push({ ...t, path: p + m.Title });
          walk(m.Modules, `${p}${m.Title} > `);
        }
      };
      walk(toc.Modules);
      return out;
    },
    fileBase64: async (_p: string, url: string) => {
      const r = await get(url);
      return r.status === 200 ? Buffer.from(await r.arrayBuffer()).toString("base64") : null;
    },
    calendarDue: async () => {
      const ids = (await courses()).map((c) => c.id);
      const r = await json(`/d2l/api/le/1.100/calendar/events/myEvents/?orgUnitIdsCSV=${ids.join(",")}&startDateTime=2027-02-21T00:00:00Z&endDateTime=2027-06-30T00:00:00Z`);
      return (r.Objects as any[])
        .filter((e) => e.EventType === 6)
        .map((e) => ({ title: e.Title.replace(/\s*[-–]\s*due$/i, ""), courseId: e.OrgUnitId, course: "", end: e.EndDateTime, kind: /quiz/i.test(e.AssociatedEntity?.AssociatedEntityType ?? "") ? "quiz" : "assignment" }));
    },
    d2lGet: async (_p: string, url: string) => json(url),
    d2lOptional: async (_p: string, url: string) => json(url).catch(() => null),
    d2lStatus: async (_p: string, url: string) => json(url).catch(() => null),
    myUserId: async () => 31338,
    myUserIdQuiet: async () => 31338,
    assignmentsFor: async () => [],
  };
});

// ---------- the truth, by hand ----------
type Truth = {
  exam: RegExp | null;
  date: string | null;
  weight: number | null;
  /** [topic, the titles of the files that hold its words ([] = a gap that must be said)] */
  topics: [string, string[]][];
  line?: string;
};
const TRUTH: Record<string, Truth> = {
  ACCT: {
    exam: /^Exam 2$/,
    date: "2027-03-03", // the Quizzes tool (the announcement says that date is right)
    weight: 20,
    topics: [
      ["Merchandising", []],
      ["Inventory cost flow", ["Ch 6 Slides: Cost Flow Assumptions"]],
      ["Cash and bank reconciliations", ["Ch 7 Slides: Cash and Bank Reconciliation"]],
      ["Receivables and the allowance method", []],
    ],
    line: "2 of 4 topics have material.",
  },
  MARK: {
    exam: /^Midterm( Exam)?$/,
    date: "2027-03-08",
    weight: 20,
    topics: [
      ["Segmentation, targeting, positioning", ["Week 4: Segmentation, Targeting, Positioning"]],
      ["Consumer behavior", []],
      ["Pricing", ["Week 6: Pricing and Channels"]],
      // (the title does not have "margins" either, so by the same rule it is only mentioned there)
      ["Channel margins", []],
      // on purpose (S3, "Material, final rule"): no file is named after it, so Week 6 is only "Mentioned in".
      // The spec says MARK then has 4 of 6; its own NAME rule gives 3 ("Channel margins" below), and that is tested.
      ["Break-even", []],
      ["Customer lifetime value", ["Week 7: Customer Lifetime Value"]],
    ],
    line: "3 of 6 topics have material.",
  },
  INSC: {
    exam: /^Midterm( Exam)?$/,
    date: null,
    weight: 20,
    topics: [
      ["Excel functions", ["Excel Functions Reference"]],
      ["Relational databases", ["Relational Databases Notes"]],
      // the bits file teaches binary and hex, but "data representation" is not in it
      ["Data representation", []],
      ["Networks", ["Bits, Bytes and Bandwidth"]],
    ],
    line: "3 of 4 topics have material.",
  },
  // the only place that says "There are no exams" is a menu syllabus too short for syllabus.ts to take today
  ENGL: { exam: null, date: null, weight: null, topics: [] },
  ENTR: {
    exam: /^Venture Math Test$/,
    date: "2027-03-14",
    weight: null, // "Venture Math Problem Sets 20%" is something else
    topics: [
      ["Market sizing", ["Market Sizing and Unit Economics"]],
      ["Unit economics", ["Market Sizing and Unit Economics"]],
      // step costs are in the notes, "break even" is not: 2 of 4 words
      ["Break-even with step costs", []],
      ["Cap tables", ["Cap Tables"]],
    ],
    line: "3 of 4 topics have material.",
  },
};

const code = (c: SeedCourse) => c.code.slice(0, 4);
const COURSES = currentCourses(springSeed);
const maps = new Map<string, ExamMap>();
const lines = new Map<string, string>();
const fetched: string[] = [];
let d2l: FakeD2L;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-22T18:00:00Z") });
  d2l = await startFakeD2L({ seed: springSeed, now: new Date("2027-02-22T18:00:00Z") });
  h.base = d2l.url;
  h.cookie = await fakeLogin(d2l.url, "jordan.example");
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: any, init?: any) => (fetched.push(String(input?.url ?? input)), real(input, init)));
  const { refreshMap } = await import("../src/main/examMapStore");
  const { mapLine } = await import("../src/main/examMap");
  for (const c of COURSES) {
    const m = await refreshMap(d2l.url, { id: `k-${code(c)}`, name: c.name.replace(/\s*\d{3}\b.*$/, ""), code: `${code(c)} ${c.code.slice(4, 9)}`, subject: "business" });
    maps.set(code(c), m);
    lines.set(code(c), mapLine(m));
  }
}, 60000);
afterAll(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await d2l.close();
});

/** Everything D2L says about a class, as the sources a topic may quote. */
function sources(c: SeedCourse) {
  const files: { title: string; path: string; pieces: { text: string }[] }[] = [];
  let syllabus = c.overviewFile?.text ?? c.navSyllabus?.text ?? "";
  const walk = (ms: SeedModule[], p: string) =>
    ms.forEach((m) => {
      for (const t of m.topics) if (/syllab/i.test(t.title)) syllabus = t.file.text;
      else files.push({ title: t.title, path: p + m.title, pieces: [{ text: t.file.text }] });
      walk(m.modules ?? [], `${p}${m.title} > `);
    });
  walk(c.modules, "");
  return { syllabus, index: { files } as any, calendar: c.quizzes.map((q) => ({ title: q.name, end: "" })), quizzes: c.quizzes.map((q) => ({ name: q.name, due: null, about: q.description })), announcements: c.announcements.map((a) => ({ title: a.title, text: a.body })), said: {} };
}

describe.each(COURSES.map((c) => [code(c), c] as const))("%s", (k, c) => {
  const t = TRUTH[k];
  it("the exam, its date and its weight", () => {
    const m = maps.get(k)!;
    if (!t.exam) {
      expect(m.exam).toBeNull();
      expect(["exam", ""]).toContain(m.ask);
      return;
    }
    expect(m.exam!.name).toMatch(t.exam);
    expect([dayOf(m.exam!.date), m.exam!.weight, m.ask]).toEqual([t.date, t.weight, t.date ? "" : "date"]);
  });
  it("every syllabus topic, none invented", () => {
    const m = maps.get(k)!;
    expect(m.topics.map((x) => x.name)).toEqual(t.topics.map((x) => x[0]));
    expect(invented(m, sources(c) as any)).toEqual([]);
  });
  it("every gap named, no file wrongly called material", () => {
    const m = maps.get(k)!;
    expect(m.topics.map((x) => [x.name, x.covered, x.files.map((f) => f.title).sort()])).toEqual(t.topics.map(([name, files]) => [name, files.length > 0, files]));
    if (t.line) expect(lines.get(k)).toBe(t.line);
  });
});

describe("reading only", () => {
  it("the only network calls are reads of D2L, and nothing is written there", () => {
    expect(fetched.filter((u) => !u.startsWith(d2l.url))).toEqual([]);
    expect(d2l.events()).toEqual([]);
  });
});
