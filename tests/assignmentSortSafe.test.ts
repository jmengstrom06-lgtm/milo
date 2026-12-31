// Dec 11 (Jake: "sure cases only" + "ask the AI twice", built to stay away from future issues):
// 1. a short-answer set is "problems" by rule only when it is beyond doubt
// 2. the AI never decides on one answer: two at once, a stronger tie-breaker when they differ
// 3. whatever the sort, a worksheet never hands over a made-up personal answer unmarked. Two review rounds showed word
//    lists can't tell personal questions from schoolwork, so an AI checks the ANSWERS after writing (any wording, any
//    numbering) and each made-up sentence stays in place inside a yellow [CHECK: ...].
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/gateway", () => ({ models: { fast: () => "fast", smart: () => "smart" } }));
vi.mock("../src/main/brain", () => ({ callClaude: vi.fn(), callTool: vi.fn(), persona: () => "You are Milo." }));
vi.mock("../src/main/google", () => ({ docsCreate: vi.fn(async () => ({ id: "doc1", url: "https://docs/doc1" })), docsBatch: vi.fn(async () => {}) }));
vi.mock("../src/main/d2l", () => ({ fileBase64: vi.fn() }));
import { callClaude, callTool } from "../src/main/brain";
import { fileBase64 } from "../src/main/d2l";
import { docsBatch } from "../src/main/google";
import { aiSort, answeredCount, MADE_UP_CHECK, markerRequests, markMadeUp, needsPersonalCheck, printedQuestions, ruleSort, solveText, solveToDoc, sortAssignment, speaksAsStudent, spotCount } from "../src/main/assignmentWork";
import type { OpenedAssignment } from "../src/main/assignmentOpen";

const A = (name: string, text: string) => ({ kind: "assignment", course: { name: "MANA 30653", short: "MANA" }, name, due: null, url: "", pdfs: [], text: `Assignment: ${name}\n\n${text}` }) as unknown as OpenedAssignment;

describe("1. short-answer sets: by rule only when beyond doubt", () => {
  it("the Dec 10 bench case is problems by rule (it came back 'other' in 2 of 10 runs)", () => {
    const a = A("Short Answer Questions", "Answer each question in 3-4 sentences: 1. What is groupthink? 2. Give an example of social loafing. 3. How can a leader reduce conflict?");
    expect(ruleSort(a.name, a.text)).toBe("problems");
  });
  it("also on a real D2L page shape, and with how-to-answer words", () => {
    expect(ruleSort("Short Answer Questions", "Assignment: Short Answer Questions (MANA 30653)\nDue: Dec 12\nInstructions: Answer in your own words; use your textbook.\n1) Define opportunity cost.\n2) Why do firms specialize?")).toBe("problems");
  });
  it("printed questions on separate lines count too", () => {
    expect(printedQuestions("Directions: answer below.\n1) Define opportunity cost.\n2) Why do firms specialize?\n3) Explain comparative advantage.")).toBe(true);
  });
  it("only items 1 AND 2 as questions: a list of facts or rules is not a question set", () => {
    expect(printedQuestions("1. Chapter 4 covers demand. 2. Chapter 5 covers supply.")).toBe(false);
    expect(printedQuestions("Rules: 1. Do not use your notes. 2. Do your own work.")).toBe(false);
  });
  // none of these are beyond doubt: the AI (asked twice) decides. Leaving a case to the AI only costs a call.
  for (const [name, text] of [
    ["Peer Review", "Answer the following questions: 1. What did your partner do well? 2. What could they improve?"],
    ["Week 3 Questions", "1. What is groupthink? 2. Give an example of social loafing."],
    ["Self-Introduction", "1. What is your major? 2. Why did you choose TCU?"],
    ["Short Answer Set 2", "Write 500 words total. 1. What did you learn? 2. How will you use it?"],
    ["Short Answer 4", "Answer the end-of-chapter questions in complete sentences."],
    ["Midterm Exam: Short Answer", "Closed book. 1. What is groupthink? 2. Explain social loafing."],
    ["Short Answer Take-Home Final", "Individual, graded work. 1. Define elasticity. 2. Explain GDP."],
    ["Short Answer Check-in", "Rules: 1. Do not use your notes. 2. Do your own work. 3. Submit by Friday."],
    ["Short Answer Questions", "1. What is X? 2. Why does Y happen? Record a video of your answers."],
    ["Short Answer Peer Review", "1. What did your partner do well? 2. What could they improve?"],
    ["Short Answer Prep", "1. What is your presentation topic? 2. Who is in your group?"],
    ["Short Answer Set", "Each answer should be 1-2 pages. 1. What is X? 2. Why Y?"],
    ["Short Answer Set", "Write 150+ words each. 1. What is X? 2. Why Y?"],
    ["Short Answer: Getting to Know You", "1. What is your major? 2. Why did you choose TCU?"],
    ["Short Answer Questions", "1. What is your favorite leadership theory and why? 2. Describe your leadership style."],
    ["Short Answer Questions", "Post your answers to the discussion board and reply to two others. 1. What is groupthink? 2. Explain social loafing."],
    ["Short Answer Questions", "Handwrite your answers and bring them to class. 1. What is X? 2. Why Y?"],
    ["Short Answer Questions", "Complete in Connect. 1. What is X? 2. Why Y?"],
    ["Short Answer Questions", "Interview a manager and answer. 1. Describe their leadership style. 2. Explain what you learned."],
  ] as const) {
    it(`not beyond doubt, the AI decides: ${name} / ${text.slice(0, 44)}`, () => expect(ruleSort(name, `Assignment: ${name}\n\n${text}`)).toBeNull());
  }
});

