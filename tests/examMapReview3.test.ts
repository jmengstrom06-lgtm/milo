// The Exam Map after review round 3 (S3.md, "Fixes after review round 3", 7 points): the day as a question of its own,
// material that only a definition or a name makes, a new line after a Yes, the later sentence, slash days, trailing
// numbers, and a Yes that belongs to its line. Store tests: the real kitipc and stores, D2L faked at d2l.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { coverage, dateIn, findNextExam } from "../src/main/classGuide";
import { examMap, mapLine, type ExamMap, type MapInput } from "../src/main/examMap";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { mentionedLine } from "../src/renderer/kit/examMapText";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  syllabus: "",
  calendar: [] as [string, string][],
  quizzes: [] as { Name: string; DueDate: string }[],
  news: [] as { Title: string; Body: { Text: string } }[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => {
  const answer = (url: string) => {
    if (/\/grades\/$/.test(url)) return [{ Id: 1, Name: "Exam 1", GradeType: "Numeric", MaxPoints: 100 }];
    if (/myGradeValues/.test(url)) return [{ GradeObjectIdentifier: "1", GradeObjectName: "Exam 1", PointsNumerator: 80, PointsDenominator: 100 }];
    if (/\/quizzes\/$/.test(url)) return { Objects: h.quizzes };
    if (/\/news\/$/.test(url)) return h.news;
    return [];
  };
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses: async () => [{ id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" }],
    contentTopics: async () => [{ Title: "Course Syllabus", Url: "/content/enforced/1111/Course_Syllabus.txt", TypeIdentifier: "File", path: "Start here", LastModifiedDate: "2027-02-01T00:00:00.000Z" }],
    fileBase64: async () => Buffer.from(h.syllabus).toString("base64"),
    calendarDue: async () => h.calendar.map(([title, end]) => ({ title, courseId: 1111, course: "", end, kind: "exam" })),
    d2lGet: async (_p: string, url: string) => answer(url),
    d2lOptional: async (_p: string, url: string) => answer(url),
    d2lStatus: async (_p: string, url: string) => answer(url),
    myUserId: async () => 1,
    myUserIdQuiet: async () => 1,
    assignmentsFor: async () => [],
  };
});

const at = (mo: number, day: number, hh = 12, min = 0) => new Date(mo >= 8 ? 2026 : 2027, mo - 1, day, hh, min).getTime();
const iso = (mo: number, day: number, hh = 12, min = 0) => new Date(at(mo, day, hh, min)).toISOString();
const NOW = at(10, 5); // a Monday
const PORTAL = "https://school.example.invalid/d2l/home";
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
const TOPICS = "Exam 2 covers inventory cost flow, merchandising operations.";
const input = (o: Partial<MapInput> = {}): MapInput => ({ classId: "c1", now: NOW, index: null, filesOn: true, calendar: [], quizzes: [], announcements: [], syllabus: "", graded: ["Exam 1"], said: {}, prev: null, ...o });
const cal = [{ title: "Exam 2", end: iso(10, 22, 9, 30), kind: "exam" }];
const names = (m: ExamMap) => m.topics.map((t) => t.name);
const day = (m: ExamMap) => (m.exam?.date ? `${new Date(m.exam.date).getMonth() + 1}/${new Date(m.exam.date).getDate()}` : null);
const flat = (s: string) => s.replace(/\s+/g, " ").toLowerCase();

// ---------- the store ----------
let clock = NOW;
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
async function start() {
  h.handlers.clear();
  vi.resetModules();
  const { registerKit } = await import("../src/main/kitipc");
  registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
}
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
async function rewrite(text: string): Promise<ExamMap> {
  const { saveSyllabus } = await import("../src/main/syllabusStore");
  saveSyllabus(1111, { title: "Course Syllabus", text, from: "file" });
  return refresh();
}
const announce = (text: string, title = "Exam 2") => h.news.unshift({ Title: title, Body: { Text: text } });

function fresh() {
  beforeEach(async () => {
    clock = NOW;
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r3-"));
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
    h.syllabus = TOPICS;
    h.calendar = [["Exam 2", iso(10, 22, 9, 30)]];
    h.quizzes = [];
    h.news = [];
    await start();
  });
  afterEach(() => vi.useRealTimers());
}

describe("1: the day is a question of its own", () => {
  fresh();
  const WRITTEN = `${TOPICS}\nExam 2: October 27`;
  beforeEach(() => {
    h.calendar = [];
    h.syllabus = WRITTEN;
  });
  const flags = (m: ExamMap) => [m.confirmed, m.dayOk];

  it("a day from the syllabus beside read topics: two questions, each with its own yes", async () => {
    const m = await refresh();
    expect([day(m), ...flags(m)]).toEqual(["10/27", false, false]);
    expect(flags(await say({ dayOk: true }))).toEqual([false, true]);
    expect(flags(await say({ ok: true }))).toEqual([true, true]);
  });
  it("a yes to the topics is not a yes to the day; one tap may answer both", async () => {
    await refresh();
    expect(flags(await say({ ok: true }))).toEqual([true, false]);
    expect(flags(await say({ ok: true, dayOk: true }))).toEqual([true, true]);
  });
  it("typed topics never confirm the day", async () => {
    await refresh();
    const m = await say({ covers: "torts, contracts" });
    expect([day(m), ...flags(m)]).toEqual(["10/27", true, false]);
  });
  it("asked when nothing is known about the contents", async () => {
    h.syllabus = "ACCT 20353 Fundamentals of Accounting\nGrading: three exams and weekly homework.\nExam 2: October 27";
    const m = await refresh();
    expect([names(m), day(m), m.dayOk]).toEqual([[], "10/27", false]);
    expect(m.day!.quote).toContain("October 27");
    expect((await say({ dayOk: true })).dayOk).toBe(true);
  });
  it("only true is a yes to the day", async () => {
    await refresh();
    for (const dayOk of [false, "yes", 1, null]) expect((await call("kit:study-map-say", K.id, { dayOk })).ok, String(dayOk)).toBe(false);
    expect((await kept()).dayOk).toBe(false);
  });
  it("an announcement's day is a question too", async () => {
    h.syllabus = TOPICS;
    announce("Exam 2 is on October 29.");
    const m = await refresh();
    expect([day(m), m.exam!.dateFrom, m.dayOk]).toEqual(["10/29", "announcement", false]);
  });
  it("D2L's calendar, its quiz tool and the student's own day need none", async () => {
    h.calendar = [["Exam 2", iso(10, 22, 9, 30)]];
    expect((await refresh()).dayOk).toBe(true);
    h.calendar = [];
    h.quizzes = [{ Name: "Exam 2", DueDate: iso(10, 23, 23, 59) }];
    const q = await refresh();
    expect([q.exam!.dateFrom, q.dayOk]).toEqual(["quiz", true]);
    h.quizzes = [];
    await refresh();
    const mine = await say({ date: "2026-10-28" });
    expect([day(mine), mine.dayOk]).toEqual(["10/28", true]);
  });
  it("the yes is kept over a restart, and another day asks again", async () => {
    await refresh();
    await say({ dayOk: true });
    await start();
    expect((await refresh()).dayOk).toBe(true);
    const m = await rewrite(`${TOPICS}\nExam 2: November 3`);
    expect([day(m), m.dayOk]).toEqual(["11/3", false]);
    expect(m.news.join(" ")).toMatch(/Look again|Still right\?/);
    expect((await refresh()).dayOk).toBe(false);
  });
  it("a span, a pair or an 'or' is never one day: he asks when it is, with the line", () => {
    for (const line of ["Exam 2: Oct 19 - Oct 23", "Exam 2: October 19-23", "Exam 2: Oct 20 & 22", "Exam 2: Oct 22 or 27", "Exam 2: Oct 22 or Oct 27", "Exam 2: Oct 20 and Oct 22", "Exam 2: between October 19 and October 23", "Exam 2 (Oct 19 to Oct 23)"]) {
      const m = examMap(input({ syllabus: `${line}\n${TOPICS}` }));
      expect([m.exam?.name, m.exam?.date, m.ask, m.dayOk], line).toEqual(["Exam 2", null, "date", false]);
      expect(flat(m.day?.quote ?? ""), line).toContain(flat(line.split(": ").pop()!.replace(/^Exam 2 \(|\)$/g, "")));
    }
  });
});

// ---------- point 2 ----------
type Page = { title: string; text: string; path?: string; of?: string[]; unreadable?: boolean };
const index = (files: Page[]): ClassIndex => ({
  v: 1,
  classId: "c1",
  at: NOW,
  more: 0,
  files: files.map((f, n) => {
    const key = `/content/${n}.html`;
    return { key, title: f.title, path: f.path ?? "Content", url: key, stamp: "s", at: NOW, status: f.unreadable ? "unreadable" : "ok", why: "", pieces: f.unreadable ? [] : cutPieces(key, { kind: "text", text: f.text }), units: [], source: "d2l" } as FileEntry;
  }),
});
const [CI, HT, LR] = ["Confidence intervals", "Hypothesis testing", "Linear regression"];
const STATS = "Exam 2 covers confidence intervals, hypothesis testing, and linear regression.";
const WEEK = "This week we work on linear regression. The linear regression homework is due Friday at 11:59 PM. Take the linear regression quiz by Sunday. Post one question about linear regression on the discussion board.";
/** Ordinary D2L pages. `of`: the topics it really explains or is named after (none: it only talks about them). */
const PAGES: Page[] = [
  ...["Week 12", "Module 12 Introduction", "To Do This Week", "Week 12 Checklist", "Getting Started", "Announcements", "Week 12 Overview", "Homework 9", "Discussion 6", "Quiz 9 Instructions", "Start Here"].map((title) => ({ title, path: "Week 12", text: WEEK })),
  { title: "Week 12", text: "Welcome to Week 12! This week's topic is linear regression. Read Chapter 12 and watch the two lecture videos on linear regression. Homework 9 is due Friday." },
  { title: "Module 12", text: "Linear Regression\nTo do:\n1. Read Chapter 12\n2. Watch the lecture\n3. Complete the linear regression homework in MyLab by Friday" },
  { title: "Week 11 Recap", text: "Great work on hypothesis testing. Many of you asked about hypothesis testing with two samples, so I posted an extra video. Scores on the quiz were high." },
  { title: "Lecture Videos", text: "Video 1: Confidence intervals for a mean (12 min). Video 2: Confidence intervals for a proportion (9 min). Video 3: Hypothesis testing intro (15 min)." },
  { title: "Tutoring Center Hours", text: "Tutors can help with hypothesis testing and linear regression. Hypothesis testing help is on Mondays. Linear regression help is on Wednesdays." },
  { title: "Exam 2 Information", path: "Exams", text: "Exam 2 is on March 3. Confidence intervals are worth 30 points. Hypothesis testing is worth 40 points. Linear regression is worth 30 points. Bring a calculator." },
  { title: "Group Project", text: "Your group will collect data and fit a linear regression. Report the linear regression equation and r squared. Use linear regression only where the scatterplot is roughly linear." },
  { title: "Lecture 14 transcript", text: "so today um we are going to talk about confidence intervals and a confidence interval is basically a range right so when we build confidence intervals we take the sample mean and we add and subtract a margin of error" },
  { title: "Supplemental Instruction", text: "SI sessions review confidence intervals. Linear regression is the focus of the Thursday session. Hypothesis testing is next week." },
  { title: "Module 9 Checklist", text: "Confidence intervals: read chapter 8.\nHypothesis testing: submit the worksheet.\nLinear regression: watch the video." },
  { title: "Midweek Recap", text: "Hypothesis testing is hard for many people. Linear regression is where we go next. Confidence intervals are behind us." },
  { title: "Textbook Contents", text: "Chapter 8 Confidence Intervals page 301. Chapter 9 Hypothesis Testing page 355. Chapter 12 Linear Regression page 480." },
  { title: "Glossary", text: "Confidence interval: a range of values that likely holds the parameter.\nHypothesis testing: a way to weigh evidence against a null.\nLinear regression: fitting a line to data.", of: [CI, HT, LR] },
  { title: "Lecture 20", text: "ANOVA compares many means. It is like linear regression with dummy variables. We covered linear regression in chapter 12." },
  // real slides and notes
  { title: "Lecture 14", text: "A confidence interval is a range of plausible values for the parameter. Wider intervals mean less precision.", of: [CI] },
  { title: "Lecture 15", text: "Hypothesis testing is a procedure for weighing evidence against a null hypothesis. We then compute a p-value.", of: [HT] },
  { title: "Class notes Tuesday", text: "Linear regression\nWe fit a straight line through the cloud of points. The slope tells how much y moves when x moves by one.", of: [LR] },
  { title: "Notes 7", text: "The confidence interval refers to the estimate plus or minus a margin of error.", of: [CI] },
  { title: "Slides 9", text: "Hypothesis testing uses a null and an alternative to make a decision from sample data.", of: [HT] },
  { title: "Linear Regression Slides", path: "Slides", text: "Least squares. Residual plots.", of: [LR] },
  { title: "Reading", path: "Confidence Intervals", text: "Margin of error and sample size.", of: [CI] },
];

describe("2: material is a name or a definition, never a mention", () => {
  const make = (files: Page[]) => examMap(input({ calendar: cal, syllabus: STATS, index: index(files) }));
  it("at least 30 ordinary pages, and none of them is wrongly called material", () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(30);
    const wrong: string[] = [];
    for (const p of PAGES)
      for (const t of make([p]).topics) if (t.files.length && !p.of?.includes(t.name)) wrong.push(`${p.title} [${p.text.slice(0, 40)}]: ${t.name}`);
    expect(wrong).toEqual([]);
  });
  it("real slides and notes are material", () => {
    const missed = PAGES.flatMap((p) => (p.of ?? []).filter((n) => !make([p]).topics.find((t) => t.name === n)!.files.length).map((n) => `${p.title}: ${n}`));
    expect(missed).toEqual([]);
  });
  it("a page that only names it is shown as mentioned, is not counted, and the topic stays not found", () => {
    const m = make([PAGES[0]]);
    const lr = m.topics.find((t) => t.name === LR)!;
    expect([lr.covered, lr.files, lr.mentioned!.map((f) => f.title)]).toEqual([false, [], ["Week 12"]]);
    expect(mentionedLine(lr)).toBe("Mentioned in: Week 12");
    expect(mapLine(m)).toBe("0 of 3 topics have material.");
    expect(m.topics.filter((t) => t.name !== LR).map((t) => t.mentioned ?? [])).toEqual([[], []]);
  });
  it("each way of defining counts, also after 'the'", () => {
    const tail = "a way of fitting one line through data";
    for (const s of [`Linear regression is ${tail}.`, `Linear regression means ${tail}.`, `Linear regression: ${tail}.`, `Linear regression = ${tail}.`, `Linear regression refers to ${tail}.`, `Linear regression uses ${tail}.`, `Linear regression measures how one thing moves with another.`, `Linear regression gives ${tail}.`, `The linear regression is ${tail}.`])
      expect(make([{ title: "Page", text: s }]).topics.find((t) => t.name === LR)!.files.length, s).toBe(1);
  });
  it("a sentence about course work defines nothing", () => {
    for (const w of ["due", "homework", "quiz", "assignment", "submit", "post", "watch", "read chapter", "office hours", "this week", "reminder", "not allowed", "bring"]) {
      const s = `Linear regression is a ${w} matter for every student here.`;
      expect(make([{ title: "Page", text: s }]).topics.find((t) => t.name === LR)!.files, s).toEqual([]);
    }
  });
});

