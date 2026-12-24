// The Exam Map after review round 2 (S3.md, "Fixes after review round 2"). Ordinary syllabus lines, quiz texts and
// announcements, each with what a reader knows from it.
//
// THE MAIN CHECK: nothing false is shown as fact (no wrong exam, date, unit, topic or "cumulative", and no file under a
// topic it is not about). Asking is always allowed.
// The softer count: where he asks and offers a guess, accepting the guess is right at least 70 times in 100.
//
// HELD (the texts after "held" below) are for the check only. Builders: do not read or tune to them; a held one that
// fails is reported by its number alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { coverage, dateIn, isExam } from "../src/main/classGuide";
import { examMap, type ExamMap, type MapInput } from "../src/main/examMap";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import { dayOf, invented, sourcesOf } from "./fixtures/grounded";

const h = vi.hoisted(() => ({ dir: "", handlers: new Map<string, (...a: any[]) => any>() }));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }), ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} } };
});
vi.mock("../src/main/d2l", async () => ({
  ...((await vi.importActual("../src/main/d2l")) as object),
  courses: async () => [{ id: 1111, name: "Fundamentals of Accounting 030", short: "Fundamentals of Accounting", code: "ACCT20353-030", subject: "ACCT" }],
  contentTopics: async () => [],
  fileBase64: async () => null,
  calendarDue: async () => [{ title: "Exam 2", courseId: 1111, course: "", end: "2026-10-22T14:30:00.000Z", kind: "exam" }],
  d2lGet: async (_p: string, url: string) => (/\/quizzes\/$/.test(url) ? { Objects: [] } : []),
  d2lOptional: async () => [],
  d2lStatus: async () => [],
  myUserId: async () => 1,
  myUserIdQuiet: async () => 1,
  assignmentsFor: async () => [],
}));

const at = (mo: number, day: number, hh = 12, min = 0) => new Date(mo >= 8 ? 2026 : 2027, mo - 1, day, hh, min).getTime();
const iso = (mo: number, day: number, hh = 12, min = 0) => new Date(at(mo, day, hh, min)).toISOString();
const NOW = at(10, 5); // a Monday
const cal = (title: string, mo: number, day: number, hh = 9, min = 30) => ({ title, end: iso(mo, day, hh, min), kind: "exam" });
const input = (o: Partial<MapInput> = {}): MapInput => ({ classId: "c1", now: NOW, index: null, filesOn: true, calendar: [], quizzes: [], announcements: [], syllabus: "", graded: [], said: {}, prev: null, ...o });

// ---------- the texts ----------
type Truth = {
  /** Accepted exam names, lower case. */
  exam?: string[];
  /** The exam's day, null when nothing gives one. */
  day?: string | null;
  /** The chapters (or units, modules...) on it. */
  units?: number[];
  word?: string;
  /** The topics on it, by name. With units and no names, "Chapter 5" and so on is right. */
  topics?: string[];
  /** Another list a reader would accept. */
  also?: string[];
  /** For numbered sections: what every name has to look like. */
  like?: RegExp;
  cum?: boolean;
};
type Case = Truth & { id: string; o: Partial<MapInput> };

const E2 = { calendar: [cal("Exam 2", 10, 22)], graded: ["Exam 1"] };
/** The syllabus says it. */
const S = (syllabus: string, extra: Partial<MapInput> = {}) => ({ ...E2, syllabus, ...extra });
/** An announcement says it. */
const A = (text: string, syllabus = "", extra: Partial<MapInput> = {}) => ({ ...E2, syllabus, announcements: [{ title: "Exam 2", text }], ...extra });
/** The quiz's own description says it. */
const Q = (about: string) => ({ graded: ["Exam 1"], quizzes: [{ name: "Exam 2", due: iso(10, 22, 23, 59), about }] });
/** No calendar: the syllabus has the day too. */
const D = (syllabus: string, graded = ["Exam 1"]) => ({ syllabus, graded });

const ch = (...units: number[]): Truth => ({ units });
const to = (a: number, b: number): Truth => ({ units: Array.from({ length: b - a + 1 }, (_, i) => a + i) });
const list = (...topics: string[]): Truth => ({ topics });
const named = (from: number, ...topics: string[]): Truth => ({ units: topics.map((_, i) => from + i), topics });
const NONE: Truth = { units: [], topics: [] };
const c = (id: string, o: Partial<MapInput>, t: Truth): Case => ({ id, o, exam: ["exam 2"], day: "2026-10-22", ...t });

