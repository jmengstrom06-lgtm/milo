// Dec 11 (Jake: "sure cases only" + "ask the AI twice", built to stay away from future issues):
// 1. a short-answer set is "problems" by rule only when it is beyond doubt
// 2. the AI never decides on one answer: two at once, a stronger tie-breaker when they differ
// 3. whatever the sort, a worksheet never gets a made-up personal answer: a highlighted spot instead
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
import { callClaude, callTool } from "../src/main/brain";
import { aiSort, markerRequests, personalQuestions, printedQuestions, ruleSort, solveText, sortAssignment, spotCount, unmarked } from "../src/main/assignmentWork";
import type { OpenedAssignment } from "../src/main/assignmentOpen";

const A = (name: string, text: string) => ({ kind: "assignment", course: { name: "MANA 30653", short: "MANA" }, name, due: null, url: "", text: `Assignment: ${name}\n\n${text}` }) as unknown as OpenedAssignment;

describe("1. short-answer sets: by rule only when beyond doubt", () => {
  it("the Dec 10 bench case is problems by rule (it came back 'other' in 2 of 10 runs)", () => {
    const a = A("Short Answer Questions", "Answer each question in 3-4 sentences: 1. What is groupthink? 2. Give an example of social loafing. 3. How can a leader reduce conflict?");
    expect(ruleSort(a.name, a.text)).toBe("problems");
  });
  it("printed questions on separate lines count too", () => {
    expect(printedQuestions("Directions: answer below.\n1) Define opportunity cost.\n2) Why do firms specialize?\n3) Explain comparative advantage.")).toBe(true);
  });
  // the three rounds of leaks the agent team found are all left to the AI (asked twice), not guessed by a word list
  for (const [name, text] of [
    ["Peer Review", "Answer the following questions: 1. What did your partner do well? 2. What could they improve?"],
    ["Week 3 Questions", "1. What is groupthink? 2. Give an example of social loafing."],
    ["Article Response", "Read the HBR article, then answer: 1. What is the author's main claim? 2. Do you agree?"],
    ["Self-Introduction", "1. What is your major? 2. Why did you choose TCU?"],
  ] as const) {
    it(`not named short answer, so the AI decides: ${name}`, () => expect(ruleSort(name, `Assignment: ${name}\n\n${text}`)).toBeNull());
  }
  it("named short answer but with a word count is a written piece: the AI decides", () => {
    expect(ruleSort("Short Answer Set 2", "Write 500 words total. 1. What did you learn? 2. How will you use it?")).toBeNull();
  });
  it("named short answer but no questions printed (they're in the textbook): the AI decides", () => {
    expect(ruleSort("Short Answer 4", "Answer the end-of-chapter questions in complete sentences.")).toBeNull();
  });
  // Dec 11 review: none of these are beyond doubt, so the AI (asked twice) decides
  for (const [name, text] of [
    ["Midterm Exam: Short Answer", "Closed book. 1. What is groupthink? 2. Explain social loafing."],
    ["Short Answer Take-Home Final", "Individual, graded work. 1. Define elasticity. 2. Explain GDP."],
    ["Short Answer Check-in", "Rules: 1. Do not use your notes. 2. Do your own work. 3. Submit by Friday."],
    ["Short Answer Questions", "1. What is X? 2. Why does Y happen? Record a video of your answers."],
    ["Short Answer Peer Review", "1. What did your partner do well? 2. What could they improve?"],
    ["Short Answer Prep", "1. What is your presentation topic? 2. Who is in your group?"],
    ["Short Answer Set", "Each answer should be 1-2 pages. 1. What is X? 2. Why Y?"],
    ["Short Answer Set", "Your answers should total 3 pages. 1. What is X? 2. Why Y?"],
    ["Short Answer Set", "Write 150+ words each. 1. What is X? 2. Why Y?"],
    ["Short Answer: Getting to Know You", "1. What is your major? 2. Why did you choose TCU?"],
  ] as const) {
    it(`not beyond doubt, the AI decides: ${name} / ${text.slice(0, 40)}`, () => expect(ruleSort(name, `Assignment: ${name}\n\n${text}`)).toBeNull());
  }
  it("only items 1 AND 2 as questions: a numbered list of facts is not a question set", () => {
    expect(printedQuestions("1. Chapter 4 covers demand. 2. Chapter 5 covers supply.")).toBe(false);
  });
});