describe("3: a new line about the exam after a yes or typed topics", () => {
  fresh();
  const NEW = "Exam 2 may also include petty cash.";
  const asked = (m: ExamMap) => m.news.filter((n) => n.startsWith('New in your announcements: "') && n.endsWith('" Still right?'));
  it("is said, and the yes is asked again", async () => {
    await refresh();
    await say({ ok: true });
    announce(NEW);
    const m = await refresh();
    expect(m.confirmed).toBe(false);
    expect(asked(m)).toHaveLength(1);
    expect(asked(m)[0]).toContain("petty cash");
    const again = await say({ ok: true });
    if (again.topics.length) expect([again.confirmed, asked(again)]).toEqual([true, []]);
    expect((await refresh()).news.join(" ")).not.toMatch(/undefined|null/);
  });
  it("typed topics stay in the box as the student's own, and he asks still right", async () => {
    await refresh();
    await say({ covers: "torts, contracts" });
    announce(NEW);
    const m = await refresh();
    expect([names(m), m.topics.map((t) => t.said.from), m.confirmed]).toEqual([["Torts", "Contracts"], ["student", "student"], false]);
    expect(asked(m)).toHaveLength(1);
    const again = await say({ ok: true });
    expect([names(again), again.confirmed, asked(again)]).toEqual([["Torts", "Contracts"], true, []]);
    expect((await refresh()).confirmed).toBe(true);
  });
  it("a line that was there when the student typed is not new", async () => {
    announce(NEW);
    await refresh();
    await say({ covers: "torts, contracts" });
    const m = await refresh();
    expect([m.confirmed, asked(m)]).toEqual([true, []]);
  });
  it("an announcement that says the same, or nothing about the exam, changes nothing", async () => {
    await refresh();
    await say({ ok: true });
    announce("Office hours move to Friday.", "Office hours");
    announce(TOPICS, "Reminder");
    const m = await refresh();
    expect([m.confirmed, asked(m)]).toEqual([true, []]);
  });
});