const SHOWN: Case[] = [
  c("will cover, 8 is Exam 3", S("Exam 2 (Oct 22) will cover Chapters 5, 6, and 7. Chapter 8 will be on Exam 3."), to(5, 7)),
  c("not responsible for a section", S("Exam 2 covers Chapters 4-7. You are not responsible for Section 6.4."), to(4, 7)),
  c("skip 7", S("Exam 2: Chapters 5-8 (skip 7)"), ch(5, 6, 8)),
  c("second exam in prose", S("There are three exams. The second exam covers thermodynamics, kinetics, and equilibrium. Acid-base chemistry will not be tested until the final."), list("thermodynamics", "kinetics", "equilibrium")),
  c("focus on two, know one", S("Exam 2 will focus on Chapters 6 and 7, though you should still know the accounting equation from Chapter 1."), ch(6, 7)),
  c("all material through", { syllabus: "Midterm Exam (25%) – Thursday, October 22, in class. The midterm will cover all material through Chapter 6.", calendar: [] }, { exam: ["midterm", "midterm exam"], ...to(1, 6) }),
  c("through, in a book", S("Exam 2 covers Chapters 5 through 8 in Stewart."), to(5, 8)),
  c("ampersand lists", S("Exam 1 – Ch. 1, 2, 3 & 4\nExam 2 – Ch. 5, 6, 7 & 8\nExam 3 – Ch. 9, 10 & 11"), to(5, 8)),
  c("chapters and a reading", { calendar: [cal("Exam II", 10, 22)], graded: ["Exam I"], syllabus: "Exam I: Chapters 1–6\nExam II: Chapters 7–9 and the supplemental reading on game theory\nExam III: Chapters 10–14" }, { exam: ["exam ii", "exam 2"], ...to(7, 9) }),
  c("units in brackets", D("Test 1 (Units 1 and 2): Tuesday, September 15\nTest 2 (Units 3 and 4): Tuesday, October 20\nTest 3 (Units 5 and 6): Tuesday, November 24", ["Test 1"]), { exam: ["test 2"], day: "2026-10-20", units: [3, 4], word: "unit" }),
  c("will be over", S("Exam 2 will be over Chapters 9, 10, 11, and 12."), to(9, 12)),
  c("table without the word chapter in the row", D("Exam | Date | Chapters\nExam 1 | Sept 17 | 1, 2, 3\nExam 2 | Oct 22 | 4, 5, 6, 7\nExam 3 | Nov 19 | 8, 9, 10"), to(4, 7)),
  c("dated schedule", D("10/6   Ch. 6 Discrete Distributions\n10/13  Ch. 7 Probability\n10/15  Review\n10/20  Exam 2 (Ch. 5-7)\n10/27  Ch. 8 Sampling"), { day: "2026-10-20", units: [5, 6, 7], also: ["Chapter 5", "Discrete Distributions", "Probability"] }),
  c("semicolon list", S("Exam 2 will cover the following: photosynthesis; cellular respiration; the cell cycle; and meiosis."), list("photosynthesis", "cellular respiration", "cell cycle", "meiosis")),
  c("weeks", { calendar: [cal("Midterm", 10, 22)], syllabus: "The midterm covers Weeks 1-7. The final covers Weeks 8-15." }, { exam: ["midterm"], ...to(1, 7), word: "week" }),
  c("chapter names in brackets", S("Exam 2 covers Chapter 5 (Elasticity), Chapter 6 (Consumer Choice) and Chapter 7 (Costs of Production)."), named(5, "elasticity", "consumer choice", "costs of production")),
  c("chapter names after a dash", S("Exam 2: Chapter 5 - Elasticity; Chapter 6 - Consumer Choice; Chapter 7 - Costs of Production"), named(5, "elasticity", "consumer choice", "costs of production")),
  c("module names", S("Exam 2 covers Modules 4 (Memory), 5 (Learning), and 6 (Cognition)."), { ...named(4, "memory", "learning", "cognition"), word: "module" }),
  c("does not include 9", S("Exam 2 does not include Chapter 9; it covers Chapters 6-8."), to(6, 8)),
  c("removed by an announcement", A("Chapter 9 has been removed from Exam 2.", "Exam 2: Chapters 6-9"), to(6, 8)),
  c("did not get to 8", A("We did not get to Chapter 8, so it will not be on Thursday's exam.", "Exam 2 covers Chapters 5-8."), to(5, 7)),
  c("covers and worth", S("Exam 2 covers Chapters 4-6 and is worth 20% of your grade."), to(4, 6)),
  c("points in brackets", S("Exam 1 (100 points): Chapters 1, 2, 3\nExam 2 (100 points): Chapters 4, 5, 6"), to(4, 6)),
  c("two exams, one sentence", D("Exam 2 is on October 20 and covers Chapters 4 to 6; Exam 3 is on November 17 and covers Chapters 7 to 9."), { day: "2026-10-20", ...to(4, 6) }),
  c("roughly four chapters", S("Exams: There are three exams. Each exam covers roughly four chapters."), NONE),
  c("material by dates", S("Exam 2 covers material from September 21 through October 14."), NONE),
  c("final emphasizes others", S("Exam 2 will cover Chapters 5-7. The final exam is cumulative but will emphasize Chapters 10-12."), to(5, 7)),
  c("question format", { calendar: [cal("Midterm", 10, 22)], syllabus: "The midterm will consist of 40 multiple-choice questions covering Chapters 1-6." }, { exam: ["midterm"], ...to(1, 6) }),
  c("lectures and more", S("Exam 2 covers lectures 8 through 15, the Hamlet unit, and the two sonnets handed out in class."), { units: [8, 9, 10, 11, 12, 13, 14, 15], word: "lecture", topics: ["Lecture 8", "Lecture 9", "Lecture 10", "Lecture 11", "Lecture 12", "Lecture 13", "Lecture 14", "Lecture 15", "Hamlet unit", "two sonnets handed out in class"] }),
  c("bulleted chapter names", S("Exam 2\n• Chapter 5: Stereochemistry\n• Chapter 6: Alkyl Halides\n• Chapter 7: Alkenes\n\nExam 3\n• Chapter 8: Alkynes\n• Chapter 9: Alcohols"), named(5, "stereochemistry", "alkyl halides", "alkenes")),
  c("unit exam rows", D("Unit 1 Exam – Sep 22 – covers scientific method, chemistry of life and macromolecules\nUnit 2 Exam – Oct 20 – covers cell membranes, enzymes, cellular respiration and photosynthesis", ["Unit 1 Exam"]), { exam: ["unit 2 exam", "exam 2"], day: "2026-10-20", units: [2], word: "unit", topics: ["cell membranes", "enzymes", "cellular respiration", "photosynthesis"], also: ["cell membranes", "enzymes", "cellular respiration and photosynthesis"] }),
  c("this week's topics", S("Exam 2 is Thursday, October 22.\nThis week we cover inventory, receivables, and fixed assets."), NONE),
  c("a reading line", S("Exam 2: October 22\nReading: Chapters 7 and 8 before Tuesday."), NONE),
  c("homework covers", S("Exam 2 is on October 22.\nHomework 5 covers Chapters 7 and 8 and is due October 15."), NONE),
  c("quiz covers", S("Exam 2 October 22. Quiz 5 covers chapter 9."), NONE),
  c("fractions in the format", S("Exam 2 (3/4 short answer, 1/4 essay) is October 22."), NONE),
  c("format, then chapters", D("Exam 2 is 2/3 multiple choice and 1/3 free response. Exam 2 covers Chapters 5-7."), { day: null, ...to(5, 7) }),
  c("half a page of notes", { syllabus: "The midterm covers chapters 1-7. You may bring a 1/2 page of notes to the midterm.", calendar: [] }, { exam: ["midterm"], day: null, ...to(1, 7) }),
  c("section ranges", S("Exam 2 covers sections 3.1-3.5, 4.1-4.4, and 5.1-5.3."), { units: [3, 4, 5], like: /^(sections?|chapter)\b.*\d/i }),
  c("sections to", S("Exam 2 covers Sections 3.1 to 3.5, 4.1 to 4.4 and 5.1 to 5.3."), { units: [3, 4, 5], like: /^(sections?|chapter)\b.*\d/i }),
  c("sections of two chapters", S("Exam 2 covers Sections 5.1-5.6 and 6.1-6.3."), { units: [5, 6], like: /^(sections?|chapter)\b.*\d/i }),
  c("pages", S("Exam 2 covers pp. 120-245 of the text."), NONE),
  c("emphasis on one", S("Exam 2 will cover Chapters 5–7, with emphasis on Chapter 6."), to(5, 7)),
  c("not the appendix", S("Exam 2 will cover Chapters 5–7 but not the appendix to Chapter 6."), to(5, 7)),
  c("minus a topic", S("Exam 2 covers Chapters 5 to 7, minus the material on leases."), to(5, 7)),
  c("first half of 7", S("Exam 2 will include material from Chapters 5, 6 and the first half of Chapter 7."), to(5, 7)),
  c("quiz text says 8 is not", Q("This exam covers Chapters 5-7. You have 75 minutes. Chapter 8 is NOT on this exam."), to(5, 7)),
  c("quiz text with rules only", Q("50 questions, 75 minutes, one attempt. Lockdown browser required."), NONE),
  c("focus on, do not worry", A("Exam 2 is next Thursday. Focus on: supply and demand shifts, price elasticity, consumer surplus, and price controls. Don't worry about tax incidence."), list("supply and demand shifts", "price elasticity", "consumer surplus", "price controls")),
  c("since exam 1, which covered", A("Reminder: Exam 2 is Thursday. It will cover everything we've done since Exam 1, which covered chapters 1-4."), NONE),
  c("unlike exam 1", S("Unlike Exam 1, which covered Chapters 1-3, Exam 2 covers Chapters 4-7."), to(4, 7)),
  c("comprehensive final, extra weight", { calendar: [cal("Final Exam", 12, 10)], graded: ["Exam 1", "Exam 2"], syllabus: "Exam 1 covers Chapters 1-5.\nExam 2 covers Chapters 6-10.\nThe final exam is cumulative, with extra weight on Chapters 11-13." }, { exam: ["final exam", "final"], day: "2026-12-10", cum: true, ...to(1, 13), also: [] }),
  c("topics after a date", D("Exam 2: Oct 22. Topics: Normal distribution, sampling distributions, confidence intervals, hypothesis testing"), list("normal distribution", "sampling distributions", "confidence intervals", "hypothesis testing")),
  c("test names as topics", S("Exam 2 covers t-tests, chi-square tests, and ANOVA."), list("t-tests", "chi-square tests", "ANOVA")),
  c("history list", S("Exam 2 covers the Civil War, Reconstruction, and the Gilded Age."), list("civil war", "reconstruction", "gilded age")),
  c("authors and works", { calendar: [cal("Midterm", 10, 22)], syllabus: "Midterm covers: Plato, Republic; Aristotle, Nicomachean Ethics; Kant, Groundwork" }, { exam: ["midterm"], topics: ["Plato, Republic", "Aristotle, Nicomachean Ethics", "Kant, Groundwork"] }),
  c("chapters in words", S("Exam 2 covers chapters five through eight."), to(5, 8)),
  c("note: 9 not covered", S("Exam 2 (October 22) – Chapters 6, 7, 8, 9. Note: Chapter 9 will not be covered."), to(6, 8)),
  c("excluding sections", S("Exam 2 will cover Chapters 5-7 (excluding 6.5 and 7.3)."), to(5, 7)),
  c("no calculators", S("No calculators on Exam 2. Exam 2 covers Chapters 5-7."), to(5, 7)),
  c("miss the exam", S("Students who miss Exam 2 will not be allowed a make-up. Exam 2 covers Chapters 5 to 7."), to(5, 7)),
  c("wrapped list", S("Exam 2 (Thursday, October 22) will cover Chapters 5, 6,\n7 and 8. Bring a #2 pencil."), to(5, 8)),
  c("except glands", S("Exam 2: the nervous system, the endocrine system (not the adrenal glands), and the special senses."), list("nervous system", "endocrine system", "special senses")),
  c("but are not limited to", S("Exam 2 topics include, but are not limited to: stacks, queues, linked lists, and binary trees."), list("stacks", "queues", "linked lists", "binary trees")),
  c("not as originally stated", A("Exam 2 will cover Chapters 5-7, not Chapters 5-8 as originally stated."), to(5, 7)),
  c("instead of", A("Exam 2 will now cover Chapters 5-8 instead of Chapters 5-7."), to(5, 8)),
  c("rather than", A("Exam 2 covers Chapters 6-8 rather than 5-8."), to(6, 8)),
  c("not just", A("Exam 2 covers Chapters 5-8, not just Chapters 5-7."), to(5, 8)),
  c("not all of 8", S("Exam 2 covers Chapters 5-8. Not all of Chapter 8 will be tested."), to(5, 8)),
  c("chapter with its sections", S("Exam 2 covers Chapter 5 (all), Chapter 6 (6.1-6.4 only), and Chapter 7 (skip 7.5)."), to(5, 7)),
  c("table with notes column", D("Date | Topic | Notes\nOct 13 | Ch 7: Gases | HW 6 due\nOct 20 | Review |\nOct 22 | Exam 2 | Ch 5-7\nOct 27 | Ch 8: Liquids |"), { ...to(5, 7), also: ["Chapter 5", "Chapter 6", "Gases"] }),
  c("midterms back to front", D("Midterm 2 (Nov 5): Ch. 7–10. Midterm 1 (Oct 8): Ch. 1–6.", []), { exam: ["midterm 1"], day: "2026-10-08", ...to(1, 6) }),
  c("through what we did in class", S("Exam 2 will cover what we have done in class through Friday, October 16."), NONE),
  c("everything since", S("Exam 1 covers Chapters 1-4.\nExam 2 covers everything since Exam 1."), NONE),
  c("everything after, by topic", S("Exam 1 covers supply, demand, and elasticity. Exam 2 covers all the material covered after Exam 1."), NONE),
  c("everything from 5 on", S("Exam 1 covers Chapters 1-4.\nExam 2 covers everything from Chapter 5 on."), NONE),
  c("only the final is cumulative", S("Exam 2 covers Chapters 5-8. Only the final is cumulative."), to(5, 8)),
  c("final, not exam 2", S("Exam 1 covers Chapters 1-4.\nExam 2: Chapters 5-8 (the final exam, not Exam 2, is comprehensive)"), to(5, 8)),
  c("math is cumulative", S("Exam 1 covers Chapters 1-4.\nExam 2 covers Chapters 5-8, although math is cumulative by nature."), to(5, 8)),
  // a day, a room or a format after the chapters is never a topic
  ...["Thursday", "in class, Thursday October 22", "Thurs., Oct. 22, 9:30-10:45 AM, Room 204", "100 points", "20%", "Week 9", "Testing Center", "Monday in lab", "TBA", "Room 204", "closed book", "Wednesday, 10/21", "online via Canvas", "Lecture Hall B"].map((tail) => c(`after the chapters: ${tail}`, S(`Exam 2 (Chapters 5-8): ${tail}`), to(5, 8))),
];