const tool = vi.mocked(callTool);
const said = (type: string) => ({ ok: true, data: { type, topic: "t", words: 0, style: "none", kind: "paper", sources: false, why: type } });
function answers(...xs: (string | null)[]) {
  tool.mockReset();
  for (const x of xs) tool.mockImplementationOnce((async () => (x ? said(x) : { ok: false, text: "down" })) as never);
}
const models = () => tool.mock.calls.map((c) => (c[0] as { model: string }).model);

describe("2. the AI never decides on one answer", () => {
  const a = A("Week 6", "Do the following for Monday.");
  beforeEach(() => tool.mockReset());
  it("two fast answers at once; when they agree that's the answer (no third call)", async () => {
    answers("problems", "problems");
    expect((await aiSort(a)).type).toBe("problems");
    expect(models()).toEqual(["fast", "fast"]);
  });
  it("one flaky 'other' is outvoted: the stronger model breaks the tie", async () => {
    answers("problems", "other", "problems");
    expect((await aiSort(a)).type).toBe("problems");
    expect(models()).toEqual(["fast", "fast", "smart"]);
  });
  it("all three differ: the stronger model's answer", async () => {
    answers("problems", "other", "writing");
    expect((await aiSort(a)).type).toBe("writing");
  });
  it("one fast answer missing: never trusted alone, the tie-breaker is asked", async () => {
    answers(null, "other", "problems");
    expect((await aiSort(a)).type).toBe("problems");
    expect(models()).toEqual(["fast", "fast", "smart"]);
  });
  it("nobody answers: written work (as before)", async () => {
    answers(null, null, null);
    expect((await aiSort(a)).type).toBe("writing");
  });
  it("a made-up type from the AI counts as no answer", async () => {
    answers("essay", "problems", "problems");
    expect((await aiSort(a)).type).toBe("problems");
  });
  it("sure cases still skip the AI entirely", async () => {
    answers();
    expect((await sortAssignment(A("Short Answer Questions", "1. What is groupthink? 2. Give an example of social loafing."))).type).toBe("problems");
    expect(tool).not.toHaveBeenCalled();
  });
});

const claude = vi.mocked(callClaude);
const writes = (...bodies: string[]) => {
  claude.mockReset();
  for (const b of bodies) claude.mockImplementationOnce((async () => ({ ok: true, data: [{ type: "text", text: b }] })) as never);
};
const sent = (i: number) => JSON.stringify(claude.mock.calls[i]?.[0]);

