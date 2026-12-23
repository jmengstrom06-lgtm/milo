// Study memory v2 (S1): where the student left a study set. The pure rules (studyProgress.ts), and what a deck
// started with that progress shows (static markup: no effects run, nothing is spoken).
import { describe, expect, it } from "vitest";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { cleanProgress, resumeLine, type StudyProgress, type StudyResult } from "../src/renderer/kit/studyProgress";
import StudyDeck from "../src/renderer/kit/StudyDeck";
import type { StudyMode, StudySet } from "../src/renderer/kit/types";

const MODES: StudyMode[] = ["worked", "practice", "cards", "test", "learn"];
const ok: StudyResult = { correct: true, answer: "42", feedback: "Yes." };
const no: StudyResult = { correct: false, answer: "41", feedback: "Not quite." };
const prog = (o: Partial<StudyProgress> = {}): StudyProgress => ({ i: 0, lesson: -1, results: [], left: null, finished: false, at: 1_790_000_000_000, ...o });
const clean = (raw: unknown, n = 8, lesson = false) => cleanProgress(raw, n, lesson);
/** The student answered the first k questions and is on the next one. */
const at = (k: number) => prog({ i: k, results: Array.from({ length: k }, () => ok) });

describe("cleanProgress", () => {
  it.each([null, undefined, "x", 7, true])("%j is nothing", (raw) => expect(clean(raw)).toBeNull());

  it("nothing for a set with no questions", () => expect(clean(at(2), 0)).toBeNull());

  it("nothing when nothing was done yet", () => {
    expect(clean(prog())).toBeNull();
    expect(clean({})).toBeNull();
    expect(clean(prog({ lesson: 0 }), 8, true)).toBeNull();
    expect(clean(prog({ left: 1200 }))).toBeNull();
  });

  // The spec says "lesson 0 or lower with no point heard". PROPOSED RULE: in a set WITH a lesson, -1 means the
  // lesson was heard to its end, so it is kept (else reopening at question 1 would speak the lesson again).
  it("keeps a lesson that is over, before the first answer", () => {
    expect(clean(prog({ lesson: -1 }), 3, true)).toMatchObject({ i: 0, lesson: -1, finished: false });
  });

  it("keeps a lesson part way", () => {
    expect(clean(prog({ lesson: 2 }), 3, true)).toMatchObject({ i: 0, lesson: 2, finished: false });
  });

  it("a set with no lesson has no lesson points", () => {
    expect(clean(prog({ i: 2, lesson: 3 }))!.lesson).toBe(-1);
  });

  it("keeps question, answers, clock and time", () => {
    const p = prog({ i: 3, results: [ok, no, ok], left: 700 });
    expect(clean(p)).toEqual(p);
  });

  it("clamps the question into the set", () => {
    expect(clean(prog({ i: 99, results: [ok] }))!.i).toBe(7);
    expect(clean(prog({ i: -3, results: [null, ok] }))!.i).toBe(0);
  });

  it("an answered question moves on to the first one after it with no answer", () => {
    expect(clean(prog({ i: 2, results: [ok, ok, no] }))!.i).toBe(3); // quit after a wrong answer
    expect(clean(prog({ i: 0, results: [no] }))!.i).toBe(1);
    expect(clean(prog({ i: 2, results: [null, null, ok, no, null] }))!.i).toBe(4);
  });

  it("the last question answered, others not: stays there, not finished", () => {
    const p = clean(prog({ i: 7, results: [null, null, null, null, null, null, null, ok] }))!;
    expect([p.i, p.finished]).toEqual([7, false]);
  });

  it("every question answered: finished", () => {
    expect(clean(prog({ i: 7, results: Array.from({ length: 8 }, () => no) }))!.finished).toBe(true);
    expect(clean(prog({ finished: true }))!.finished).toBe(true);
  });

  it("more results than questions are cut", () => {
    const p = clean(prog({ i: 12, results: Array.from({ length: 20 }, () => ok) }), 8)!;
    expect(p.results).toHaveLength(8);
    expect([p.i, p.finished]).toEqual([7, true]);
    // results past the end do not make a set finished
    expect(clean(prog({ i: 1, results: [ok, null, ok, ok] }), 2)!.finished).toBe(false);
  });

  it("bad results become empty, long texts are cut to 2,000", () => {
    const long = "a".repeat(5000);
    const p = clean(prog({ i: 4, results: ["x", 5, { answer: "a" }, { correct: true, answer: long, feedback: long }] as unknown as StudyResult[] }))!;
    expect(p.results.slice(0, 3)).toEqual([null, null, null]);
    expect(p.results[3]).toEqual({ correct: true, answer: "a".repeat(2000), feedback: "a".repeat(2000) });
  });

  it("survives a trip through JSON with gaps in the answers", () => {
    const sparse: StudyResult[] = [];
    sparse[2] = ok;
    const p = clean(JSON.parse(JSON.stringify(prog({ i: 3, results: sparse }))))!;
    expect(p.i).toBe(3);
    expect(p.results.slice(0, 3)).toEqual([null, null, ok]);
  });

  it("numbers are finite and the clock is never negative", () => {
    expect(clean(prog({ i: 2, left: -20 }))!.left).toBe(0);
    expect(clean(prog({ i: 2, left: NaN }))!.left).toBeNull();
    expect(clean(prog({ i: 2, left: Infinity }))!.left).toBeNull();
    expect(clean(prog({ i: 2, left: "40" as unknown as number }))!.left).toBeNull();
    const p = clean({ i: NaN, lesson: NaN, results: [null, ok], at: "yesterday" })!;
    expect([p.i, p.lesson, p.at].every(Number.isFinite)).toBe(true);
  });
});