const tool = vi.mocked(callTool);
const said = (type: string) => ({ ok: true, data: { type, topic: "t", words: 0, style: "none", kind: "paper", sources: false, why: type } });
function answers(...xs: (string | null)[]) {
  tool.mockReset();
  for (const x of xs) tool.mockImplementationOnce((async () => (x ? said(x) : { ok: false, text: "down" })) as never);
}
const models = () => tool.mock.calls.map((c) => (c[0] as { model: string }).model);

describe("2. the AI never decides on one answer, and never on a disagreement", () => {
  const a = A("Week 6", "Do the following for Monday.");
  beforeEach(() => tool.mockReset());
  it("two fast answers at once; when they agree that's the answer (no third call)", async () => {
    answers("problems", "problems");
    expect((await aiSort(a)).type).toBe("problems");
    expect(models()).toEqual(["fast", "fast"]);
  });
  // Jake's rule, Dec 19: act only when both agree, otherwise ask the student (more in tests/assignmentSortAsk.test.ts).
  // The old "stronger model breaks the tie" and "nobody answers: written work" tests were changed on purpose for it.
  it("the two disagree: no tie-breaker call, the student is asked", async () => {
    answers("problems", "other");
    const s = await aiSort(a);
    expect(s.ask).toEqual(["problems", "other"]);
    expect(models()).toEqual(["fast", "fast"]);
  });
  it("all three differ is gone: there is no third answer, only a question for the student", async () => {
    answers("problems", "other", "writing");
    expect((await aiSort(a)).ask).toEqual(["problems", "other"]);
    expect(tool).toHaveBeenCalledTimes(2);
  });
  it("one fast answer missing: not trusted alone, the student is asked (no tie-breaker)", async () => {
    answers(null, "other");
    const s = await aiSort(a);
    expect(s.ask).toEqual(["other", "writing"]);
    expect(models()).toEqual(["fast", "fast"]);
  });
  it("nobody answers: the student is asked, never silently written work", async () => {
    answers(null, null, null);
    const s = await aiSort(a);
    expect(s.ask).toEqual(["writing", "problems"]);
    expect(tool).toHaveBeenCalledTimes(2);
  });
  it("a made-up type from the AI counts as no answer", async () => {
    answers("essay", "problems");
    expect((await aiSort(a)).ask).toEqual(["problems", "writing"]);
  });
  it("sure cases still skip the AI entirely", async () => {
    answers();
    expect((await sortAssignment(A("Short Answer Questions", "1. What is groupthink? 2. Give an example of social loafing."))).type).toBe("problems");
    expect(tool).not.toHaveBeenCalled();
  });
});

const claude = vi.mocked(callClaude);
const writes = (body: string) => {
  claude.mockReset();
  claude.mockImplementationOnce((async () => ({ ok: true, data: [{ type: "text", text: body }] })) as never);
};
/** What the after-writing check says: the sentences it copied out, or null = down. */
const checks = (...xs: (string[] | null)[]) => {
  tool.mockReset();
  for (const x of xs) tool.mockImplementationOnce((async () => (x ? { ok: true, data: { sentences: x } } : { ok: false, text: "down" })) as never);
};
const SET = "1. What is groupthink?\n2. Describe a time you worked on a team that struggled.\n3. How can a leader reduce conflict?";

