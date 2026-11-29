import { describe, it, expect, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { sortedFrom } from "../src/main/assignmentWork";

describe("what kind of work it is", () => {
  it("D2L quizzes and discussions are known without asking", () => {
    expect(sortedFrom({ kind: "quiz", name: "Quiz 5" }, { type: "writing" }).type).toBe("quiz");
    expect(sortedFrom({ kind: "discussion", name: "Week 13" }, null).type).toBe("discussion");
  });
  it("an assignment takes the sorter's answer, cleaned", () => {
    const s = sortedFrom({ kind: "assignment", name: "Journaling/Research Assignment" }, { type: "writing", topic: "journal", words: 1200.4, style: "APA", kind: "report", sources: true });
    expect(s).toMatchObject({ type: "writing", words: 1200, style: "APA", kind: "report", sources: true });
  });
  it("garbage = 'other' with safe defaults (never a crash or a wrong tool)", () => {
    const s = sortedFrom({ kind: "assignment", name: "X" }, { type: "hack", words: -5, style: "IEEE" });
    expect(s).toMatchObject({ type: "other", words: 800, style: "MLA", kind: "paper" });
    expect(sortedFrom({ kind: "assignment", name: "X" }, null).type).toBe("other");
  });
});

import { OUTSIDE_SITE } from "../src/main/assignmentWork";
describe("homework on a publisher's site", () => {
  it.each(["Complete Homework 9 in MyLab Statistics", "Mastering Biology Ch 5", "Do the SmartBook in Connect", "WebAssign set 3", "ALEKS objective 4"])("outside: %s", (t) => expect(OUTSIDE_SITE.test(t)).toBe(true));
  it.each(["Problem Set 7: chapter 7 problems 1-12", "Write a 500 word reflection", "Connect the concepts to your own experience"])("not outside: %s", (t) => expect(OUTSIDE_SITE.test(t)).toBe(false));
});

import { ruleSort } from "../src/main/assignmentWork";
describe("sure cases are decided by rules, not a flaky AI answer", () => {
  it.each([
    ["Journaling/Research Assignment", "Complete the journaling and research assignment as described in the syllabus.", "writing"],
    ["Reflection 3", "", "writing"],
    ["Persuasive Essay", "", "writing"],
    ["Lab Report 4", "", "writing"],
    ["Week 5", "Write a 500-word response paper on the reading.", "writing"],
    ["Problem Set 7", "", "problems"],
    ["Homework 5", "Answer questions 1-6. Show your work.", "problems"],
    ["Group Presentation", "Prepare slides for a 10-minute presentation.", "other"],
    ["Homework 9", "Complete it in MyLab Statistics.", "other"],
  ])("%s -> %s", (name, text, want) => expect(ruleSort(name, text)).toBe(want));
  it("unclear stays for a closer look", () => expect(ruleSort("Assignment 3", "Upload your work here.")).toBeNull());
});

describe("a publisher's name is not an outside homework site (Nov 29 bench)", () => {
  it("a journal whose syllabus lists Cengage and Pearson textbooks is writing", () => {
    expect(ruleSort("Journaling/Research Assignment", "Required texts: Nelson & Quick, ORGB (6th ed.). Cengage. Robbins, Organizational Behavior. Pearson. Write six entries...")).toBe("writing");
  });
  it("'achieve' as a word is not Macmillan Achieve", () => {
    expect(ruleSort("Reflection 2", "Reflect on how you will achieve your goals this semester in 500 words.")).toBe("writing");
  });
  it("real platforms are still caught", () => {
    expect(ruleSort("MyLab Homework 9", "")).toBe("other");
    expect(ruleSort("Chapter 4 problems", "Complete the problems in MindTap by Friday.")).toBe("other");
    expect(ruleSort("Homework 3", "Do it in Pearson MyLab Statistics.")).toBe("other");
    expect(ruleSort("Week 5", "Complete the Achieve homework for chapter 5.")).toBe("other");
  });
});