describe("4: 'It covers' and the sentence after", () => {
  const read = (syllabus: string) => examMap(input({ calendar: cal, syllabus }));
  it("right after the sentence about the exam it belongs to it, and the quote shows both", () => {
    const m = read("Exam 2 is on October 22. It covers Chapters 5 to 7.");
    expect(m.exam!.units).toEqual([5, 6, 7]);
    expect(m.source!.quote).toContain("Exam 2 is on October 22");
    expect(m.source!.quote).toContain("It covers");
  });
  it("another subject between, or a later word about the same exam: he asks", () => {
    for (const s of [
      "Exam 2 is on October 22. The term paper is a different matter. It covers Chapters 1 to 10.",
      "Exam 2 is on October 22. The final project is due December 1. It covers Chapters 1 to 10.",
      "Exam 2 covers Chapters 5 to 7. Exam 2 also includes Chapter 8.",
      "Exam 2 covers Chapters 5 to 7. Exam 2 may include Chapter 8.",
      "Exam 2 is on October 22. It covers Chapters 5 to 7. Exam 2 has been postponed.",
      "Exam 2 covers Chapters 5 to 7. Chapter 7 of Exam 2 has moved to Exam 3.",
      "Exam 2 covers Chapters 5 to 7. For Exam 2 study Chapters 5 to 8.",
      "Exam 2 is on October 22. It covers Chapters 5 to 7. It may include Chapter 8.",
    ]) {
      const m = read(s);
      expect([m.exam!.units, names(m), m.confirmed], s).toEqual([[], [], false]);
    }
  });
});

