// The Exam Map (spec S3), pure: which exam is next, what it is worth, what is on it (only words that stand in a
// source), which files hold each topic, and what is new since last time. Every date is made on this computer's clock.
import { describe, expect, it } from "vitest";
import { isExam } from "../src/main/classGuide";
import { examMap, examWeight, mapLine, splitTopics, type ExamMap, type MapInput } from "../src/main/examMap";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { dayOf, invented } from "./fixtures/grounded";
import { SYLLABI, type Syllabus } from "./fixtures/syllabi";

const at = (mo: number, day: number, h = 12, min = 0) => new Date(2027, mo - 1, day, h, min).getTime();
const iso = (mo: number, day: number, h = 12, min = 0) => new Date(at(mo, day, h, min)).toISOString();
const NOW = at(2, 22); // a Monday
const DAY = 86400e3;

const input = (o: Partial<MapInput> = {}): MapInput => ({ classId: "c1", now: NOW, index: null, filesOn: true, calendar: [], quizzes: [], announcements: [], syllabus: "", graded: [], said: {}, prev: null, ...o });
/** The map, checked for the hard bar: nothing in it that no source says. */
const make = (o: Partial<MapInput> = {}): ExamMap => {
  const i = input(o);
  const m = examMap(i);
  expect(invented(m, i)).toEqual([]);
  return m;
};
const names = (m: ExamMap) => m.topics.map((t) => t.name);
const topic = (m: ExamMap, name: string) => m.topics.find((t) => t.name === name)!;
const titles = (m: ExamMap, name: string) => topic(m, name).files.map((f) => f.title).sort();

type F = { title: string; text: string; path?: string; source?: "d2l" | "note" | "syllabus" | "mine"; units?: number[]; status?: "ok" | "unreadable" };
function entry(f: F): FileEntry {
  const source = f.source ?? "d2l";
  const key = source === "d2l" ? `/content/enforced/1/${f.title.replace(/\W+/g, "_").toLowerCase()}.txt` : source === "syllabus" ? "syllabus" : `${source}:${f.title}`;
  const bad = f.status === "unreadable";
  return { key, title: f.title, path: f.path ?? "Unit", url: source === "d2l" ? key : "", stamp: "s", at: NOW, status: f.status ?? "ok", why: bad ? "scanned" : "", pieces: bad ? [] : cutPieces(key, { kind: "text", text: f.text }), units: f.units ?? [], source: source as FileEntry["source"] };
}
const index = (...files: F[]): ClassIndex => ({ v: 1, classId: "c1", at: NOW, files: files.map(entry), more: 0 });

const cal = (title: string, mo: number, day: number, h = 9, min = 30, kind = "exam") => ({ title, end: iso(mo, day, h, min), kind });
const ACCT = [
  "Grading: Homework 15%, Quizzes 15%, Exam 1 20%, Exam 2 20%, Final Exam 30%.",
  "Exam 1 covers Chapters 1 to 4: the accounting equation, journal entries, adjusting entries, closing entries.",
  "Exam 2 covers Chapters 5 to 8: merchandising, inventory cost flow (FIFO, LIFO, weighted average), cash and bank reconciliations, receivables and the allowance method.",
  "The Final Exam is cumulative.",
].join("\n");
const ACCT2 = ["Merchandising", "Inventory cost flow", "Cash and bank reconciliations", "Receivables and the allowance method"];
const ACCT1 = ["Accounting equation", "Journal entries", "Adjusting entries", "Closing entries"];
const INSC = [
  "Grading: Excel Labs 25%, Database Labs 20%, Quizzes 15%, Midterm 20%, Final 20%.",
  "Midterm topics: Excel functions (SUMIFS, COUNTIF, IF, lookups), relational databases (keys, normalization, SQL SELECT with JOIN and GROUP BY), data representation (binary, hexadecimal), networks (bandwidth, IP addressing).",
  "Final topics: everything on the midterm plus systems development and the business case for IT (payback, NPV, ROI).",
].join("\n");
const acct = (o: Partial<MapInput> = {}) => make({ syllabus: ACCT, calendar: [cal("Exam 2", 3, 3)], ...o });