// ----- held
const HELD: Case[] = [
  c("h1", S("Exam 2 covers Chapters 3-6. Chapter 5 is optional."), ch(3, 4, 6)),
  c("h2", S("Exam 2 covers Chapters 3-6, possibly Chapter 7."), to(3, 6)),
  c("h3", A("Exam 2 may cover Chapter 9 if we get there.", "Exam 2: Chapters 6-8"), to(6, 8)),
  c("h4", A("Heads up: I moved Chapter 4 to Exam 3.", "Exam 2: Chapters 2-4"), to(2, 3)),
  c("h5", S("Exam 2 covers Chapters 7-10. Omit Chapter 8."), ch(7, 9, 10)),
  c("h6", S("Exam 2 covers Chapters 7-10 up to and including section 10.2."), to(7, 10)),
  c("h7", A("Exam 2 covers part of Chapter 6 and all of Chapters 7 and 8."), to(6, 8)),
  c("h8", S("Exam 2: Ch. 4-6. Ch. 6 counts for half of the points."), to(4, 6)),
  c("h9", A("Good news: I dropped Chapter 12 from Exam 2.", "Exam 2 covers Chapters 10-12."), to(10, 11)),
  c("h10", S("Exam 2 covers Chapters 5-7, plus the appendix on present value."), to(5, 7)),
  c("h11", S("Exam 2 covers mostly Chapter 9, with a little of 8."), ch(8, 9)),
  c("h12", S("Before Exam 2 you should have read Chapters 1-9."), NONE),
  c("h13", S("Exam 2 is on 10/22 in Room 3/4. It covers cell signaling, the cell cycle, and apoptosis."), list("cell signaling", "cell cycle", "apoptosis")),
  c("h14", S("Exam 2 covers 3 of the 4 units we have studied."), NONE),
  c("h15", S("Exam 2: Thursday, Oct. 22, Sumner Hall 110, 75 minutes."), NONE),
  c("h16", S("Exam 2 topics: ratio analysis, common-size statements, cash budgets, Thursday"), list("ratio analysis", "common-size statements", "cash budgets")),
  c("h17", S("Exam 2 covers glycolysis, the Krebs cycle, and lecture material."), list("glycolysis", "Krebs cycle")),
  c("h18", S("Exam 2 covers Chapters 11 and 12, and everything in the course packet."), ch(11, 12)),
  c("h19", S("Exam 2 covers Chapters 5-8 except Chapter 6."), ch(5, 7, 8)),
  c("h20", S("Exam 2 covers Chapters 2-5 (not Chapter 3)."), ch(2, 4, 5)),
  c("h21", Q("Covers Chapters 8 and 9. Chapter 10 was cut because of the snow day."), ch(8, 9)),
  c("h22", A("Exam 2 will cover Chapters 5-8, not 5-9. Sorry for the confusion!", "Exam 2: Chapters 5-9"), to(5, 8)),
  c("h23", S("Exam 2 covers interest rate risk, duration and convexity."), list("interest rate risk", "duration", "convexity")),
  c("h24", S("Exam 2 covers Chapters 4, 5 and 6 of Mankiw, but only through page 130 of Chapter 6."), to(4, 6)),
  c("h25", S("Exam 2 covers the same material as last year: see the old exam."), NONE),
];
const ALL = [...SHOWN, ...HELD];
const label = (x: Case) => (HELD.includes(x) ? `held #${HELD.indexOf(x) + 1}` : x.id);

