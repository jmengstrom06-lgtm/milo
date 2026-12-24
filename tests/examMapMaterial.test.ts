// "Material, final rule" (S3.md): a file is material only by NAME (its title, folder or unit, and the title is not course
// work or a list) or because THE STUDENT chose it (his own file that names the topic, or "Use it", kept as `uses`).
// Everything else that names the topic is "Mentioned in". And the day and speed points of the same section.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { examMap, mapLine, type ExamMap, type MapInput } from "../src/main/examMap";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { topicKey } from "../src/main/topicKey";

const h = vi.hoisted(() => ({
  dir: "",
  handlers: new Map<string, (...a: any[]) => any>(),
  graded: [] as string[],
  files: [] as { url: string; title: string; path: string; text: string }[],
}));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => {
  const EXAMS = ["Exam 1", "Exam 2", "Exam 3"];
  const answer = (url: string) => {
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
      const text = url === SYL ? "Exam 2 covers working memory, brand equity.\nExam 3 covers working memory, pricing." : h.files.find((f) => f.url === url)?.text;
      return text === undefined ? null : Buffer.from(text).toString("base64");
    },
    calendarDue: async () => [["Exam 2", "2027-03-03T15:30:00.000Z"], ["Exam 3", "2027-04-07T15:30:00.000Z"]].map(([title, end]) => ({ title, courseId: 1111, course: "", end, kind: "exam" })),
    d2lGet: async (_p: string, url: string) => answer(url),
    d2lOptional: async (_p: string, url: string) => answer(url),
    d2lStatus: async (_p: string, url: string) => answer(url),
    myUserId: async () => 1,
    myUserIdQuiet: async () => 1,
    assignmentsFor: async () => [],
  };
});

const at = (mo: number, day: number, hh = 12) => new Date(mo >= 8 ? 2026 : 2027, mo - 1, day, hh).getTime();
const NOW = at(10, 5);
const input = (o: Partial<MapInput> = {}): MapInput => ({ classId: "c1", now: NOW, index: null, filesOn: true, calendar: [{ title: "Exam 2", end: new Date(at(10, 22, 9)).toISOString(), kind: "exam" }], quizzes: [], announcements: [], syllabus: "", graded: ["Exam 1"], said: {}, prev: null, ...o });

type Page = [title: string, path: string, text: string, source?: FileEntry["source"]];
const index = (pages: Page[]): ClassIndex => ({
  v: 1,
  classId: "c1",
  at: NOW,
  more: 0,
  files: pages.map(([title, p, text, source], n) => {
    const key = `/content/${n}.html`;
    return { key, title, path: p, url: key, stamp: "s", at: NOW, status: "ok", why: "", pieces: cutPieces(key, { kind: "text", text }), units: [], source: source ?? "d2l" } as FileEntry;
  }),
});
const map = (syllabus: string, pages: Page[], said: MapInput["said"] = {}) => examMap(input({ syllabus, index: index(pages), said }));
/** Every file called material, as "topic: title". */
const material = (m: ExamMap) => m.topics.flatMap((t) => t.files.map((f) => `${t.name}: ${f.title}`)).sort();