describe("5: slash days, in the map and the study guide", () => {
  const LINES: [string, string][] = [
    ["Exam 2 10/22 Chapters 5-8", "2026-10-22"],
    ["Midterm exam 10/20 (25%)", "2026-10-20"],
    ["Final Exam 12/10 8-10:30am", "2026-12-10"],
    ["Exam 2\t10/22", "2026-10-22"],
    ["Exam 2 10/22 Room 204", "2026-10-22"],
    ["Exam 2 10/22 @ 9:30", "2026-10-22"],
    ["Exam 2 10/22 9:30am", "2026-10-22"],
    ["Exam 2 10/22 25%", "2026-10-22"],
  ];
  const ymd = (t: number | string | null | undefined) => (t == null ? null : new Date(t).toLocaleDateString("en-CA"));
  it("dateIn", () => {
    for (const [line, want] of LINES) expect(ymd(dateIn(line, NOW)), line).toBe(want);
    for (const line of ["Exam 2 is 1/2 of your grade", "Exam 2 3/4 multiple choice", "Exam 2 1/2 credit", "Exam 2: 1/4 of the course grade"]) expect(dateIn(line, NOW), line).toBeNull();
  });
  it("the study guide's finder", () => {
    for (const [line, want] of LINES) {
      const got = findNextExam({ calendar: [], quizzes: [], announcements: [], syllabus: line, now: NOW });
      expect(ymd(got?.date), line).toBe(want);
    }
  });
});