describe("splitTopics", () => {
  const n = (s: string) => splitTopics(s).map((t) => t.name);
  it("a ; outside brackets: split only on ;", () => {
    expect(n("segmentation, targeting, positioning; consumer behavior; break-even.")).toEqual(["Segmentation, targeting, positioning", "Consumer behavior", "Break-even"]);
  });
  it("else commas outside brackets; a leading and / & goes, an and inside stays; brackets are the detail; 'the' goes", () => {
    expect(splitTopics("the inventory cost flow (FIFO, LIFO, weighted average), cash and bank reconciliations, and receivables and the allowance method.")).toEqual([
      { name: "Inventory cost flow", detail: "FIFO, LIFO, weighted average" },
      { name: "Cash and bank reconciliations", detail: "" },
      { name: "Receivables and the allowance method", detail: "" },
    ]);
    expect(n("loops, arrays, & methods")).toEqual(["Loops", "Arrays", "Methods"]);
  });
  it("'a, b and c' with no comma before 'and' is three when every item is short and no other 'and' stands in the list", () => {
    expect(n("price, place and promotion")).toEqual(["Price", "Place", "Promotion"]);
    expect(n("memory, learning and language")).toEqual(["Memory", "Learning", "Language"]);
    expect(n("cash and bank reconciliations, receivables and the allowance method")).toEqual(["Cash and bank reconciliations", "Receivables and the allowance method"]);
  });
  it("a leading 'the' does not count toward the four words of a side", () => {
    expect(n("Systems development and the business case for IT")).toEqual(["Systems development", "Business case for IT"]);
  });
  it("else ' and ' only between two short sides", () => {
    expect(n("contracts and torts")).toEqual(["Contracts", "Torts"]);
    expect(n("the long history of central banking and its many critics today")).toEqual(["Long history of central banking and its many critics today"]);
    expect(n("cause and effect and proof")).toHaveLength(1);
  });
  it("the rest stays as written; too long or no letters is dropped; at most 24", () => {
    expect(n("SQL JOINs, mRNA")).toEqual(["SQL JOINs", "MRNA"]);
    expect(n(`ok topic, ${"x".repeat(81)}, 123, `)).toEqual(["Ok topic"]);
    expect(n(Array.from({ length: 30 }, (_, i) => `topic ${i + 1}`).join(", "))).toHaveLength(24);
    expect(n("")).toEqual([]);
  });
});

describe("examWeight: the percent next to the exam's own name", () => {
  it("the four ways it is written", () => {
    expect(examWeight("Exam 2 20%", "Exam 2")).toBe(20);
    expect(examWeight("Midterm 20%", "Midterm")).toBe(20);
    expect(examWeight("20% Midterm", "Midterm")).toBe(20);
    expect(examWeight("Midterm Exam (20%)", "Midterm Exam")).toBe(20);
  });
  it("D2L calls it Midterm Exam and the grading line says Midterm", () => {
    expect(examWeight("Grading: Case Write-ups 20%, Midterm 20%, Final 20%.", "Midterm Exam")).toBe(20);
  });
  it("the percent before the comma belongs to the other one", () => {
    expect(examWeight(ACCT, "Exam 1")).toBe(20);
    expect(examWeight(ACCT, "Exam 2")).toBe(20);
    expect(examWeight("Homework 15%, Exam 1 25%, Exam 12 5%", "Exam 1")).toBe(25);
  });
  it("two different numbers, no number, or only a category: null", () => {
    expect(examWeight("Exam 2 20%\nExam 2 25%", "Exam 2")).toBeNull();
    expect(examWeight("Exam 2 is in March.", "Exam 2")).toBeNull();
    expect(examWeight("Grading: Exams 70%, Homework 30%", "Exam 2")).toBeNull();
    expect(examWeight("Grading: Venture Math Problem Sets 20%, Final Pitch 25%", "Venture Math Test")).toBeNull();
  });
});