// ---------- the reviewer's pages ----------
const chem = "Week 4  Chapter 4: Chemical reactions\nWeek 5  Chapter 5: Gases\nWeek 6  Chapter 6: Thermochemistry\nWeek 7  Exam 2 (Chapters 4-6)";
const p = (path: string, pairs: [string, string][]): Page[] => pairs.map(([title, text]) => [title, path, text]);
/** [syllabus, pages, the only files a name makes material] */
const SETS: Record<string, [string, Page[], string[]]> = {
  micro: ["Exam 2 covers price elasticity, consumer surplus, price ceilings, and externalities.", [
    ...p("Module 6", [["Week 6 Overview", "This week we look at price elasticity. Read Chapter 5 before Tuesday. The homework on price elasticity is due Friday."]]),
    ...p("Assignments", [["Homework 5", "Question 3 asks you to compute price elasticity. Question 6 is about consumer surplus."]]),
    ...p("Exams", [["Exam 2 Study Guide", "Exam 2 covers price elasticity, consumer surplus, price ceilings, and externalities."]]),
    ...p("Project", [["Group Project Guidelines", "Each group picks a market and describes an externality in it. Externalities are everywhere."]]),
    ...p("Slides", [
      ["Lecture 9", "Price Elasticity\nPrice elasticity measures how much quantity demanded responds to a change in price."],
      ["Lecture 10", "Consumer surplus is the difference between willingness to pay and the price paid."],
      ["Lecture 11 notes", "Price ceilings\nA price ceiling is a legal maximum price. When it is set below equilibrium it creates a shortage."],
      ["Lecture 12", "Externalities\nAn externality is a cost or benefit that falls on someone outside the trade."],
    ]),
  ], []],
  anatomy: ["Exam 2 topics: the skeletal system; muscle contraction; the nervous system; action potentials", [
    ...p("Labs", [["Lab 5 Handout", "Identify the bones of the skeletal system on the model."]]),
    ...p("Module 5", [["Class Agenda Week 7", "Monday: action potentials. Friday: review of muscle contraction and action potentials."]]),
    ...p("Slides", [
      ["Ch 7 The Skeletal System", "Functions: support, protection, movement. 206 bones in the adult."],
      ["Ch 9 slides", "Muscle contraction uses the sliding filament mechanism."],
      ["Neuro notes part 1", "The nervous system is divided into the central and peripheral parts."],
      ["Neuro notes part 2", "Action potentials\nAn action potential is a brief reversal of membrane voltage."],
    ]),
  ], ["Skeletal system: Ch 7 The Skeletal System"]],
  history: ["Exam 2 will cover Reconstruction, the Gilded Age, and the Progressive Era.", [
    ...p("Start Here", [["Reading List", "Week 6: Foner on Reconstruction. Week 7: Twain, The Gilded Age."], ["Midterm Feedback", "Many of you mixed up the Gilded Age and the Progressive Era."]]),
    ...p("Papers", [["Paper 2 Prompt", "Argue whether Reconstruction was a failure."]]),
    ...p("Lectures", [
      ["Lecture 11 Reconstruction", "Lincoln's ten percent plan. The Freedmen's Bureau."],
      ["Lecture 13", "The Gilded Age\nThe Gilded Age was a period of fast industrial growth."],
      ["Lecture 15", "The Progressive Era was a time of reform from the 1890s to the 1920s."],
    ]),
  ], ["Reconstruction: Lecture 11 Reconstruction"]],
  statistics: ["Exam 2 covers sampling distributions, confidence intervals, and hypothesis testing.", [
    ...p("Labs", [["R Lab 4", "Compute a 95 percent confidence interval for the mean."]]),
    ...p("Exams", [["Formula Sheet", "Confidence intervals: xbar, t, s. Hypothesis testing: t. Sampling distributions: SE."], ["TA Review Session Notes", "Bring questions on hypothesis testing next time."]]),
    ...p("Slides", [["Lecture 14 slides", "Sampling distributions\nA sampling distribution is the distribution of a statistic over many samples."], ["Lecture 16 slides", "Confidence intervals give a range of plausible values."]]),
    ...p("Practice", [["Hypothesis Testing Practice", "1. A sample of 25 has mean 52. Test whether the mean is 50."]]),
  ], ["Hypothesis testing: Hypothesis Testing Practice"]],
  psychology: ["Exam 2 covers classical conditioning, operant conditioning, working memory, and attachment theory.", [
    ...p("Module 5", [["Module 5 Introduction", "Classical conditioning is one of my favorite things to teach."], ["Video Links", "Pavlov's dogs (4 min). Baddeley on working memory (12 min)."]]),
    ...p("Resources", [["Study Skills Tips", "Working memory is limited, so do not cram."]]),
    ...p("Slides", [
      ["Chapter 6 Learning", "Classical Conditioning\nPavlov and his dogs.\nOperant Conditioning\nSkinner and reinforcement."],
      ["Memory lecture", "Working Memory\nBaddeley and Hitch model. Central executive. Phonological loop."],
      ["Development lecture 2", "Attachment theory\nBowlby argued that infants are born ready to bond with a caregiver."],
    ]),
  ], []],
  marketing: ["Exam 2 covers market segmentation, brand equity, pricing strategy, and distribution channels.", [
    ...p("Simulation", [["Simulation Guide", "In round 3 you set a pricing strategy for each region."]]),
    ...p("Quizzes", [["Quiz 3 Review", "Know: market segmentation bases, brand equity pyramid, pricing strategy types."]]),
    ...p("Slides", [["Week 9 Slides", "Brand equity\nBrand equity is the added value a brand name gives a product."], ["Week 10 Slides", "Pricing Strategy\nCost-based: add a markup to cost."], ["Week 11 Slides", "Distribution channels are the paths a product takes."]]),
  ], []],
  computing: ["Exam 2 topics: recursion, linked lists, binary trees, and hash tables.", [
    ...p("Labs", [["Lab 6", "Implement a singly linked list. Linked lists are due Friday."]]),
    ...p("Projects", [["Project 3", "Hash tables are required. Binary trees are an acceptable alternative."]]),
    ...p("Lectures", [["Lecture 12", "Recursion\nA recursive function calls itself on a smaller input."], ["Lecture 14", "A linked list is a chain of nodes."], ["Lecture 18", "Hash tables store key-value pairs in an array of buckets."]]),
  ], []],
};
const CHEM: Page[] = [
  ...p("Labs", [["Lab 4 Prelab", "Gases are collected over water in this lab."]]),
  ...p("Start Here", [["ALEKS Schedule", "Objective 5 (Gases) closes Oct 12."]]),
  ...p("Recitation", [["Recitation Worksheet 6", "Thermochemistry: compute q for 50 g of water."]]),
  ...p("Exams", [["Exam 2 Seating Chart", "Sections 001-004 sit in SID 2.302. Chapters 4-6."]]),
  ...p("Lecture Slides", [["Chapter 5 Slides", "Pressure. Boyle's law."], ["Chapter 6 Slides", "Enthalpy. Calorimetry."], ["Ch 4 Lecture Notes", "Precipitation, acid-base and redox."], ["Chapter 7 Slides", "Thermochemistry gave us energy. Gases emit line spectra."]]),
  ...p("Homework", [["Chapter 5 Homework Problems", "5.12, 5.18, 5.33. Due Oct 9."]]),
  ...p("Quizzes", [["Chapter 6 Reading Quiz", "10 questions, 15 minutes."]]),
];
SETS.chemistry = [chem, CHEM, ["Chemical reactions: Ch 4 Lecture Notes", "Gases: Chapter 5 Slides", "Thermochemistry: Chapter 6 Slides"]];

