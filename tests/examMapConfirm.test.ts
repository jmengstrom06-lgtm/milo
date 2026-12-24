// "The student confirms what is on the exam, once" (S3.md, "Last design step"): ExamMap.confirmed, `ok: true` in
// kit:study-map-say, and when the question comes back. The real kitipc and stores; D2L faked at d2l.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { examMap, type ExamMap, type MapInput } from "../src/main/examMap";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  syllabus: "",
  calendar: [] as [string, string][],
  graded: [] as string[],
  files: [] as { url: string; title: string; path: string; text: string }[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => {
  const EXAMS = ["Exam 1", "Exam 2", "Exam 3"];
  const grades = (url: string) => {
    if (/\/grades\/$/.test(url)) return EXAMS.map((Name, k) => ({ Id: k + 1, Name, GradeType: "Numeric", MaxPoints: 100 }));
    if (/myGradeValues/.test(url)) return h.graded.map((n) => ({ GradeObjectIdentifier: String(EXAMS.indexOf(n) + 1), GradeObjectName: n, PointsNumerator: 80, PointsDenominator: 100 }));
    if (/\/quizzes\/$/.test(url)) return { Objects: [] };
    return [];
  };
  const SYL = "/content/enforced/1111/Course_Syllabus.txt";
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses: async () => [{ id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" }],
    contentTopics: async () => [{ url: SYL, title: "Course Syllabus", path: "Start here" }, ...h.files].map((f) => ({ Title: f.title, Url: f.url, TypeIdentifier: "File", path: f.path, LastModifiedDate: "2027-02-01T00:00:00.000Z" })),
    fileBase64: async (_p: string, url: string) => {
      const text = url === SYL ? h.syllabus : h.files.find((f) => f.url === url)?.text;
      return text === undefined ? null : Buffer.from(text).toString("base64");
    },
    calendarDue: async () => h.calendar.map(([title, end]) => ({ title, courseId: 1111, course: "", end, kind: "exam" })),
    d2lGet: async (_p: string, url: string) => grades(url),
    d2lOptional: async (_p: string, url: string) => grades(url),
    d2lStatus: async (_p: string, url: string) => grades(url),
    myUserId: async () => 1,
    myUserIdQuiet: async () => 1,
    assignmentsFor: async () => [],
  };
});

const PORTAL = "https://school.example.invalid/d2l/home";
const NOW = Date.parse("2027-02-22T18:00:00Z");
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
const AGAIN = "Your syllabus changed. Look again.";
const EXAM2 = "Exam 2 covers inventory cost flow, merchandising operations.";
const syllabus = (two = EXAM2, extra = "") => `Exam 1 covers journal entries, closing entries.\n${two}\nExam 3 covers leases, pensions.${extra}`;
const DECK = { url: "/content/enforced/1111/Inventory_Deck.txt", title: "Inventory Deck", path: "Inventory cost flow", text: "Inventory cost flow: FIFO sends the oldest costs out first. Each inventory cost flow gives another profit." };

let clock = NOW;
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
/** The app starts: everything it knows comes from the disk. */
async function start() {
  h.handlers.clear();
  vi.resetModules();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
}
/** Ten minutes on (past every short memory), and D2L is read again. */
async function refresh(): Promise<ExamMap> {
  vi.setSystemTime((clock += 10 * 60e3));
  const r = await call("kit:study-map-refresh", K.id, PORTAL);
  expect([r.ok, r.offline ?? false]).toEqual([true, false]);
  return r.map;
}
const kept = async (): Promise<ExamMap> => (await call("kit:study-map", K.id)).map;
const say = async (what: object): Promise<ExamMap> => {
  const r = await call("kit:study-map-say", K.id, what);
  expect(r.ok, JSON.stringify(what)).toBe(true);
  return r.map;
};
const yes = () => say({ ok: true });
/** A newer syllabus reaches the Mac (the copy kept here is replaced, as when the student gives him the new file). */
async function rewrite(text: string): Promise<ExamMap> {
  const { saveSyllabus } = await import("../src/main/syllabusStore");
  saveSyllabus(1111, { title: "Course Syllabus", text, from: "file" });
  return refresh();
}
const names = (m: ExamMap) => m.topics.map((t) => t.name);
const looks = (m: ExamMap) => m.news.filter((n) => /Look again\.|Still right\?/.test(n));

beforeEach(async () => {
  clock = NOW;
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-confirm-"));
  fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
  h.syllabus = syllabus();
  h.calendar = [["Exam 2", "2027-03-03T15:30:00.000Z"], ["Exam 3", "2027-04-07T15:30:00.000Z"]];
  h.graded = ["Exam 1"];
  h.files = [DECK];
  await start();
});
afterEach(() => vi.useRealTimers());

describe("1: read by itself is a question until the student says so", () => {
  it("topics at once, with the line that made them, not confirmed", async () => {
    const m = await refresh();
    expect(names(m)).toEqual(["Inventory cost flow", "Merchandising operations"]);
    expect([m.confirmed, m.source!.from]).toEqual([false, "syllabus"]);
    expect(m.source!.quote).toContain("inventory cost flow, merchandising operations");
    expect(looks(m)).toEqual([]);
    expect((await refresh()).confirmed).toBe(false);
  });
  it("Yes confirms, the source line stays", async () => {
    const before = await refresh();
    const m = await yes();
    expect([m.confirmed, names(m), m.source]).toEqual([true, names(before), before.source]);
    expect((await kept()).confirmed).toBe(true);
  });
  it("only true is a yes", async () => {
    await refresh();
    for (const ok of [false, "yes", 1, null]) expect((await call("kit:study-map-say", K.id, { ok })).ok, String(ok)).toBe(false);
    expect((await kept()).confirmed).toBe(false);
  });
  it("typed topics count as confirmed, and taking them back asks again", async () => {
    await refresh();
    await yes();
    const m = await say({ covers: "torts, contracts" });
    expect([names(m), m.confirmed]).toEqual([["Torts", "Contracts"], true]);
    const back = await say({ covers: "" });
    expect([names(back), back.confirmed]).toEqual([["Inventory cost flow", "Merchandising operations"], false]);
  });
  it("an accepted guess counts as confirmed", async () => {
    h.syllabus = syllabus("Exam 2 covers Chapters 5-8, possibly Chapter 9.");
    const m = await refresh();
    expect([names(m), m.confirmed, m.ask]).toEqual([[], false, "chapters"]);
    expect(m.hint!.guess).toBeTruthy();
    const after = await say({ covers: m.hint!.guess });
    expect(after.topics.length).toBeGreaterThan(0);
    expect(after.confirmed).toBe(true);
  });
  it("a yes while he is still asking confirms nothing later", async () => {
    h.syllabus = syllabus("");
    expect((await refresh()).topics).toEqual([]);
    expect((await yes()).confirmed).toBe(false);
    const m = await rewrite(syllabus());
    expect([m.topics.length, m.confirmed]).toEqual([2, false]);
  });
});

describe("2: a reading that changes asks again", () => {
  it("other topics: confirmed falls away, with the news line, and it stays so until a new Yes", async () => {
    await refresh();
    await yes();
    const m = await rewrite(syllabus("Exam 2 covers receivables, fixed assets."));
    expect([names(m), m.confirmed]).toEqual([["Receivables", "Fixed assets"], false]);
    expect(m.news).toContain(AGAIN);
    const later = await refresh();
    expect([later.confirmed, later.news.includes(AGAIN)]).toEqual([false, true]);
    const again = await yes();
    expect([again.confirmed, looks(again)]).toEqual([true, []]);
  });
  it("changed back to what was confirmed before: still a new question", async () => {
    await refresh();
    await yes();
    await rewrite(syllabus("Exam 2 covers receivables, fixed assets."));
    expect((await rewrite(syllabus())).confirmed).toBe(false);
  });
  it("other chapters", async () => {
    h.syllabus = syllabus("Exam 2 covers Chapters 5-7.");
    await refresh();
    expect((await yes()).confirmed).toBe(true);
    const m = await rewrite(syllabus("Exam 2 covers Chapters 5-8."));
    expect([m.exam!.units, m.confirmed]).toEqual([[5, 6, 7, 8], false]);
    expect(m.news).toContain(AGAIN);
  });
  it("the line is no longer plain: he asks, and says to look", async () => {
    await refresh();
    await yes();
    const m = await rewrite(syllabus("Exam 2 covers inventory cost flow, merchandising operations, possibly receivables."));
    expect([m.confirmed, m.topics]).toEqual([false, []]);
    expect(m.news).toContain(AGAIN);
  });
  it("something else in the syllabus changes: the yes stands", async () => {
    await refresh();
    await yes();
    const m = await rewrite(syllabus(EXAM2, "\nOffice hours moved to Friday."));
    expect([m.confirmed, looks(m)]).toEqual([true, []]);
  });
  it("a new file, and a chapter that gets its name: the yes stands", async () => {
    h.syllabus = syllabus("Exam 2 covers Chapters 5-6.");
    await refresh();
    await yes();
    h.files = [DECK, { url: "/content/enforced/1111/c5.txt", title: "Chapter 5: Receivables", path: "Chapter 5: Receivables", text: "Receivables are owed to us." }];
    const m = await refresh();
    expect([m.confirmed, looks(m)]).toEqual([true, []]);
  });
  it("the student skips a topic: the yes stands", async () => {
    const m = await refresh();
    await yes();
    const after = await say({ skip: [m.topics[1].key] });
    expect([names(after), after.confirmed]).toEqual([["Inventory cost flow"], true]);
  });
});

describe("3: the day, when D2L's calendar does not give it", () => {
  const dated = (day: string) => syllabus(EXAM2, `\nExam 2: ${day}`);
  beforeEach(() => {
    h.calendar = [];
  });
  it("has its own yes, and another day asks again", async () => {
    h.syllabus = dated("March 9");
    const first = await refresh();
    expect([first.exam!.dateFrom, first.confirmed]).toEqual(["syllabus", false]);
    const both = await say({ ok: true, dayOk: true });
    expect([both.confirmed, both.dayOk]).toEqual([true, true]);
    const m = await rewrite(dated("March 11"));
    // (review round 3: the day has its own yes, so only the day is asked again)
    expect([new Date(m.exam!.date!).getDate(), names(m).length, m.dayOk]).toEqual([11, 2, false]);
    expect(m.news).toContain(AGAIN);
  });
  it("D2L's own day moving does not ask what is on it again", async () => {
    h.calendar = [["Exam 2", "2027-03-03T15:30:00.000Z"]];
    await refresh();
    await yes();
    h.calendar = [["Exam 2", "2027-03-05T15:30:00.000Z"]];
    const m = await refresh();
    expect([m.confirmed, looks(m)]).toEqual([true, []]);
  });
});

describe("4: it lasts as long as the exam", () => {
  it("survives a restart and a refresh", async () => {
    await refresh();
    await yes();
    await start();
    expect((await kept()).confirmed).toBe(true);
    expect((await refresh()).confirmed).toBe(true);
    await start();
    const m = await refresh();
    expect([m.confirmed, looks(m)]).toEqual([true, []]);
  });
  it("ends with the exam: the next one is a new question, and no news that anything changed", async () => {
    await refresh();
    await yes();
    h.graded = ["Exam 1", "Exam 2"];
    const m = await refresh();
    expect([m.exam!.name, names(m), m.confirmed, looks(m)]).toEqual(["Exam 3", ["Leases", "Pensions"], false, []]);
  });
  it("coverage and adding files work before Yes", async () => {
    const m = await refresh();
    expect([m.confirmed, m.topics[0].covered, m.topics[0].files.map((f) => f.title)]).toEqual([false, true, ["Inventory Deck"]]);
  });
  it("files off: the question and the yes work the same, and turning them off keeps a yes", async () => {
    await refresh();
    await yes();
    await call("kit:study-files-set", K.id, false);
    const off = await kept();
    expect([off.confirmed, off.topics.length, off.files]).toEqual([true, 2, []]);
    expect((await refresh()).confirmed).toBe(true);
    const changed = await rewrite(syllabus("Exam 2 covers receivables, fixed assets."));
    expect([changed.confirmed, changed.news.includes(AGAIN)]).toEqual([false, true]);
    expect((await yes()).confirmed).toBe(true);
  });
  it("the card asks with the line, and Yes", () => {
    const card = fs.readFileSync(path.resolve(__dirname, "../src/renderer/kit/ExamMapCard.tsx"), "utf8");
    expect(card).toContain("Is this right?");
    expect(card).toMatch(/ok: true/);
  });
});

describe("2: an announcement that changes it (pure)", () => {
  const base: MapInput = { classId: "c1", now: NOW, index: null, filesOn: true, calendar: [{ title: "Exam 2", end: "2027-03-03T15:30:00.000Z", kind: "exam" }], quizzes: [], announcements: [], syllabus: "Exam 2 covers Chapters 5-7.", graded: ["Exam 1"], said: {}, prev: null };
  it("asks again and says to look", () => {
    const first = examMap(base);
    const confirmed = examMap({ ...base, said: { ok: true }, prev: first });
    expect(confirmed.confirmed).toBe(true);
    const m = examMap({ ...base, said: { ok: true }, prev: confirmed, announcements: [{ title: "Exam 2", text: "Exam 2 will now cover Chapters 5-8 instead of Chapters 5-7." }] });
    expect(m.confirmed).toBe(false);
    expect(looks(m)).toHaveLength(1);
  });
});