describe("a name that ends in test", () => {
  it("is an exam only when D2L files it as one", () => {
    expect(isExam("Venture Math Test", false, true)).toBe(true);
    expect(isExam("Venture Math Test")).toBe(false);
    for (const t of ["Practice Test", "Paired t-test", "LockDown Browser Test", "Lockdown Test", "Proctor Test", "Browser Test", "Tech Test", "Setup Test", "Sample Test", "Demo Test", "Syllabus Test"]) expect(isExam(t, false, true), t).toBe(false);
  });
});

describe("the exam", () => {
  it("from the calendar, with its weight, chapters and topics", () => {
    const m = acct();
    expect(m).toMatchObject({ v: 1, classId: "c1", at: NOW, ask: "" });
    expect(m.exam).toMatchObject({ name: "Exam 2", dateFrom: "calendar", weight: 20, units: [5, 6, 7, 8], unitWord: "chapter", cumulative: false });
    expect(dayOf(m.exam!.date)).toBe("2027-03-03");
    expect(names(m)).toEqual(ACCT2);
    expect(topic(m, "Inventory cost flow").detail).toBe("FIFO, LIFO, weighted average");
    expect(topic(m, "Merchandising").said.from).toBe("syllabus");
    expect(new Set(m.topics.map((t) => t.key)).size).toBe(4);
  });
  it("past: gone, the next one takes its place", () => {
    const calendar = [cal("Exam 2", 3, 3), cal("Final Exam", 5, 5)];
    expect(acct({ calendar, now: at(3, 4) }).exam!.name).toBe("Final Exam");
  });
  it("already scored: left out, names compared by letters and digits", () => {
    const calendar = [cal("Exam 2", 3, 3), cal("Final Exam", 5, 5)];
    expect(acct({ calendar, graded: ["EXAM #2"] }).exam!.name).toBe("Final Exam");
    expect(acct({ calendar, graded: ["Exam 1"] }).exam!.name).toBe("Exam 2");
  });
  it("prep, preparation, practice and review are never the exam", () => {
    for (const word of ["Exam Prep", "Exam Preparation", "Practice Exam", "Exam 2 Review"]) {
      const m = acct({ calendar: [cal(word, 2, 26), cal("Exam 2", 3, 3)], quizzes: [{ name: word, due: iso(2, 26), about: "" }] });
      expect([m.exam!.name, dayOf(m.exam!.date)], word).toEqual(["Exam 2", "2027-03-03"]);
      expect(make({ quizzes: [{ name: word, due: iso(2, 26) }] }).exam, word).toBeNull();
    }
  });
  it("the units are the exam's own; the week number that starts a schedule line is not one", () => {
    const m = make({ syllabus: "Week 10  Exam 2, March 25 (Chapters 4 to 6)" });
    expect(m.exam).toMatchObject({ name: "Exam 2", units: [4, 5, 6], unitWord: "chapter" });
    expect(names(m)).toEqual(["Chapter 4", "Chapter 5", "Chapter 6"]);
  });
  it("the student's word wins, date and name", () => {
    const m = acct({ said: { date: "2027-03-10" } });
    expect(m.exam).toMatchObject({ name: "Exam 2", dateFrom: "student" });
    expect(dayOf(m.exam!.date)).toBe("2027-03-10");
    const n = make({ said: { exam: "Unit Exam 4", date: "2027-04-02", covers: "derivatives, limits" } });
    expect(n.exam).toMatchObject({ name: "Unit Exam 4", dateFrom: "student" });
    expect(names(n)).toEqual(["Derivatives", "Limits"]);
    expect(n.topics[0].said.from).toBe("student");
  });
  it("the student's date that has passed is gone too", () => {
    const m = acct({ said: { exam: "Pop Exam", date: "2027-02-01" } });
    expect(m.exam!.name).toBe("Exam 2");
  });
  it("named by the syllabus with no date: ask when; a midterm before a final", () => {
    const m = make({ syllabus: INSC });
    expect(m.exam).toMatchObject({ date: null, dateFrom: null, weight: 20 });
    expect(m.exam!.name).toMatch(/^midterm( exam)?$/i);
    expect(m.ask).toBe("date");
    expect(names(m)).toEqual(["Excel functions", "Relational databases", "Data representation", "Networks"]);
    const n = make({ syllabus: "Final topics: recursion, sorting\nExam 1 covers loops, arrays" });
    expect(n.exam!.name).toBe("Exam 1");
    expect(names(n)).toEqual(["Loops", "Arrays"]);
    expect(make({ syllabus: "Exam 1 covers loops, arrays\nExam 2 covers graphs, trees", graded: ["Exam 1"] }).exam!.name).toBe("Exam 2");
  });
  it("one test, by its name, from the syllabus alone or with D2L's quiz", () => {
    const syllabus = "There is one test, the Venture Math Test, covering market sizing (TAM, SAM, SOM), break-even with step costs, and cap tables (dilution).";
    const want = ["Market sizing", "Break-even with step costs", "Cap tables"];
    const m = make({ syllabus, quizzes: [{ name: "Venture Math Test", due: iso(3, 14, 11), about: "In class." }] });
    expect(m.exam).toMatchObject({ name: "Venture Math Test", weight: null });
    expect(dayOf(m.exam!.date)).toBe("2027-03-14");
    expect(names(m)).toEqual(want);
    const n = make({ syllabus });
    expect(n.exam!.name).toBe("Venture Math Test");
    expect(names(n)).toEqual(want);
  });
  it("no exam at all: nothing is made up, he asks; the syllabus says there are none: he does not", () => {
    const m = make({ syllabus: "Grading: essays 100%.", calendar: [cal("Essay 2 - Draft", 3, 3, 23, 59, "assignment")] });
    expect([m.exam, m.topics, m.ask]).toEqual([null, [], "exam"]);
    const n = make({ syllabus: "There are no exams. The Final Portfolio is due during finals week." });
    expect([n.exam, n.topics, n.ask]).toEqual([null, [], ""]);
  });
});