describe("the reviewer's pages: material only by name", () => {
  for (const [name, [syllabus, pages, byName]] of Object.entries(SETS))
    it(name, () => expect(material(map(syllabus, pages))).toEqual([...byName].sort()));
  it("chapters with no names: the chapter's own files, never its homework or quiz", () => {
    expect(map("Exam 2 covers Chapters 4-6.", CHEM).topics.flatMap((t) => t.files.map((f) => f.title)).sort()).toEqual(["Ch 4 Lecture Notes", "Chapter 5 Slides", "Chapter 6 Slides"]);
  });
  it("course talk and real explanations alike: a page is never material for what it says", () => {
    const sentences = [
      "Working memory is one of my favorite things to teach.",
      "Working memory is limited, so do not cram.",
      "Working memory is fair game.",
      "Working memory is the topic of your second lab report.",
      "Working memory = Chapter 7 in the 9th edition.",
      "Working memory is the system that holds and works on information for a few seconds.",
      "Working memory holds about four chunks.",
      "Working memory refers to the temporary storage and manipulation of information.",
      "Working Memory\n• Central executive\n• Phonological loop\n• Visuospatial sketchpad",
      "Working memory. The system for holding information briefly while working on it.",
    ];
    for (const s of sentences) {
      const t = map("Exam 2 covers working memory.", [["Lecture 14", "Module 5", s]]).topics[0];
      expect([t.files, t.covered, t.mentioned!.map((f) => f.title)], s).toEqual([[], false, ["Lecture 14"]]);
    }
  });
});

