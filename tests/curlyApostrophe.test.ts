// Curly apostrophe (U+2019, and U+2018): the on-device transcript can hand Milo a line like "I don’t get it."
// with a typographic apostrophe. Typed and cloud text is normalized upstream; this path (wakeGate -> lessonLine,
// and the lesson parsers) is not. Each cleanup turned ’ into a space ("don’t" -> "don t") and the line was dropped.
// Rule: a line with ’ must give the same answer as the same line with a straight '. And the fix must not widen
// what passes: a line rejected with ' stays rejected with ’.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideOnMac, type LessonState } from "../src/main/lessonDecider";
import { lessonLine } from "../src/main/lessonLine";
import { isReexplain, parseLessonNav, type LessonPlan } from "../src/main/lessonParts";
import { checkWake, type CommandCtx } from "../src/main/wakeGate";
import type { LocalEars } from "../src/main/whisper";

const ABOUT = "Confidence intervals for a proportion. 38. In a survey of 142 students, 81 said they study at night. a) Find the sample proportion. b) Determine the margin of error and provide a 95 percent confidence interval. c) Interpret the interval.";
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const ST = (waiting: boolean): LessonState => ({ plan, cur: 1, waiting, canResume: false });

const R = "’"; // right single quote, what whisper writes
const L = "‘"; // left single quote
const curly = (s: string) => s.replace(/'/g, R);

describe("lessonLine: a line with a curly apostrophe is judged like its straight twin", () => {
  const ACCEPT = ["i don't get it", "I don't get it.", "i'm lost", "what's the next step", "that doesn't make sense"];
  for (const t of ACCEPT) {
    it(`straight "${t}" is accepted`, () => expect(lessonLine(t, ABOUT)).toBe(true));
    it(`U+2019 "${curly(t)}" is accepted too`, () => expect(lessonLine(curly(t), ABOUT)).toBe(true));
  }
  it("U+2018 (left quote) in place of the apostrophe: same answer", () => {
    expect(lessonLine("i don't get it", ABOUT)).toBe(true);
    expect(lessonLine(`i don${L}t get it`, ABOUT)).toBe(true);
  });
});

describe("isReexplain: a curly apostrophe is read like a straight one", () => {
  for (const t of ["i don't get it", "i'm lost", "that didn't make sense", "explain it like i'm five"]) {
    it(`straight "${t}" is a re-explain`, () => expect(isReexplain(t)).toBe(true));
    it(`U+2019 "${curly(t)}" is a re-explain too`, () => expect(isReexplain(curly(t))).toBe(true));
  }
  it("U+2018 in place of the apostrophe: same answer", () => {
    expect(isReexplain("i don't get it")).toBe(true);
    expect(isReexplain(`i don${L}t get it`)).toBe(true);
  });
});

describe("parseLessonNav (waiting): a curly apostrophe gives the same move", () => {
  for (const t of ["let's go", "i'm ready"]) {
    it(`"${t}" and "${curly(t)}" both mean next`, () => {
      expect(parseLessonNav(t, { waiting: true })).toEqual({ kind: "next" });
      expect(parseLessonNav(curly(t), { waiting: true })).toEqual({ kind: "next" });
    });
  }
});

describe("decideOnMac: a curly apostrophe gives the same action", () => {
  it("\"i don't get it\" and \"i don’t get it\" are both explain_again", () => {
    expect(decideOnMac("i don't get it", ST(false))).toEqual({ do: "explain_again" });
    expect(decideOnMac(curly("i don't get it"), ST(false))).toEqual({ do: "explain_again" });
  });
});

describe("privacy does not widen: a line rejected with ' stays rejected with ’ (passes today, must keep passing)", () => {
  const REJECTED = [
    "what's for dinner",
    "how do i add you on snapchat, i don't know",
    "what's the next step with my ex",
    "what's the problem with the wifi",
    "what's the answer on the DUI",
    "what's that number on the fridge",
    "what's the next step at the bar",
    "what's the next step with the lease",
    "I don't get it, why is my mom so mad at me",
    "i still don't understand that, she broke up with me over text",
    "she said she'd answer the phone for me but she didn't",
    "nobody would do that for me",
    "dude it's 3 am why are you still up?",
    "it's already 2, how are you not ready?",
    "my boyfriend won't do anything for me",
    "what's the next step with the IRS?",
  ];
  for (const t of REJECTED) {
    it(`"${t}" is rejected, and so is its ’ twin`, () => {
      expect(lessonLine(t, ABOUT)).toBe(false);
      expect(lessonLine(curly(t), ABOUT)).toBe(false);
    });
  }
});

describe("guard: other apostrophe-like characters are not apostrophes (same as today: rejected)", () => {
  it("U+02BC, backtick and U+00B4 stay rejected", () => {
    for (const mark of ["ʼ", "`", "´"]) expect(lessonLine(`i don${mark}t get it`, ABOUT), mark).toBe(false);
  });
});

describe("the whole on-Mac gate (checkWake with a fake whisper), lesson open, no \"Milo\" in the line", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "milo-curly-"));
  const whisperWrites = (text: string): LocalEars => ({ ready: () => true, prepare: () => {}, run: async () => text });
  const WAV = Buffer.alloc(44 + 32000);
  const ctx: CommandCtx = { lesson: true, waiting: false, barged: true, about: ABOUT };
  const gate = async (text: string) => String(await checkWake(WAV, { local: whisperWrites(text), tmpDir: tmp }, ctx));
  // (the words may come back as heard, or with the apostrophe made straight: either way it is the same line)
  const straighten = (s: string) => s.replace(/[‘’]/g, "'");

  it("\"I don't get it.\" goes on to the lesson as a said line", async () => {
    expect(await gate("I don't get it.")).toBe("said:I don't get it.");
  });
  it("\"I don’t get it.\" goes on to the lesson exactly the same way", async () => {
    expect(straighten(await gate("I don’t get it."))).toBe("said:I don't get it.");
  });
  it("side talk with ’ sends nothing, like its straight twin", async () => {
    expect(await gate("what's for dinner")).toBe("no");
    expect(await gate("what’s for dinner")).toBe("no");
    expect(await gate("how do i add you on snapchat, i don’t know")).toBe("no");
  });
});