describe("the topics", () => {
  it("a line about another exam never counts: he asks which chapters", () => {
    const m = make({ syllabus: "Exam 1 covers loops, arrays.", calendar: [cal("Exam 2", 3, 3)] });
    expect([m.exam!.name, m.topics, m.ask]).toEqual(["Exam 2", [], "chapters"]);
  });
  it("from a quiz's description or an announcement", () => {
    const q = make({ quizzes: [{ name: "Exam 2", due: iso(3, 3), about: "Exam 2 covers torts, contracts, and agency." }] });
    expect(names(q)).toEqual(["Torts", "Contracts", "Agency"]);
    expect(q.topics[0].said.from).toBe("quiz");
    const a = make({ calendar: [cal("Exam 2", 3, 3)], announcements: [{ title: "About Exam 2", text: "Exam 2 will cover torts, contracts, and agency." }] });
    expect(names(a)).toEqual(["Torts", "Contracts", "Agency"]);
    expect(a.topics[0].said.from).toBe("announcement");
  });
  it("what the student says it covers beats the syllabus", () => {
    const m = acct({ said: { covers: "bonds payable, stockholders' equity" } });
    expect(names(m)).toEqual(["Bonds payable", "Stockholders' equity"]);
    expect(m.topics.map((t) => t.said.from)).toEqual(["student", "student"]);
  });
  it("only chapters known: one topic per chapter, named by a folder or a schedule line, else 'Chapter 7'", () => {
    const m = make({
      calendar: [cal("Exam 2", 3, 3)],
      syllabus: "Exam 2 covers Chapters 5 to 7.\nWeek 9  Chapter 6: Receivables",
      index: index({ title: "Slides A", text: "A diagram with a few words on it.", path: "Chapter 5: Inventory", units: [5] }),
    });
    expect(names(m)).toEqual(["Inventory", "Receivables", "Chapter 7"]);
    expect([m.ask, m.exam!.units, m.exam!.unitWord]).toEqual(["", [5, 6, 7], "chapter"]);
    // a file of that chapter counts for it, though its words say something else
    expect(titles(m, "Inventory")).toEqual(["Slides A"]);
    expect([topic(m, "Inventory").covered, topic(m, "Chapter 7").covered]).toEqual([true, false]);
  });
  it("the student says only the chapters", () => {
    const m = make({ calendar: [cal("Exam 2", 3, 3)], said: { covers: "chapters 5 to 6" } });
    expect(names(m)).toEqual(["Chapter 5", "Chapter 6"]);
    expect(m.ask).toBe("");
  });
  it("cumulative final: the other exams' topics, once each", () => {
    const m = acct({ calendar: [cal("Final Exam", 5, 5)], graded: ["Exam 1", "Exam 2"] });
    expect(m.exam).toMatchObject({ name: "Final Exam", cumulative: true, weight: 30 });
    expect([...names(m)].sort()).toEqual([...ACCT1, ...ACCT2].sort());
  });
  // (review round 2, rule 1: "everything" is a caution word, so this is no longer read by itself)
  it("everything on the midterm plus more: he asks, with the professor's line", () => {
    const m = make({ syllabus: INSC, graded: ["Midterm"] });
    expect([m.exam!.name, names(m), m.exam!.units]).toEqual(["Final", [], []]);
    expect(m.hint!.quote).toContain("everything on the midterm plus systems development");
  });
  it("a skipped topic is not there at all", () => {
    const m = acct();
    const n = acct({ said: { skip: [topic(m, "Merchandising").key] } });
    expect(names(n)).toEqual(ACCT2.slice(1));
    expect(mapLine(n)).toBe("0 of 3 topics have material.");
  });
});

