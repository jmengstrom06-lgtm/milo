// W2: a spoken answer to Milo's check question is graded (Day-1 audit, Dec 12: /tmp/day1/tutor.md line 3, gap 3).
// At the end of a taught lesson he asks a check question ("Your turn. What do you get?") and waits. Today only
// "I got / it's ..." or a line with a digit counts as an answer, so "mafic", "point six nine", "C" or "false" went to
// chat as if they were questions, and the router has no "answer" action to catch them.
// Run through the real parser (src/renderer/commands.ts) and the real lesson decider. No AI.
import { describe, expect, it } from "vitest";
import { parse } from "../src/renderer/commands";
import { springProblems, type SpringProblem } from "../evals/materials/spring/problems";
import { planLesson, type PBox } from "../src/main/lessonParts";
import { decideLesson, type LessonState, type RouteSeen } from "../src/main/lessonDecider";

const AWAITING = { inLesson: true, awaitingAnswer: true, pendingAsk: false };
const NOT_AWAITING = { inLesson: true, awaitingAnswer: false, pendingAsk: false };
const NO_LESSON = { inLesson: false, awaitingAnswer: false, pendingAsk: false };

// What a student really says back to a check question, across subjects (geology words, a decimal read aloud, a
// choice, true/false).
const ANSWERS: [string, RegExp][] = [
  ["mafic", /mafic/i],
  ["Mafic.", /mafic/i],
  ["felsic", /felsic/i],
  ["point six nine", /point six nine/i],
  ["0.69", /0\.69/],
  ["I think it's the second one", /second one/i],
  ["the second one", /second one/i],
  ["C", /^c\.?$/i],
  ["false", /false/i],
  ["true", /true/i],
  ["sixteen point six seven months", /sixteen point six seven/i],
  ["SUMIFS", /sumifs/i],
];

describe("W2.4 while he waits on his check question, what the student says back is an answer", () => {
  it.each(ANSWERS)("'%s' is an answer, and the answer is what was said", (said, has) => {
    const got = parse(said, AWAITING);
    // today: "mafic", "point six nine", "C", "false"... come back as chat; "I think it's the second one" as goto
    expect(got.kind, said).toBe("answer");
    expect((got as { text?: string }).text ?? "", said).toMatch(has);
  });
});

describe("W2.4 guards: an answer only while he waits, and never in place of a question or a control", () => {
  it.each(ANSWERS.map(([s]) => s))("'%s' is not an answer while he is NOT waiting on a check question", (said) => {
    expect(parse(said, NOT_AWAITING).kind).not.toBe("answer");
  });
  it.each(ANSWERS.map(([s]) => s))("'%s' is not an answer with no lesson open", (said) => {
    expect(parse(said, NO_LESSON).kind).not.toBe("answer");
  });
  it("a question said while he waits stays a question ('is it mafic?' asks; it is not a graded answer)", () => {
    // today: "is it mafic?" is graded as the answer "mafic?" (the "is it" prefix)
    expect(parse("is it mafic?", AWAITING).kind).not.toBe("answer");
  });
  it("other questions said while he waits stay questions", () => {
    for (const q of ["what does mafic mean?", "wait, why do we divide by the sample size?", "how do I know which one it is?", "can you give me a hint?"])
      expect(parse(q, AWAITING).kind, q).not.toBe("answer");
  });
  it("lesson controls and 'I don't get it' said while he waits are not answers", () => {
    for (const t of ["next", "go back", "repeat that", "stop", "part c", "go to part c", "explain it differently", "I don't get it", "thanks", "show me the answer"])
      expect(parse(t, AWAITING).kind, t).not.toBe("answer");
  });
  it("what already counted as an answer still does", () => {
    expect(parse("I got 0.69", AWAITING)).toMatchObject({ kind: "answer" });
    expect(parse("it's 2,400 dollars", AWAITING)).toMatchObject({ kind: "answer" });
    expect(parse("4500", AWAITING)).toMatchObject({ kind: "answer" });
  });
});

// The same rule on the road with no "Milo" (a reply said in the window after he asks): that line never goes through
// parse(); the lesson decider and the router decide it. The router's lesson menu has no "answer", so a short reply
// is made a question and chat "answers" it.
describe("W2.4 the lesson decider: a short reply to the pending check question is an answer, whatever the router says", () => {
  const prob = (id: string): SpringProblem => {
    const p = springProblems.find((q) => q.id === id)!;
    if (!p || p.held) throw new Error(`${id}: missing or held`);
    return p;
  };
  const WHOLE: PBox = { x: 0, y: 80, width: 640, height: 600 };
  const MARK = prob("mark-clv");
  const INSC = prob("insc-bits");
  const ENGL = prob("engl-thesis");
  // a finished one-part lesson (the check question is asked at the end), on spring problems in three classes
  const stateOf = (p: SpringProblem, awaitingAnswer: boolean): LessonState => {
    const plan = planLesson({ steps: [{ say: "First, the setup.", write: "x" }, { say: "Then the method.", write: "y" }], problem_text: p.text, target_label: String(p.number) }, WHOLE);
    return { plan, cur: 0, waiting: false, canResume: false, awaitingAnswer } as LessonState;
  };
  const Q: RouteSeen = { kind: "lesson", lesson_action: "question" };
  const CHAT: RouteSeen = { kind: "chat" };
  const REPLIES: [SpringProblem, string][] = [
    [MARK, "twenty four eighteen"],
    [MARK, "point nine four"],
    [INSC, "sixty two"],
    [INSC, "C"],
    [ENGL, "the second one"],
    [ENGL, "false"],
  ];
  it.each(REPLIES.map(([p, t]) => [p.id, t, p] as const))("%s: '%s' while he waits is an answer (router: lesson / question, chat, or down)", (_id, t, p) => {
    for (const rt of [Q, CHAT, null]) {
      // today: "question" (router) or "Sorry, I missed that" (router down)
      expect(decideLesson(t, stateOf(p, true), rt, { trusted: false }).do, `${t} / ${JSON.stringify(rt)}`).toBe("answer");
    }
  });
  it("guard: the same replies with no check question pending are not answers", () => {
    for (const [p, t] of REPLIES) for (const rt of [Q, CHAT, null]) expect(decideLesson(t, stateOf(p, false), rt, { trusted: false }).do, `${p.id}: ${t}`).not.toBe("answer");
  });
  it("guard: a question, a stop and another problem while he waits are still a question, a stop and a leave", () => {
    expect(decideLesson("is it mafic?", stateOf(MARK, true), Q, { trusted: false }).do).toBe("question");
    expect(decideLesson("why is retention 0.94?", stateOf(MARK, true), Q, { trusted: false }).do).toBe("question");
    expect(decideLesson("stop", stateOf(MARK, true), Q, { trusted: false }).do).toBe("stop");
    expect(decideLesson("what about problem 17?", stateOf(MARK, true), null, { trusted: true }).do).toBe("leave");
  });
});