// ---------- 20 more: course work and lists, whatever their name says ----------
describe("a course work or list title is never material", () => {
  const TITLES = ["Elasticity Quiz", "Elasticity Quizzes", "Elasticity Homework", "Elasticity HW", "Elasticity Assignment 2", "Elasticity Problem Set", "Elasticity Worksheet", "Elasticity Lab", "Elasticity Prelab", "Elasticity Recitation", "Elasticity Discussion", "Elasticity Project", "Elasticity Guidelines", "Elasticity Rubric", "Elasticity Checklist", "Elasticity Reflection", "Elasticity Tips", "Elasticity To Do", "Elasticity Reminders", "Elasticity Schedule", "Elasticity Calendar", "Elasticity Outline", "Elasticity Overview", "Elasticity Objectives"];
  const text = "Elasticity is the percent change in quantity over the percent change in price.";
  it(`${TITLES.length} of them, by title, also in a folder named after the topic`, () => {
    for (const title of TITLES)
      for (const folder of ["Content", "Elasticity"]) expect(material(map("Exam 2 covers elasticity.", [[title, folder, text]])), `${folder} / ${title}`).toEqual([]);
  });
  it("a name is the title or the folder", () => {
    expect(material(map("Exam 2 covers elasticity.", [["Elasticity Slides", "Content", "x y z"], ["Lecture 5", "Elasticity", "Demand curves."]]))).toEqual(["Elasticity: Elasticity Slides", "Elasticity: Lecture 5"]);
  });
  it("the student's own file that names the topic counts; one that does not is nothing", () => {
    expect(material(map("Exam 2 covers elasticity.", [["wk6 scribbles", "", "elasticity = how touchy buyers are", "mine"], ["groceries", "", "eggs and milk", "mine"]]))).toEqual(["Elasticity: wk6 scribbles"]);
  });
});

describe("Mentioned in", () => {
  const n = (k: number) => Array.from({ length: k }, (_, i) => `We come to elasticity again, point ${i}.`).join(" ");
  const named = (pages: Page[]) => map("Exam 2 covers elasticity.", pages).topics[0].mentioned!.map((f) => f.title);
  it("at most 3, the one that names it most often first, course work last", () => {
    expect(named([["Alpha", "C", n(1)], ["Beta", "C", n(5)], ["Gamma", "C", n(3)], ["Delta", "C", n(2)], ["Elasticity Quiz", "C", n(5)]])).toEqual(["Beta", "Gamma", "Delta"]);
  });
  it("course work is still listed when there is room", () => {
    expect(named([["Elasticity Quiz", "C", n(5)], ["Alpha", "C", n(1)]])).toEqual(["Alpha", "Elasticity Quiz"]);
  });
  it("is not counted", () => {
    expect(mapLine(map("Exam 2 covers elasticity.", [["Alpha", "C", n(4)]]))).toBe("0 of 1 topic has material.");
  });
});

describe("uses: the file the student chose (pure)", () => {
  const SYL = "Exam 2 covers elasticity, taxes.";
  const pages: Page[] = [["Week 6", "C", "Elasticity and taxes."], ["Week 7", "C", "More on elasticity."]];
  const key = index(pages).files[0].key;
  it("counts for that topic only, and leaves Mentioned in", () => {
    const m = map(SYL, pages, { uses: { [topicKey("Elasticity")]: [key] } });
    expect(material(m)).toEqual(["Elasticity: Week 6"]);
    expect([m.topics[0].covered, m.topics[0].files[0].pieces.length > 0, mapLine(m)]).toEqual([true, true, "1 of 2 topics have material."]);
    expect((m.topics[0].mentioned ?? []).map((f) => f.title)).not.toContain("Week 6");
    expect(m.topics[1].mentioned!.map((f) => f.title)).toEqual(["Week 6"]);
  });
  it("a course work file he picks counts too", () => {
    const quiz: Page[] = [["Elasticity Quiz", "C", "elasticity"]];
    expect(material(map(SYL, quiz, { uses: { [topicKey("Elasticity")]: [index(quiz).files[0].key] } }))).toEqual(["Elasticity: Elasticity Quiz"]);
  });
  it("a file that is not there, or a topic that is not there, is nothing", () => {
    expect(material(map(SYL, pages, { uses: { [topicKey("Elasticity")]: ["/content/gone.pdf"], nothing: [key], constructor: [key] } }))).toEqual([]);
  });
});