describe("the files of a topic", () => {
  const FILES: F[] = [
    { title: "Ch 6 Slides: Cost Flow Assumptions", path: "Chapter 6: Inventory", text: "Goods available for sale. FIFO sends the oldest costs to cost of goods sold." },
    { title: "Ch 7 Slides: Cash and Bank Reconciliation", path: "Chapter 6: Inventory", text: "Bank side: add deposits in transit." },
    { title: "Ch 3 Notes", path: "Chapter 3", text: "Depreciation is cost minus salvage. Cash is never in an adjusting entry." },
    { title: "Syllabus", source: "syllabus", text: ACCT },
  ];
  it("two thirds of the name's words in that one file; the syllabus is never material", () => {
    const m = acct({ index: index(...FILES) });
    expect(titles(m, "Inventory cost flow")).toEqual(["Ch 6 Slides: Cost Flow Assumptions"]);
    expect(titles(m, "Cash and bank reconciliations")).toEqual(["Ch 7 Slides: Cash and Bank Reconciliation"]);
    expect([titles(m, "Merchandising"), titles(m, "Receivables and the allowance method")]).toEqual([[], []]);
    expect(m.topics.map((t) => t.covered)).toEqual([false, true, true, false]);
    expect(mapLine(m)).toBe("2 of 4 topics have material.");
    const f = topic(m, "Inventory cost flow").files[0];
    expect(f).toMatchObject({ key: m.files.find((k) => k.includes("ch_6")), url: f.key });
    expect(f.pieces).toContain(`${f.key}#p1`);
  });
  it("words spread over two files cover nothing", () => {
    const m = make({ calendar: [cal("Exam 2", 3, 3)], said: { covers: "monetary policy transmission" }, index: index({ title: "One", text: "Monetary history of the island." }, { title: "Two", text: "Gear transmission diagrams and more." }) });
    expect([m.topics[0].covered, m.topics[0].files]).toEqual([false, []]);
  });
  it("notes and the student's own files count; an unreadable file never covers", () => {
    const m = acct({ index: index({ title: "My notes", path: "Merchandising", source: "note", text: "Merchandising: buy goods and sell them." }, { title: "Handout", source: "mine", text: "Receivables and the allowance method: what is owed to us, less what we expect to lose." }, { title: "Cash and Bank Reconciliation scan", status: "unreadable", text: "" }) });
    expect(titles(m, "Merchandising")).toEqual(["My notes"]);
    expect(titles(m, "Receivables and the allowance method")).toEqual(["Handout"]);
    expect(topic(m, "Cash and bank reconciliations").covered).toBe(false);
    expect(m.files).toContain("note:My notes");
  });
  it("at most 4 files, at most 6 pieces each", () => {
    const long = Array.from({ length: 12 }, (_, i) => `Merchandising is the buying and selling of goods, part ${i}. ${"goods bought and sold every day ".repeat(35)}`).join("\n\n");
    const m = acct({ index: index(...[1, 2, 3, 4, 5, 6].map((i) => ({ title: `Merchandising deck ${i}`, text: long }))) });
    const t = topic(m, "Merchandising");
    expect(t.files.length).toBeGreaterThan(0);
    expect(t.files.length).toBeLessThanOrEqual(4);
    for (const f of t.files) {
      expect(f.pieces.length).toBeGreaterThan(0);
      expect(f.pieces.length).toBeLessThanOrEqual(6);
    }
  });
  it("files off: the exam and topics still show, no file is named, and it says so", () => {
    const m = acct({ index: index(...FILES), filesOn: false });
    expect(names(m)).toEqual(ACCT2);
    expect(m.topics.map((t) => [t.covered, t.files])).toEqual(ACCT2.map(() => [false, []]));
    expect(mapLine(m)).toBe("Class files are off.");
  });
});