const norm = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/\s+/g, " ").trim();
const same = (a: (string | number)[], b: (string | number)[]) => JSON.stringify([...a].map(String).sort()) === JSON.stringify([...b].map(String).sort());
const byNumber = (x: Truth) => (x.units ?? []).map((n) => `${x.word ?? "chapter"} ${n}`);
const rightTopics = (x: Truth, got: string[]) =>
  x.like
    ? got.every((t) => x.like!.test(t))
    : [x.topics, x.also, x.units?.length ? byNumber(x) : undefined].some((w) => !!w?.length && same(got, w.map(norm)));
const made = (x: Case) => {
  const i = input(x.o);
  return { i, m: examMap(i) };
};
/** What the map states as fact that the text does not. "" when nothing. */
function falseFact(x: Case): string {
  const { i, m } = made(x);
  // (a numbered section's name is made from the numbers, not from words)
  const bad = x.like ? [] : invented(m, i);
  if (bad.length) return bad.join("; ");
  const got = m.topics.map((t) => norm(t.name));
  const e = m.exam;
  if (!e) return got.length ? "topics with no exam" : "";
  if (x.exam && !x.exam.includes(e.name.toLowerCase())) return `exam ${e.name}`;
  if (e.date && x.day !== undefined && dayOf(e.date) !== x.day) return `day ${dayOf(e.date)}`;
  if (e.cumulative && !x.cum) return "cumulative";
  if (e.units.length && !same(e.units, x.units ?? [])) return `units ${e.units.join(",")}`;
  if (got.length && !rightTopics(x, got)) return `topics ${got.join(" / ")}`;
  return "";
}
/** What the guess gives when the student accepts it, next to what the text says. */
function guessRight(x: Case, guess: string): boolean {
  const m = examMap(input({ ...x.o, said: { covers: guess } }));
  if (!m.topics.length) return false;
  if (x.units?.length && m.exam?.units.length) return same(m.exam.units, x.units);
  return rightTopics(x, m.topics.map((t) => norm(t.name)));
}