// ---------- uses, kept ----------
const PORTAL = "https://school.example.invalid/d2l/home";
const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
const ZEBRA = "/content/enforced/1111/Zebra_Week.txt";
const OKAPI = "/content/enforced/1111/Okapi_Week.txt";
let clock = 0;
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
const reply = () => call("kit:study-map", K.id);
const say = async (what: object): Promise<ExamMap> => {
  const r = await call("kit:study-map-say", K.id, what);
  expect(r.ok, JSON.stringify(what).slice(0, 100)).toBe(true);
  return r.map;
};
const disk = () => fs.readdirSync(path.join(h.dir, "exam-map")).map((f) => fs.readFileSync(path.join(h.dir, "exam-map", f), "utf8")).join("\n");

describe("uses: kept with the student's words", () => {
  const WM = topicKey("Working memory");
  const BE = topicKey("Brand equity");
  const titles = (m: ExamMap, name = "Working memory") => m.topics.find((t) => t.name === name)!.files.map((f) => f.title);
  beforeEach(async () => {
    clock = Date.parse("2027-02-22T18:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-uses-"));
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
    h.graded = ["Exam 1"];
    h.files = [
      { url: ZEBRA, title: "Zebra Week", path: "Unit", text: "Working memory and brand equity." },
      { url: OKAPI, title: "Okapi Week", path: "Unit", text: "Working memory again." },
    ];
    await start();
  });
  afterEach(() => vi.useRealTimers());
  const keyOf = async (title: string) => (await refresh()).topics[0].mentioned!.find((f) => f.title === title)!.key;

  it("one tap counts at once, and survives a refresh and a restart", async () => {
    const zebra = await keyOf("Zebra Week");
    const m = await say({ uses: { [WM]: [zebra] } });
    expect([titles(m), m.topics[0].covered]).toEqual([["Zebra Week"], true]);
    expect((await reply()).line).toBe("1 of 2 topics have material.");
    await start();
    expect(titles(await refresh())).toEqual(["Zebra Week"]);
  });
  it("one topic at a time; [x] takes it off again", async () => {
    const zebra = await keyOf("Zebra Week");
    await say({ uses: { [WM]: [zebra] } });
    const both = await say({ uses: { [BE]: [zebra] } });
    expect([titles(both), titles(both, "Brand equity")]).toEqual([["Zebra Week"], ["Zebra Week"]]);
    const off = await say({ uses: { [WM]: [] } });
    expect([titles(off), titles(off, "Brand equity"), off.topics[0].mentioned!.map((f) => f.title).sort()]).toEqual([[], ["Zebra Week"], ["Okapi Week", "Zebra Week"]]);
    expect(titles(await refresh())).toEqual([]);
  });
  it("ends with the exam", async () => {
    const zebra = await keyOf("Zebra Week");
    await say({ uses: { [WM]: [zebra] } });
    h.graded = ["Exam 1", "Exam 2"];
    const m = await refresh();
    expect([m.exam!.name, titles(m)]).toEqual(["Exam 3", []]);
  });
  it("a file gone from D2L is no longer material", async () => {
    const zebra = await keyOf("Zebra Week");
    await say({ uses: { [WM]: [zebra] } });
    h.files = h.files.filter((f) => f.url !== ZEBRA);
    const m = await refresh();
    expect([titles(m), m.topics[0].covered]).toEqual([[], false]);
  });
  it("files off: none shown, and no file's name stays on disk", async () => {
    const zebra = await keyOf("Zebra Week");
    await say({ uses: { [WM]: [zebra] } });
    await call("kit:study-files-set", K.id, false);
    const m: ExamMap = (await reply()).map;
    expect([titles(m), m.topics[0].mentioned ?? []]).toEqual([[], []]);
    expect(disk()).not.toMatch(/zebra/i);
    expect(titles(await say({ uses: { [WM]: [zebra] } }))).toEqual([]);
  });
  it("junk is refused and changes nothing", async () => {
    const zebra = await keyOf("Zebra Week");
    await say({ uses: { [WM]: [zebra] } });
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`t${i}`, [zebra]]));
    for (const uses of ["x", 5, null, [], [zebra], { [WM]: zebra }, { [WM]: [1] }, { [WM]: [""] }, { [WM]: [null] }, { [WM]: Array(21).fill(zebra) }, { [WM]: ["a".repeat(2001)] }, { ["k".repeat(301)]: [zebra] }, many])
      expect((await call("kit:study-map-say", K.id, { uses })).ok, JSON.stringify(uses).slice(0, 60)).toBe(false);
    expect(titles((await reply()).map)).toEqual(["Zebra Week"]);
  });
  it("junk on disk is dropped, never a throw", async () => {
    await refresh();
    const file = path.join(h.dir, "exam-map", "acct1.json");
    const good = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const uses of ["x", 5, [], { [WM]: "y" }, { [WM]: [null] }]) {
      fs.writeFileSync(file, JSON.stringify({ ...good, said: { uses } }));
      expect(titles(await say({ skip: [] })), JSON.stringify(uses)).toEqual([]);
    }
  });
});