describe("news since last time", () => {
  const A: F = { title: "Ch 6 Slides", path: "Inventory cost flow", text: "Inventory cost flow is the order in which costs leave, such as FIFO or LIFO." };
  const B: F = { title: "Ch 8 Slides", path: "Receivables and the allowance method", text: "Receivables and the allowance method: what is owed to us, less what we expect to lose." };
  const first = () => acct({ index: index(A) }); // made on Monday Feb 22
  const later = (days: number, prev: ExamMap, o: Partial<MapInput> = {}) => acct({ now: NOW + days * DAY, index: index(A), prev, ...o });

  it("the first map has none", () => expect(first().news).toEqual([]));
  it("a new file, and the topic it now covers", () => {
    const m = later(2, first(), { index: index(A, B) });
    expect(m.news).toEqual(["New since Monday: Ch 8 Slides. It covers Receivables and the allowance method."]);
    expect(m.newsAt).toBe(NOW + 2 * DAY);
  });
  it("long ago is a date", () => {
    expect(later(8, first(), { index: index(A, B) }).news[0]).toMatch(/^New since Feb 22: Ch 8 Slides\./);
  });
  it("moved, newly on it, gone", () => {
    expect(later(1, first(), { calendar: [cal("Exam 2", 3, 5)] }).news).toEqual(["The exam moved to Mar 5."]);
    expect(later(1, first(), { syllabus: ACCT.replace("allowance method.", "allowance method, notes payable.") }).news).toEqual(["Now on it: Notes payable."]);
    expect(later(1, first(), { index: index() }).news).toEqual(["Ch 6 Slides is gone from D2L."]);
  });
  it("at most 3 lines and 3 titles", () => {
    const more = [1, 2, 3, 4, 5].map((i) => ({ title: `Extra ${i}`, text: "Some other reading entirely." }));
    const m = later(1, first(), { index: index(...more), calendar: [cal("Exam 2", 3, 5)], syllabus: ACCT.replace("allowance method.", "allowance method, notes payable.") });
    expect(m.news.length).toBeLessThanOrEqual(3);
    expect(m.news.join(" ").match(/Extra \d/g)?.length ?? 0).toBeLessThanOrEqual(3);
  });
  it("nothing changed: the old news stays for 3 days, then goes", () => {
    const news = later(1, first(), { index: index(A, B) });
    const still = later(2, news, { index: index(A, B) });
    expect([still.news, still.newsAt]).toEqual([news.news, news.newsAt]);
    expect(later(5, still, { index: index(A, B) }).news).toEqual([]);
  });
  it("a different exam now: no news", () => {
    const m = acct({ now: at(3, 4), calendar: [cal("Exam 2", 3, 3), cal("Final Exam", 5, 5)], index: index(A, B), prev: first() });
    expect([m.exam!.name, m.news]).toEqual(["Final Exam", []]);
  });
});