describe("6: a number with its own unit is no chapter", () => {
  it("points, problems and pages", () => {
    expect(coverage("Chapters 5, 6, and 20 points")!.units).toEqual([5, 6]);
    expect(coverage("Chapters 1-3, 12 problems")!.units).toEqual([1, 2, 3]);
    expect(coverage("Chapters 4, 5 and 10 pages")!.units).toEqual([4, 5]);
    expect(coverage("Chapter 7, 20 points")!.units).toEqual([7]);
    expect(coverage("Chapters 5, 6, and 7")!.units).toEqual([5, 6, 7]);
  });
});

describe("7: a stored yes belongs to its line", () => {
  fresh();
  it("the line is gone: the yes goes, and does not come back with it", async () => {
    await refresh();
    await say({ ok: true });
    const m = await rewrite("Exam 2 will cover inventory cost flow and merchandising operations.");
    expect(m.confirmed).toBe(false);
    expect((await rewrite(TOPICS)).confirmed).toBe(false);
  });
  it("a yes with no line and no kept map confirms nothing", async () => {
    await refresh();
    await say({ ok: true });
    const folder = path.join(h.dir, "exam-map");
    const file = path.join(folder, fs.readdirSync(folder)[0]);
    const k = JSON.parse(fs.readFileSync(file, "utf8"));
    delete k.said.since;
    fs.writeFileSync(file, JSON.stringify({ ...k, map: null }));
    const m = await refresh();
    expect([names(m).length, m.confirmed]).toEqual([2, false]);
  });
});