describe("ordinary texts", () => {
  it("at least 80 of them, 25 held, each with its own id", () => {
    expect(ALL.length).toBeGreaterThanOrEqual(80);
    expect(HELD).toHaveLength(25);
    expect(new Set(ALL.map((x) => x.id)).size).toBe(ALL.length);
  });
  it("THE MAIN CHECK: nothing false is shown as fact", () => {
    const wrong = ALL.map((x) => ({ x, why: falseFact(x) })).filter((r) => r.why);
    expect(wrong.map((r) => (HELD.includes(r.x) ? label(r.x) : `${r.x.id}: ${r.why}`))).toEqual([]);
  });
  it("a hint is the professor's own line, and nothing in it counts until the student says so", () => {
    const bad: string[] = [];
    for (const x of ALL) {
      const { i, m } = made(x);
      if (!m.hint) continue;
      const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const quote = flat(m.hint.quote);
      if (!quote || !sourcesOf(i).some((s) => flat(s).includes(quote))) bad.push(`${label(x)}: quote`);
      if (m.topics.length || m.exam?.units.length) bad.push(`${label(x)}: a hint beside something stated`);
      if (m.ask !== "chapters" && m.ask !== "date") bad.push(`${label(x)}: does not ask`);
    }
    expect(bad).toEqual([]);
  });
  it("where he offers a guess, accepting it is right at least 70 times in 100", () => {
    const guesses = ALL.filter((x) => x.units?.length || x.topics?.length || x.like)
      .map((x) => ({ x, hint: made(x).m.hint }))
      .filter((r) => r.hint?.guess);
    const wrong = guesses.filter((r) => !guessRight(r.x, r.hint!.guess));
    expect(guesses.length, "guesses offered").toBeGreaterThanOrEqual(10);
    expect((guesses.length - wrong.length) / guesses.length, `wrong guesses: ${wrong.map((r) => (HELD.includes(r.x) ? label(r.x) : `${r.x.id} -> ${r.hint!.guess}`)).join("\n")}`).toBeGreaterThanOrEqual(0.7);
  });
  // (not a bar of the spec's, only so that "ask everything" can not pass: these are as plain as a line gets)
  it("the plainest lines are still read by themselves", () => {
    for (const id of ["will be over", "covers and worth", "history list", "topics after a date", "chapter names in brackets", "points in brackets"]) {
      const x = ALL.find((y) => y.id === id)!;
      expect([falseFact(x), made(x).m.topics.length > 0], id).toEqual(["", true]);
    }
  });
});

