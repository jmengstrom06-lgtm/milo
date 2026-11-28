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