describe("resumeLine", () => {
  it("says the question, counting from 1", () => expect(resumeLine(prog({ i: 3 }), 8)).toBe("Picking up at 4 of 8"));
  it("says the lesson when a point was heard and no question was reached", () => {
    expect(resumeLine(prog({ lesson: 1 }), 3)).toBe("Picking up your lesson");
    expect(resumeLine(prog({ lesson: 3 }), 3)).toBe("Picking up your lesson");
  });
  it("says nothing otherwise", () => {
    expect(resumeLine(null, 8)).toBeNull();
    expect(resumeLine(prog(), 8)).toBeNull();
    expect(resumeLine(prog({ lesson: 0 }), 8)).toBeNull();
    expect(resumeLine(prog({ i: 7, finished: true }), 8)).toBeNull();
    expect(resumeLine(prog({ finished: true, lesson: 2 }), 8)).toBeNull();
  });
});

const set: StudySet = {
  title: "Made up set",
  subject: "Statistics",
  say: "Here we go.",
  lesson: { points: [{ say: "one", write: "POINT-ONE" }, { say: "two", write: "POINT-TWO" }, { say: "three", write: "POINT-THREE" }] },
  items: Array.from({ length: 8 }, (_, n) => ({ id: `q${n + 1}`, kind: "problem" as const, skill: `Skill ${n + 1}`, prompt: `PROMPT-Q${n + 1}`, answer: `ANSWER-Q${n + 1}`, hint: "", steps: [{ say: "s", write: "w" }], graph: null })),
};
const Deck = StudyDeck as unknown as FC<Record<string, unknown>>;
const said: string[] = [];
const render = (mode: StudyMode, progress?: StudyProgress | null) =>
  renderToStaticMarkup(createElement(Deck, { set, mode, progress, say: async (t: string) => void said.push(t), onMore: () => {}, onProgress: () => {} }));
const questions = (html: string) => [...new Set(html.match(/PROMPT-Q\d/g) ?? [])];

describe("a deck started with progress", () => {
  it.each(MODES)("%s: with no progress (an old library item) it starts at the start, with no resume line", (mode) => {
    for (const p of [undefined, null, cleanProgress(undefined, 8, mode === "learn")]) {
      const html = render(mode, p);
      expect(html).not.toContain("Picking up");
      expect(html).not.toContain("Start over");
      if (mode !== "learn") expect(questions(html)).toEqual(["PROMPT-Q1"]);
    }
  });

  describe.each(MODES)("%s: reopening never starts over", (mode) => {
    it.each([1, 2, 3, 4, 5, 6, 7])("left after %i answers", (k) => {
      const p = cleanProgress(JSON.parse(JSON.stringify(at(k))), 8, mode === "learn")!;
      expect(p.i).toBe(k);
      const html = render(mode, p);
      expect(questions(html)).toEqual([`PROMPT-Q${k + 1}`]);
      expect(html).toContain(`Picking up at ${k + 1} of 8`);
      expect(html).toContain("Start over");
      expect(html).not.toContain("POINT-ONE");
    });
  });

  it("a test keeps its clock", () => {
    expect(render("test", { ...at(3), left: 125 })).toContain("2:05");
  });

  it.each(MODES)("%s: a finished set opens on its result page", (mode) => {
    const results = [ok, ok, no, ok, ok, no, ok, ok];
    const html = render(mode, cleanProgress(prog({ i: 7, results }), 8, mode === "learn"));
    expect(html).toMatch(/>6<\/b>/);
    expect(html).toContain("/ 8");
    expect(html).toContain("Practice what I missed");
    expect(html).not.toContain("Picking up");
  });

  it("learn: points already heard stay shown, the rest do not, and nothing is asked yet", () => {
    const html = render("learn", cleanProgress(prog({ lesson: 2 }), 8, true));
    expect(html).toContain("POINT-ONE");
    expect(html).toContain("POINT-TWO");
    expect(html).not.toContain("POINT-THREE");
    expect(questions(html)).toEqual([]);
    expect(html).toContain("Picking up your lesson");
  });

  it("learn: a lesson that ended does not come back", () => {
    const html = render("learn", cleanProgress(prog({ lesson: -1 }), 8, true));
    expect(html).not.toContain("POINT-ONE");
    expect(questions(html)).toEqual(["PROMPT-Q1"]);
  });

  it("speaks nothing while it draws", () => expect(said).toEqual([]));
});