// ---------- 30 syllabi ----------
const norm = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/\s+/g, " ").trim();
/** Why this syllabus's map is wrong, "" when right. */
function wrong(s: Syllabus): string {
  const i = input({ syllabus: s.text });
  const m = examMap(i);
  const made = invented(m, i);
  if (made.length) return made.join("; ");
  const got = m.topics.map((t) => norm(t.name));
  if (!s.exam) {
    if (s.optionalExam) return m.exam || got.length ? "an exam from nowhere" : "";
    return m.exam || got.length || m.ask !== "" ? `no exams, but ${m.exam?.name ?? "asked " + m.ask}` : "";
  }
  if (!m.exam) return "no exam";
  if (!s.exam.includes(m.exam.name.toLowerCase())) return `exam ${m.exam.name}`;
  if (!s.date.includes(dayOf(m.exam.date))) return `date ${dayOf(m.exam.date)}`;
  if (m.exam.weight !== null && m.exam.weight !== s.weight) return `weight ${m.exam.weight}`;
  const same = JSON.stringify([...got].sort()) === JSON.stringify(s.topics.map(norm).sort());
  if (!same && !(s.orNone && !got.length)) return `topics ${got.join(" / ")}`;
  if (!got.length && m.exam.date && m.ask !== "chapters") return `did not ask which chapters (${m.ask})`;
  return "";
}

describe("30 syllabi in the shapes professors write them", () => {
  it("30 of them, 10 held", () => {
    expect(SYLLABI).toHaveLength(30);
    expect(SYLLABI.filter((s) => s.held)).toHaveLength(10);
  });
  it("0 invented topics in all 30", () => {
    const bad: string[] = [];
    SYLLABI.forEach((s, n) => {
      const i = input({ syllabus: s.text });
      const m = examMap(i);
      const extra = m.topics.filter((t) => !s.topics.map(norm).includes(norm(t.name)));
      const made = invented(m, i);
      // a name that is not in the truth is only invented when its words are not there to be read
      if (made.length) bad.push(s.held ? `held #${n}` : `${s.id}: ${made.join("; ")}`);
      if (!s.topics.length && extra.length) bad.push(s.held ? `held #${n}` : `${s.id}: topics where the syllabus lists none: ${extra.map((t) => t.name).join(", ")}`);
    });
    expect(bad).toEqual([]);
  });
  it("at least 27 are right", () => {
    const missed = SYLLABI.map((s, n) => ({ s, n, why: wrong(s) })).filter((r) => r.why);
    const said = missed.map((r) => (r.s.held ? `held #${r.n}` : `${r.s.id}: ${r.why}`));
    expect(missed.length, said.join("\n")).toBeLessThanOrEqual(3);
  });
});