describe("3. never a made-up personal answer handed over unmarked", () => {
  it("the writer is told: never invent the student, leave a spot; missing material is an [ADD: ...] spot", async () => {
    writes("1. Groupthink is...\n2. [YOUR EXAMPLE: a team you were on that struggled]\n3. A leader can...");
    checks([]);
    const r = await solveText({ text: SET });
    const sent = JSON.stringify(claude.mock.calls[0][0]);
    expect(sent).toMatch(/NEVER invent anything about the student/);
    expect(sent).toMatch(/\[ADD: \.\.\.\]/);
    expect(r.ok && r.spots).toBe(1);
    expect(tool).toHaveBeenCalledTimes(1); // question 2 talks to the student, so the answers are checked (found nothing)
    expect(r.ok && r.body).toBe("1. Groupthink is...\n2. [YOUR EXAMPLE: a team you were on that struggled]\n3. A leader can...");
  });
  it("a made-up story, in any numbering, is found by the check and highlighted where it is", async () => {
    const story = "Last semester my team in MANA 3001 fell apart because nobody would speak up.";
    writes(`**1.** Groupthink is when a group values agreement over good decisions.\n\n**2.** ${story}\n\n**3.** A leader can invite dissent.`);
    checks([story]);
    const r = await solveText({ text: SET });
    expect(r.ok && r.body).toContain(`${MADE_UP_CHECK}${story}]`);
    expect(r.ok && r.spots).toBe(1);
    expect(r.ok && r.body).toMatch(/Groupthink is when a group/); // the rest is untouched
  });
  it("no first person and questions not about the student: no extra check at all", async () => {
    writes("1. GDP is total output.\n2. Inflation is a rise in prices.");
    checks();
    await solveText({ text: "1. Define GDP. 2. Define inflation." });
    expect(tool).not.toHaveBeenCalled();
  });
  it("schoolwork that says 'you' is not touched when the check finds nothing (no blanks on real questions)", async () => {
    const body = "1. You would use a paired t-test when the same subjects are measured twice.\n2. I would reject the null hypothesis when p < 0.05.";
    writes(body);
    checks([]);
    const r = await solveText({ text: "1. Describe a time when you would use a paired t-test. 2. Describe a situation in which you would reject the null." });
    expect(r.ok && r.body).toBe(body);
    expect(r.ok && r.spots).toBe(0);
  });
  it("the check is down twice: a note at the top, never unmarked", async () => {
    writes("1. My summer job taught me teamwork.");
    checks(null, null);
    const r = await solveText({ text: "1. Describe your experience working in teams." });
    expect(r.ok && r.body).toMatch(/^\[CHECK: Milo couldn't double-check this\./);
    expect(tool).toHaveBeenCalledTimes(2);
  });
  it("the check is down once: asked again, and that answer is used", async () => {
    writes("1. My summer job taught me teamwork.");
    checks(null, ["My summer job taught me teamwork."]);
    const r = await solveText({ text: "1. Describe your experience working in teams." });
    expect(r.ok && r.body).toBe(`1. ${MADE_UP_CHECK}My summer job taught me teamwork.]`);
  });
  it("Windows line ends are cleaned so the highlight lines up in the doc", async () => {
    writes("1. A\r\n2. [YOUR EXAMPLE: you]\r\n");
    checks([]);
    const r = await solveText({ text: "1. Define X. 2. Tell us about yourself." });
    expect(r.ok && r.body).not.toMatch(/\r/);
  });
});

describe("3b. review round 3: no way around the check", () => {
  it("capital My / We / Our start the check (they skipped it before)", () => {
    for (const t of ["2. My team in MANA 3001 fell apart last fall.", "2. Our group missed two deadlines.", "2. We fell behind when two members stopped responding.", "2. My biggest strength is communication."]) expect(speaksAsStudent(t), t).toBe(true);
    expect(speaksAsStudent("1. US GDP grew 2% in 2025.")).toBe(false);
  });
  it("questions that talk to the student start the check even when the answer has no 'I'", () => {
    expect(needsPersonalCheck("1. Describe your experience working in teams.", "1. As a finance major at TCU, the most relevant example is a group project.")).toBe(true);
    expect(needsPersonalCheck("1. Define GDP. Answer in your own words.", "1. GDP is total output.")).toBe(false);
  });
  it("found but quoted differently: still placed (curly quotes, numbering, line breaks, '...')", () => {
    const body = "1. GDP is output.\n**2.** I didn\u2019t speak up when my team\nfell apart last fall.\n3. Leaders invite dissent.";
    for (const q of ["I didn't speak up when my team fell apart last fall.", "2. I didn't speak up when my team fell apart last fall.", "I didn't speak up when my team fell apart..."]) {
      const m = markMadeUp(body, [q]);
      expect(m.marked, q).toBe(1);
      expect(m.missed).toEqual([]);
      expect(m.body).toContain(MADE_UP_CHECK);
      expect(m.body).toMatch(/1\. GDP is output\.\n\*\*2\.\*\* \[CHECK: /);
    }
  });
  it("its own brackets, an unclosed '[' earlier, every copy, and short ones", () => {
    const m = markMadeUp("1. f is increasing on [0, 5).\n2. Last year I led [company name] through a merger.\n3. I am 20.\n4. I am 20.", ["Last year I led [company name] through a merger.", "I am 20."]);
    expect(m.marked).toBe(3);
    expect(m.body).toContain(`${MADE_UP_CHECK}Last year I led (company name) through a merger.]`);
    expect(m.body).toContain("1. f is increasing on [0, 5).");
    expect(spotCount(m.body)).toBe(3);
  });
  it("found but can't be placed anywhere: a note at the top, never unmarked", async () => {
    writes("1. I grew up in Dallas.");
    checks(["I was raised in Houston by my grandparents."]);
    const r = await solveText({ text: "1. Where did you grow up?" });
    expect(r.ok && r.body).toMatch(/^\[CHECK: Milo may have written something about you/);
  });
  it("a check that doesn't return a list counts as down (asked again, then a note)", async () => {
    writes("1. My major is finance.");
    tool.mockReset();
    tool.mockImplementation((async () => ({ ok: true, data: { sentences: "My major is finance." } })) as never);
    const r = await solveText({ text: "1. What is your major?" });
    expect(tool).toHaveBeenCalledTimes(2);
    expect(r.ok && r.body).toMatch(/^\[CHECK: Milo couldn't double-check this\./);
    tool.mockReset();
  });
  it("long work is checked to the end, in pieces", async () => {
    const long = Array.from({ length: 30 }, (_, i) => `${i + 1}. ${"The answer works the problem step by step with units. ".repeat(9)}`).join("\n") + "\n31. I grew up in Plano and my father owns a bakery.";
    expect(long.length).toBeGreaterThan(12000);
    writes(long);
    tool.mockReset();
    tool.mockImplementation((async (req: { messages: { content: string }[] }) => ({ ok: true, data: { sentences: req.messages[0].content.includes("Plano") ? ["I grew up in Plano and my father owns a bakery."] : [] } })) as never);
    const r = await solveText({ text: "1. ... 31. Tell us about yourself." });
    expect(tool.mock.calls.length).toBeGreaterThan(1);
    expect(r.ok && r.body).toContain(`${MADE_UP_CHECK}I grew up in Plano and my father owns a bakery.]`);
    tool.mockReset();
  });
  it("markdown numbering counts as answered", () => expect(answeredCount("**1.** A\n**2.** B\n**3.** C")).toBe(3));
});

describe("marking what the check copied out (pure)", () => {
  it("only exact sentences that are really there and not already in a spot", () => {
    const body = "1. I led my high school robotics team.\n2. [YOUR EXAMPLE: I led a team]\n3. Leaders reduce conflict.";
    const m = markMadeUp(body, ["I led my high school robotics team.", "I led a team", "Something it never said at all.", "short"]);
    expect(m.marked).toBe(1);
    expect(m.missed).toEqual(["Something it never said at all."]); // ("I led a team" is already in a spot: fine)
    expect(m.body).toBe(`1. ${MADE_UP_CHECK}I led my high school robotics team.]\n2. [YOUR EXAMPLE: I led a team]\n3. Leaders reduce conflict.`);
  });
  it("first person only counts outside spots", () => {
    expect(speaksAsStudent("1. [YOUR EXAMPLE: what I did] 2. GDP is output.")).toBe(false);
    expect(speaksAsStudent("1. In my experience, teams fail.")).toBe(true);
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
  it("the pages of its PDFs are known before the big job begins; one that can't be opened: nobody knows", async () => {
    const d = await PDFDocument.create();
    for (let i = 0; i < 3; i++) d.addPage([200, 200]);
    const b64 = Buffer.from(await d.save()).toString("base64"), told: unknown[] = [], a = { ...A("Short Answer Questions", SET), pdfs: ["one", "two"] };
    const big = async (n: number | undefined) => (told.push(n), { ok: false as const, text: "no room" });
    vi.mocked(fileBase64).mockResolvedValueOnce(b64).mockResolvedValueOnce(b64);
    expect(await solveToDoc("https://d2l", a, big)).toEqual({ ok: false, text: "no room" });
    vi.mocked(fileBase64).mockResolvedValueOnce(b64).mockResolvedValueOnce("AAAA");
    await solveToDoc("https://d2l", a, big);
    await solveToDoc("https://d2l", { ...a, pdfs: [] }, big);
    expect(told).toEqual([6, undefined, 0]);
  });
  it("solveToDoc says whether the color really landed", async () => {
    writes("1. Groupthink is...\n2. [YOUR EXAMPLE: your team story]");
    checks([], []);
    const ok = await solveToDoc("https://d2l", A("Short Answer Questions", SET));
    expect(ok).toMatchObject({ ok: true, spots: 1, highlighted: true });
    vi.mocked(docsBatch).mockRejectedValueOnce(new Error("quota"));
    writes("1. Groupthink is...\n2. [YOUR EXAMPLE: your team story]");
    const down = await solveToDoc("https://d2l", A("Short Answer Questions", SET));
    expect(down).toMatchObject({ ok: true, spots: 1, highlighted: false });
  });
});
