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

describe("a short-answer question set is problems by rule (Dec 10 bench: came back 'other' in 2 of 10 runs)", () => {
  it.each([
    ["Short Answer Questions", "Answer each question in 3-4 sentences: 1. What is groupthink? 2. Give an example of social loafing. 3. How can a leader reduce conflict?"],
    ["Chapter 5 Short Answer", "Answer each question below in a few sentences."],
    ["Chapter 3 Questions", "Answer in 2-3 sentences each: 1. What is social loafing? 2. Define cohesion. 3. Name one barrier to communication."],
    ["Week 4 Check", "1. What is groupthink? 2. Give an example of social loafing. 3. How can a leader reduce conflict? Answer each in 3-4 sentences."],
  ])("%s -> problems", (name, text) => expect(ruleSort(name, text)).toBe("problems"));
});

describe("a too-wide short-answer rule must not catch other kinds of work", () => {
  it("an essay prompt that lists numbered requirements stays writing", () => {
    expect(ruleSort("Assignment 6", "Write a 1000 word essay. 1. Include a thesis 2. Use 3 sources")).toBe("writing");
  });
  it("a reflection paper with guiding questions stays writing", () => {
    expect(ruleSort("Reflection Paper", "Guiding questions: 1. What surprised you? 2. How will it change your habits? 3. What will you do next?")).toBe("writing");
  });
  it("a discussion post with numbered prompts stays unclear", () => {
    expect(ruleSort("Week 6 Post", "Respond to the prompts: 1. What did you learn? 2. How does it apply to your life? Reply to two classmates.")).toBeNull();
  });
  it("a quiz or exam stays as it is today (unclear, never problems)", () => {
    expect(ruleSort("Quiz 3", "Answer each question in 3-4 sentences: 1. What is groupthink? 2. Define loafing.")).toBeNull();
    expect(ruleSort("Midterm Exam", "Answer the following questions: 1. What is groupthink? 2. Define loafing.")).toBeNull();
  });
});

describe("'N-M sentences' alone does not make work problems (verifier: rule too wide, these were null on main)", () => {
  it.each([
    ["Course Survey", "Please complete this end-of-term survey. Answer each survey item in a few sentences about your experience in the course, the pace, and the readings."],
    ["Describe Your Market", "Describe your target market in 3-4 sentences."],
    ["Elevator Pitch", "Describe your venture idea in 3-4 sentences and post it."],
    ["Business Plan Section 1", "Describe your product in 3 to 4 sentences. Say who it is for and what it costs."],
    ["Peer Review", "Give feedback in 3-4 sentences to your classmate's draft. Say one thing that works and one thing to improve."],
    ["Entrepreneurship Interview", "Interview an entrepreneur in your community, then answer in 3-4 sentences each: how did they start, what was hardest, and what would they do differently?"],
    ["Week 3 Check-in", "Write 5-7 sentences about your week and how your study habits are going."],
    ["Introduce Yourself", "Introduce yourself in 3-4 sentences: where you are from, your major, and one fun fact."],
    ["Why Your Major", "In 4 to 6 sentences, explain why you chose your major."],
    ["Self-Evaluation", "Evaluate your own effort this term in 3-4 sentences. Say what you did well and what you will change."],
  ])("%s is left unclear for the closer look, not problems", (name, text) => {
    expect(ruleSort(name, text)).not.toBe("problems");
    expect(ruleSort(name, text)).toBeNull();
  });
});

describe("review round 1: 'answer the question(s)' without a printed question set Milo can do is not problems", () => {
  it.each([
    ["Project Milestone 2", "Create a Tableau dashboard to answer the business question from Milestone 1. Submit a link."],
    ["Milestone 2", "Design a study to answer the research question. Submit the design as a PDF."],
    ["Lab 4", "Go to the lab, measure the pendulum period for five lengths, then answer the questions on the handout."],
    ["Week 3 Questions", "Log in to InQuizitive and answer the questions for chapter 3."],
    ["Program 2", "Write a Python program that reads sales.csv and prints the totals needed to answer the following questions."],
    ["Assignment 3", "Write five pages (1500 words, double spaced, APA) that answer the following questions about a leader in the news."],
    ["Team Charter", "With the team, meet and answer the following questions together: 1. When will we meet? 2. Who is the leader?"],
    ["Site Visit", "Visit a local hotel and answer the following questions about what was observed."],
    ["Chapter 6 Questions", "Answer the questions at the end of Chapter 6 in the textbook."],
  ])("%s is not problems", (name, text) => expect(ruleSort(name, text)).not.toBe("problems"));
});

describe("review round 1: work that needs the student's own life is not problems (Milo must never invent it)", () => {
  it.each([
    ["Chapter 6 Short Answer", "Answer each question in 3-4 sentences. Your answers should draw on personal experience. 1. Describe a time a team let someone down. 2. What was learned from it?"],
    ["Chapter 6 Short Answer", "Answer each question. 1. What is your work experience so far? 2. What is your work style?"],
    ["Chapter 6 Short Answer", "Answer each question. 1. What is groupthink? 2. Provide a personal example of social loafing."],
    ["Short Answer Responses", "Ask three family members about their jobs and answer the questions."],
  ])("%s / %s is not problems", (name, text) => expect(ruleSort(name, text)).not.toBe("problems"));
});

describe("review round 1: graded or timed work with a neutral name is not problems", () => {
  it.each([
    ["Unit 2 Assessment", "This is a closed-book, timed assessment worth 20% of the course grade. Answer all questions without notes or outside help."],
    ["Assessment 2", "Answer all questions. Time limit: 60 minutes. One attempt."],
    ["Short Answer Practice", "Proctored via Respondus LockDown Browser. Answer each question: 1. What is a ledger? 2. What is a journal?"],
  ])("%s is not problems", (name, text) => expect(ruleSort(name, text)).not.toBe("problems"));
});

describe("review round 1: a name with no instructions has no questions to answer", () => {
  it("'Short Answer' with empty text is not problems", () => {
    expect(ruleSort("Short Answer", "")).not.toBe("problems");
  });
});

describe("review round 1: a printed, doable question set stays problems by rule", () => {
  it.each([
    ["Short Answer Questions", "Assignment: Short Answer Questions\nCourse: Organizational Behavior\nDue: Friday 11:59 PM\nPoints: 20\n\nAnswer each question in 3-4 sentences: 1. What is groupthink? 2. Give an example of social loafing from the chapter. 3. How can a leader reduce conflict?"],
    ["Chapter 7 Questions", "Answer the following questions. 1. What is a bank reconciliation? 2. Why are cash controls needed? 3. What is petty cash?"],
  ])("%s -> problems", (name, text) => expect(ruleSort(name, text)).toBe("problems"));
});