// ---------- the day ----------
describe("more ways of saying two days: never one day", () => {
  it("asks", () => {
    for (const s of ["from Monday Oct 19 until Friday Oct 23", "10/20, 10/22", "Oct 22 (or Oct 27 if it snows)", "Oct 22, possibly Oct 27", "Oct 22 / Oct 27", "Oct 22 in class OR online Oct 23-25", "~~Oct 22~~ Oct 27"]) {
      const m = examMap(input({ calendar: [], syllabus: `Exam 2: ${s}\nExam 2 covers elasticity, taxes.` }));
      expect([m.exam?.name, m.exam?.date, m.ask, m.dayOk], s).toEqual(["Exam 2", null, "date", false]);
    }
  });
  it("an announcement about two things asks what is on it", () => {
    const m = examMap(input({ announcements: [{ title: "This week", text: "Homework 6 is due Wednesday. It covers Chapters 7-8. Exam 2 is Thursday." }] }));
    expect([m.exam!.units, m.topics, m.ask]).toEqual([[], [], "chapters"]);
  });
});

// ---------- speed ----------
describe("time is bounded", () => {
  const best = (run: () => unknown) => {
    let b = Infinity;
    for (let k = 0; k < 3 && b >= 400; k++) {
      const t = performance.now();
      run();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  it("one announcement is read at most 20,000 characters", () => {
    const filler = "The library is open late this week. ";
    const late = { title: "Exam 2", text: `${filler.repeat(800)}Exam 2 covers Chapters 5-7.` };
    expect(examMap(input({ announcements: [late] })).exam!.units).toEqual([]);
    expect(examMap(input({ announcements: [{ title: "Exam 2", text: "Exam 2 covers Chapters 5-7." }] })).exam!.units).toEqual([5, 6, 7]);
    const huge = input({ announcements: [{ title: "Exam 2", text: "Exam 2 covers, and 1, 2, 3 ".repeat(200000) }] });
    expect(best(() => examMap(huge))).toBeLessThan(400);
  }, 60000);
  it("7 MB of files that name every topic on every line: under 400 ms", () => {
    const line = "working memory and brand equity, memory and equity, working brand. ".repeat(12);
    const ix = index(Array.from({ length: 150 }, (_, i): Page => [`Deck ${i}`, "C", `${line}\n\n`.repeat(60)]));
    expect(ix.files.reduce((a, f) => a + f.pieces.reduce((b, q) => b + q.text.length, 0), 0)).toBeGreaterThan(6.5e6);
    const i = input({ syllabus: "Exam 2 covers working memory, brand equity.", index: ix });
    expect(best(() => examMap(i))).toBeLessThan(400);
  }, 120000);
});