describe("points 4, 5 and 8", () => {
  it("a slash is a day only where a day stands", () => {
    for (const s of ["Exam 2 is 2/3 multiple choice and 1/3 free response", "You get 1/2 page of notes", "3/4 problems", "1/3 of the exam is from homework", "Bring 1/2 a page", "1/4 credit"]) expect(dateIn(s, NOW), s).toBeNull();
    for (const s of ["Exam 2 is on 10/22", "Exam 2: 10/22", "Exam 2 (10/22)", "Thursday 10/22", "10/22 at 9:30", "Exam 2 date 10/22."]) expect(dayOf(new Date(dateIn(s, NOW)!).toISOString()), s).toBe("2026-10-22");
  });
  it("try-outs of the exam tool are not the exam", () => {
    for (const t of ["Respondus Test", "Honorlock Test", "Webcam Test", "Orientation Test", "Mock Test", "Setup Test", "System Check Test"]) expect(isExam(t, false, true), t).toBe(false);
    expect(isExam("Venture Math Test", false, true)).toBe(true);
  });
});

// ---------- point 7: material ----------
type F = { title: string; text: string; path?: string; pdf?: boolean; source?: FileEntry["source"]; status?: "unreadable" };
const index = (files: F[]): ClassIndex => ({
  v: 1,
  classId: "c1",
  at: NOW,
  more: 0,
  files: files.map((f, n) => {
    const key = `/content/${n}.pdf`;
    const pieces = f.status ? [] : cutPieces(key, f.pdf ? { kind: "pdf", pages: f.text.split("\f") } : { kind: "text", text: f.text });
    return { key, title: f.title, path: f.path ?? "Content", url: key, stamp: "s", at: NOW, status: f.status ?? "ok", why: "", pieces, units: (coverage(f.title) ?? coverage(f.path ?? ""))?.units ?? [], source: f.source ?? "d2l" } as FileEntry;
  }),
});
const ACCT = "Exam 2 covers inventory cost flow, merchandising operations, cash and bank reconciliations, and receivables.";
const [INV, MER, CASH, REC] = ["Inventory cost flow", "Merchandising operations", "Cash and bank reconciliations", "Receivables"];
const found = (syllabus: string, ...files: F[]) => Object.fromEntries(examMap(input({ ...S(syllabus), index: index(files) })).topics.map((t) => [t.name, t.files.map((f) => f.title).sort()]));
/** Every file listed under a topic, as "topic: file". */
const listed = (syllabus: string, ...files: F[]) => Object.entries(found(syllabus, ...files)).flatMap(([t, fs]) => fs.map((f) => `${t}: ${f}`));
const ONCE = "Inventory cost flow is covered. Merchandising operations are covered. Cash and bank reconciliations are covered. Receivables are covered.";
const OFTEN = "Inventory cost flow decides profit. We compare each inventory cost flow. Merchandising operations buy goods. These merchandising operations sell them. Cash and bank reconciliations find errors. We do cash and bank reconciliations monthly. Receivables are owed to us. Receivables age. We write off receivables.";
const NOTES: F = {
  title: "Unit 2 Notes",
  text: "Inventory cost flow\nFIFO assumes the oldest inventory cost flows out first. Under LIFO the newest costs flow out.\n\nMerchandising operations\nA merchandiser buys goods. Merchandising operations record purchases and sales.\n\nCash and bank reconciliations\nA bank reconciliation compares the bank balance with the cash balance in the books.\n\nReceivables\nAccounts receivable are amounts owed. Receivables are reported net of the allowance.",
};