describe("the problem's own text is read as before", () => {
  // A made-up problem whose own text has curly contractions. On main ("He’ll" -> the page words "he" and "ll"),
  // the problem's text is not made straight, so these lines are judged exactly as they were.
  const ABOUT_CURLY = `12. A tutor says He${R}ll sign the form. We${R}ll check it. She${R}ll use straight-line depreciation. Don${R}t round the answer. They${R}re paid $4,500 on 30 units. a) Find the cost per unit. b) Find the total.`;
  const rejected = ["what the hell is that step", "why did the shell get that number", "why is well in that step", "why dont we use that formula"];
  for (const t of rejected) it(`"${t}" is still rejected (no page word "hell", "shell", "well" or "dont" from a contraction)`, () => expect(lessonLine(t, ABOUT_CURLY)).toBe(false));
  const accepted = ["why did don get that number", "how does they get that number"];
  for (const t of accepted) it(`"${t}" is still accepted (page words "don" and "they" from "Don’t" and "They’re")`, () => expect(lessonLine(t, ABOUT_CURLY)).toBe(true));
  // controls: the same on main and on this branch
  for (const t of ["what is that step", "why did we round the answer", "where did 4,500 come from"]) it(`control: "${t}" is accepted`, () => expect(lessonLine(t, ABOUT_CURLY)).toBe(true));
  it("control: \"what the hell is going on\" is rejected", () => expect(lessonLine("what the hell is going on", ABOUT_CURLY)).toBe(false));
});
