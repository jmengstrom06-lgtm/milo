import { describe, expect, it } from "vitest";
import { inOrder, namedOne, paceFrom, problemSet, QUEUE_LINES, queueVoice, wantsAll } from "../src/renderer/problemQueue";

const b = (y: number, x = 0) => ({ x, y, width: 100, height: 20 });
const P = (label: string, y: number, x = 0) => ({ label, box: b(y, x) });
const labels = (l: { label: string }[]) => l.map((p) => p.label);

describe("several problems in an area: number order", () => {
  it("numbered problems go 1, 2, 3 … 13, whatever order they were found in", () => {
    const found = [P("2", 425), P("1", 394), P("10", 900), P("3", 457), P("13", 1000), P("11", 950), P("4", 511), P("12", 980), P("5", 530), P("6", 561), P("7", 615), P("8", 700), P("9", 800)];
    expect(labels(inOrder(found))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]);
  });
  it("handles Q3, #3, 3a/3b and duplicates", () => {
    expect(labels(inOrder([P("Q3", 30), P("Q1", 10), P("Q2", 20), P("Q1", 10)]))).toEqual(["Q1", "Q2", "Q3"]);
    expect(labels(inOrder([P("3b", 40), P("3a", 30), P("#2", 20)]))).toEqual(["#2", "3a", "3b"]);
  });
  it("letters go a, b, c; unnumbered go top to bottom", () => {
    expect(labels(inOrder([P("c", 30), P("a", 10), P("b", 20)]))).toEqual(["a", "b", "c"]);
    expect(labels(inOrder([P("Rock cycle", 300), P("Plate types", 100), P("Faults", 200)]))).toEqual(["Plate types", "Faults", "Rock cycle"]);
  });
});

describe("what the student means", () => {
  it("wants all of them", () => {
    for (const t of ["Milo, I want you to solve all of the problems that were in the area I selected.", "do all of them", "solve every question", "answer each problem", "do the whole page", "do them all"]) expect(wantsAll(t), t).toBe(true);
    for (const t of ["do this for me", "solve number 4", "help me with this one", "what is all this about"]) expect(wantsAll(t), t).toBe(false);
  });
  it("named one", () => {
    for (const t of ["do number 4", "question 3 please", "the last one", "this one"]) expect(namedOne(t), t).toBe(true);
    for (const t of ["do the problem on my screen for me", "do this for me", "solve all the problems"]) expect(namedOne(t), t).toBe(false);
  });
  it("next, stop or nonstop while working through them", () => {
    expect(queueVoice("next")).toBe("next");
    expect(queueVoice("Milo, keep going.")).toBe("next");
    expect(queueVoice("okay")).toBe("next");
    expect(queueVoice("that's enough")).toBe("stop");
    expect(queueVoice("just do the rest")).toBe("nonstop");
    expect(queueVoice("why is the nazca plate denser")).toBeNull();
  });
  it("lines are short", () => {
    for (const l of [QUEUE_LINES.ask(13), QUEUE_LINES.start(13, true), QUEUE_LINES.pause("12", "13"), QUEUE_LINES.done(13)]) expect(l.split(" ").length).toBeLessThanOrEqual(15);
  });
});

describe("Nov 30: 'go through each of the first ten, stop after each one'", () => {
  it("how they want it paced", () => {
    expect(paceFrom("go through each of the first ten questions and complete them one by one. Stop after each one, and let me tell you when to move on")).toBe("one");
    expect(paceFrom("do them all nonstop")).toBe("all");
    expect(paceFrom("do one through thirteen please")).toBeNull();
  });
  it("a range is the exact set, with off-screen ones still on the list", () => {
    const vis = [P("2", 50), P("1", 20), P("3", 80)];
    const set = problemSet(vis, { from: 1, to: 5 });
    expect(set.map((p) => p.label)).toEqual(["1", "2", "3", "4", "5"]);
    expect(set[0].box).not.toBeNull();
    expect(set[4].box).toBeNull();
    expect(problemSet(vis, null).map((p) => p.label)).toEqual(["1", "2", "3"]);
  });
  it("'each of the first ten questions' is a set, not one question", () => {
    expect(wantsAll("go through each of the first ten questions")).toBe(true);
  });
});

import { noSetTalk } from "../src/main/brain";
import { inArea } from "../src/main/sweepCore";
describe("the review's false positives", () => {
  it("plurals and parts are not one named problem or a set", () => {
    expect(namedOne("do these problems")).toBe(false);
    expect(namedOne("do the questions in my area")).toBe(false);
    expect(namedOne("question 4")).toBe(true);
    expect(namedOne("do q3")).toBe(true);
    expect(wantsAll("solve all parts of question 4")).toBe(false);
    expect(wantsAll("explain each step of this problem")).toBe(false);
  });
  it("'until I say so' about submitting isn't a pace", () => {
    expect(paceFrom("fill in the worksheet but don't submit until I say so")).toBeNull();
    expect(paceFrom("tell you when I'm ready")).toBeNull();
    expect(paceFrom("Stop after each one, and let me tell you when to move on.")).toBe("one");
  });
  it("3a and 3b both stay in a range", () => {
    expect(problemSet([P("3b", 40), P("3a", 30), P("2", 20)], { from: 2, to: 4 }).map((p) => p.label)).toEqual(["2", "3a", "3b", "4"]);
  });
});

describe("Nov 30 bench findings", () => {
  it("a lesson never promises to wait for 'continue' (the app runs the set)", () => {
    expect(noSetTalk("Question 1 is a divergent boundary with the youngest crust at the ridge center. Tell me when to continue to question 2.")).toBe("Question 1 is a divergent boundary with the youngest crust at the ridge center.");
    expect(noSetTalk("Starting with question one. I'll stop after each one until you say continue.")).not.toMatch(/continue|stop after/i);
    expect(noSetTalk("Slab dips east under South America.")).toBe("Slab dips east under South America.");
    expect(noSetTalk("The youngest crust is at the center. Ready for question two whenever you say.")).toBe("The youngest crust is at the center.");
  });
  it("only questions inside a picked area", () => {
    const a = { x: 320, y: 260, width: 640, height: 210 };
    expect(inArea({ x: 334, y: 266, width: 600, height: 16 }, a)).toBe(true);
    expect(inArea({ x: 334, y: 147, width: 600, height: 30 }, a)).toBe(false);
    expect(inArea({ x: 334, y: 480, width: 600, height: 16 }, a)).toBe(false);
    expect(inArea({ x: 334, y: 455, width: 600, height: 60 }, a)).toBe(true); // a tall box judged by its first line
  });
});