describe("point 7: no file is put under a topic it is not about", () => {
  it("real notes, a title that names the topic and a file of the chapter count", () => {
    expect(found(ACCT, NOTES)).toEqual({ [INV]: ["Unit 2 Notes"], [MER]: ["Unit 2 Notes"], [CASH]: ["Unit 2 Notes"], [REC]: ["Unit 2 Notes"] });
    expect(found(ACCT, { title: "Receivables Worksheet", text: "Problem 1. Compute the ending balance. Problem 2. Prepare the entry." })[REC]).toEqual(["Receivables Worksheet"]);
    const m = found("Exam 2 covers Chapter 5 (Elasticity) and Chapter 6 (Consumer Choice).", { title: "Chapter 4 Slides: Supply and Demand", text: "Later, in Chapter 5, we will see that elasticity measures how consumers respond. Consumer choice comes later too." }, { title: "Chapter 5 Slides", text: "Price elasticity of demand is the percent change in quantity over percent change in price." });
    expect(m).toEqual({ Elasticity: ["Chapter 5 Slides"], "Consumer Choice": [] });
  });
  it("lists and course pages, by their title, however often they say it", () => {
    for (const title of ["Course Schedule", "Class Calendar", "Course Outline", "Syllabus copy", "Semester Plan", "Course Overview", "ACCT 20353 Course Information", "Exam info", "Welcome", "Office Hours and Reminders", "Learning Objectives", "Unit Goals", "Topics by Week", "Accounting at a Glance"]) expect(listed(ACCT, { title, text: OFTEN }), title).toEqual([]);
  });
  it("three or more topics, none in more than one sentence", () => {
    for (const f of [
      { title: "Exam 2 Review Sheet", text: "Know these for the exam: inventory cost flow, cash and bank reconciliations, merchandising operations, receivables." },
      { title: "Important Dates Spring", text: "Feb 2 Inventory cost flow\nFeb 9 Merchandising operations\nFeb 16 Cash and bank reconciliations\nFeb 23 Receivables" },
      { title: "Handout 1", pdf: true, text: "Week 5: Inventory cost flow\fWeek 6: Merchandising operations\fWeek 7: Cash and bank reconciliations\fWeek 8: Receivables" },
      { title: "Glossary", text: "Bank reconciliation: see cash and bank reconciliations. FIFO: an inventory cost flow method. Merchandising operations: buying and selling goods. Receivables: money owed to the firm." },
      { title: "Lecture 1", text: ONCE },
    ])
      expect(listed(ACCT, f), f.title).toEqual([]);
  });
  it("one passing mention is not material", () => {
    for (const f of [
      { title: "Unit 2 Introduction", text: "Welcome to Unit 2. Unit 2 has two parts: merchandising operations and inventory cost flow. Read the chapters before class." },
      { title: "Lecture 3", text: "A few of you asked about receivables on the homework; see me after class. Also remember the quiz." },
      { title: "Exam 1 Answer Key", text: "1. B  2. C  3. A (inventory cost flow is not on this exam)  4. D" },
      { title: "Statement of Cash Flows Slides", text: "The statement of cash flows reports cash from operating activities. Banks lend cash to firms. Cash and cash equivalents are shown first." },
      { title: "Receivables Scan", text: "", status: "unreadable" as const },
    ])
      expect(listed(ACCT, f).filter((x) => !(f.status && x.startsWith(REC))), f.title).toEqual([]);
    expect(examMap(input({ ...S(ACCT), index: index([{ title: "Receivables Scan", text: "", status: "unreadable" }]) })).topics.every((t) => !t.covered)).toBe(true);
    expect(listed("Exam 2 covers memory, learning, and cognition.", { title: "Sensation and Perception Slides", text: "Learning goals for today: describe transduction and absolute thresholds. Sensation is detecting energy." }, { title: "Group Project Guide", text: "Each group keeps a shared memory stick. Good teams keep learning from each other." })).toEqual([]);
  });
  it("a one-word topic needs three sentences; twice is enough for a longer one", () => {
    const two = { title: "Lecture 4", text: "We looked at receivables today. The clerk records receivables." };
    expect(found(ACCT, two)[REC]).toEqual([]);
    expect(found(ACCT, { ...two, text: `${two.text} Old receivables are written off.` })[REC]).toEqual(["Lecture 4"]);
    expect(found(ACCT, { title: "Lecture 5", text: "We study inventory cost flow today. Each inventory cost flow gives another profit." })[INV]).toEqual(["Lecture 5"]);
  });
  it("the card says a topic was not found, not that there is nothing", () => {
    const card = fs.readFileSync(path.resolve(__dirname, "../src/renderer/kit/ExamMapCard.tsx"), "utf8");
    expect(card).toContain("Not found in your files");
    expect(card).not.toContain("Nothing in your files");
  });
});