describe("3. never a made-up personal answer on a worksheet", () => {
  const SET = "1. What is groupthink?\n2. Describe a time you worked on a team that struggled.\n3. How can a leader reduce conflict?";
  it("finds the questions about the student's own life", () => {
    expect(personalQuestions(SET)).toEqual([2]);
    expect(personalQuestions("1. What is your major and why? 2. Define elasticity. 3. Tell us about yourself.")).toEqual([1, 3]);
    expect(personalQuestions("1. What is groupthink? 2. How does your textbook define it?")).toEqual([]);
  });
  it("schoolwork that only says 'your' is NOT personal (Dec 11 review: these left blanks on real questions)", () => {
    for (const q of [
      "1. What is your major finding? 2. List your major takeaways.",
      "1. Calculate a time when the ball hits the ground.",
      "1. State your values for x and y.",
      "1. Describe a time series model.",
      "1. Your job is to compute the NPV.",
      "1. What is your background assumption?",
      "1. How do your parents' genes determine blood type?",
      "1. In your own words, define opportunity cost. 2. Show your answer to two decimals.",
    ]) expect(personalQuestions(q), q).toEqual([]);
  });
  it("questions about the student, in many wordings and numberings, are personal", () => {
    expect(personalQuestions("1. Why did you choose TCU? 2. What do you hope to learn? 3. How do you feel about group work?")).toEqual([1, 2, 3]);
    expect(personalQuestions("Q1. Describe a time you failed. (2) Tell us about yourself. Q3: Define GDP.")).toEqual([1, 2]);
    expect(personalQuestions("1. What is your major? 2. Have you ever led a team?")).toEqual([1, 2]);
  });
  it("the spot is checked per question, not by counting spots", () => {
    const body = "1. I am a finance major because my dad works at a bank.\n2. [YOUR EXAMPLE: not sure]\n3. [ADD: the table]";
    expect(unmarked(body, [1, 3])).toEqual([1]);
    expect(unmarked("1. [YOUR EXAMPLE: your major]\n2. GDP is...", [1])).toEqual([]);
  });
  it("the rule is always in the writer's instructions, and the personal numbers are named", async () => {
    writes("1. Groupthink is...\n2. [YOUR EXAMPLE: a team you were on that struggled, and what happened]\n3. A leader can...");
    const r = await solveText({ text: SET });
    expect(sent(0)).toMatch(/NEVER invent anything about the student/);
    expect(sent(0)).toMatch(/Question 2 asks about the student's own life/);
    expect(r.ok && r.spots).toBe(1);
    expect(claude).toHaveBeenCalledTimes(1);
  });
  it("answered anyway: asked once more, and the version with the spot is kept", async () => {
    writes("1. Groupthink is...\n2. Last semester my group in MANA 3001 fell apart...\n3. A leader can...", "1. Groupthink is...\n2. [YOUR EXAMPLE: your own team story]\n3. A leader can...");
    const r = await solveText({ text: SET });
    expect(claude).toHaveBeenCalledTimes(2);
    expect(r.ok && r.body).toMatch(/\[YOUR EXAMPLE: your own team story\]/);
    expect(r.ok && r.body).not.toMatch(/fell apart/);
  });
  it("answered twice: kept, but a highlighted note at the top says to replace it (never handed over unmarked)", async () => {
    writes("2. Last semester my group fell apart...", "2. My summer job team argued...");
    const r = await solveText({ text: SET });
    expect(r.ok && r.body).toMatch(/^\[CHECK: question 2 asks about you\./);
    expect(r.ok && r.spots).toBe(1);
  });
  it("two spots but question 1 still made up: asked again (the old count check missed this)", async () => {
    writes("1. I'm a finance major because my dad...\n2. GDP is...\n3. [YOUR EXAMPLE: your goal]\n4. [ADD: the chart]", "1. [YOUR EXAMPLE: your major and why]\n2. GDP is...\n3. [YOUR EXAMPLE: your goal]\n4. [ADD: the chart]");
    const r = await solveText({ text: "1. What is your major? 2. Define GDP. 3. What are your career goals? 4. Read the chart." });
    expect(claude).toHaveBeenCalledTimes(2);
    expect(r.ok && r.body).not.toMatch(/my dad/);
  });
  it("a second try that drops a question is not kept; the note names only the question still made up", async () => {
    writes("1. My major is finance.\n2. GDP is...\n3. [YOUR EXAMPLE: your goal]", "1. [YOUR EXAMPLE: your major]\n3. [YOUR EXAMPLE: your goal]");
    const r = await solveText({ text: "1. What is your major? 2. Define GDP. 3. What are your career goals?" });
    expect(r.ok && r.body).toMatch(/GDP is/);
    expect(r.ok && r.body).toMatch(/^\[CHECK: question 1 asks about you\./);
  });
  it("missing material is a marked spot too ([ADD: ...]), so the student is told", async () => {
    writes("1. [ADD: the assigned article]\n2. Social loafing is...");
    await solveText({ text: "1. What is the author's main claim? 2. Define social loafing." });
    expect(sent(0)).toMatch(/\[ADD: \.\.\.\]/);
    expect(spotCount("1. [ADD: the assigned article]")).toBe(1);
  });
  it("Windows line ends are cleaned so the highlight lines up in the doc", async () => {
    writes("1. A\r\n2. [YOUR EXAMPLE: you]\r\n");
    const r = await solveText({ text: "1. Define X. 2. Tell us about yourself." });
    expect(r.ok && r.body).not.toMatch(/\r/);
  });
  it("no personal questions: one call, nothing added", async () => {
    writes("1. Groupthink is...\n2. Social loafing is...");
    const r = await solveText({ text: "1. What is groupthink? 2. Give an example of social loafing." });
    expect(claude).toHaveBeenCalledTimes(1);
    expect(r.ok && r.body).toBe("1. Groupthink is...\n2. Social loafing is...");
    expect(sent(0)).not.toMatch(/asks about the student's own life/);
  });
});

describe("the spots are yellow in the doc", () => {
  it("each [YOUR EXAMPLE: ...] / [CHECK: ...] gets a highlight over exactly its characters", () => {
    const text = "Title\n\n2. [YOUR EXAMPLE: your story] and [CHECK: this]";
    const reqs = markerRequests(text, 1) as { updateTextStyle: { range: { startIndex: number; endIndex: number } } }[];
    expect(reqs).toHaveLength(2);
    const r0 = reqs[0].updateTextStyle.range;
    expect(text.slice(r0.startIndex - 1, r0.endIndex - 1)).toBe("[YOUR EXAMPLE: your story]");
    expect(spotCount(text)).toBe(2);
  });
});