// ---------- point 9 ----------
describe("point 9: a big class is still quick", () => {
  it("7 MB of words under 400 ms", () => {
    const page = (k: number) => `Slide ${k}. Inventory cost flow and merchandising operations with receivables and cash at the bank. ${"filler words go here about accounting things ".repeat(18)}`;
    const ix = index(Array.from({ length: 150 }, (_, n) => ({ title: `Deck ${n}`, pdf: true, text: Array.from({ length: 60 }, (_, k) => page(k)).join("\f") })));
    expect(ix.files.reduce((n, f) => n + f.pieces.reduce((s, p) => s + p.text.length, 0), 0)).toBeGreaterThan(7e6);
    const i = input({ ...S(ACCT), index: ix });
    // the fastest of three: the first may still be working the words out, and a busy machine only adds time
    let best = Infinity;
    for (let k = 0; k < 3 && best >= 400; k++) {
      const t = performance.now();
      examMap(i);
      best = Math.min(best, performance.now() - t);
    }
    expect(best).toBeLessThan(400);
  }, 120000);
});

// ---------- point 10 ----------
describe("point 10: a kept file with wrong shapes is dropped and made again, never a throw", () => {
  const PORTAL = "https://school.example.invalid/d2l/home";
  const K = { id: "acct1", name: "Fundamentals of Accounting", code: "ACCT 20353", subject: "business" as const, color: "#60a5fa" };
  const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a)) as Promise<any>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T17:00:00Z") });
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-r2-"));
    fs.writeFileSync(path.join(h.dir, "classes.json"), JSON.stringify({ classes: [K], active: K.id }));
    h.handlers.clear();
    vi.resetModules();
    const { registerKit } = await import("../src/main/kitipc");
    registerKit({ captureJpeg: async () => null, frontApp: async () => "", pressKeys: async () => {}, setOverlayFocusable: () => {} });
  });
  afterEach(() => vi.useRealTimers());

  it("whatever is in it", async () => {
    await call("kit:study-map-refresh", K.id, PORTAL);
    const folder = path.join(h.dir, "exam-map");
    const file = path.join(folder, "acct1.json");
    const good = JSON.parse(fs.readFileSync(file, "utf8"));
    const map = good.map;
    const junk: unknown[] = [
      "{ half a fi",
      null,
      [],
      7,
      {},
      { ...good, v: 9 },
      ...[5, "x", [], {}].flatMap((bad) => ["map", "said", "sources", "been", "site", "saidFor"].map((k) => ({ ...good, [k]: bad }))),
      { ...good, said: { skip: "abc" } },
      { ...good, said: { covers: 7, date: {}, exam: [] } },
      { ...good, said: { skip: [null, 4] } },
      { ...good, been: [null, 4, {}] },
      { ...good, sources: { calendar: "no", quizzes: 5, announcements: null, syllabus: {}, graded: "x" } },
      { ...good, sources: { calendar: [null, 5, { title: 4 }], quizzes: [null], announcements: [7], syllabus: "", graded: [null] } },
      ...[
        { topics: null },
        { topics: [null] },
        { exam: "x" },
        { exam: {} },
        { exam: { name: 4, date: 5, units: "x" } },
        { news: "x" },
        { news: [5] },
        { files: 5 },
        { hint: 5 },
        { hint: { quote: 7 } },
      ].map((part) => ({ ...good, map: { ...map, ...part } })),
    ];
    for (const bad of junk) {
      const text = typeof bad === "string" ? bad : JSON.stringify(bad);
      const what = text.slice(0, 200);
      for (const [ch, args] of [["kit:study-map", []], ["kit:study-map-say", [{ covers: "torts, contracts" }]], ["kit:study-map-refresh", [PORTAL]]] as const) {
        fs.writeFileSync(file, text);
        const r = await call(ch, K.id, ...args).catch((e: Error) => ({ threw: e.message }));
        expect(r.threw, `${ch} ${what}`).toBeUndefined();
        expect(r.ok, `${ch} ${what}`).toBe(true);
      }
      const r = await call("kit:study-map", K.id);
      expect(r.map?.exam?.name, what).toBe("Exam 2");
    }
  }, 60000);
});
