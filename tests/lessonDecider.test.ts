// The lesson decider and the two listening bugs from Jake's Dec 7 11:33pm run (session 05-33-17):
//  - a question, "do part b for me", and "teach me problem 38" (the problem already open) each went down a road
//    that did not know the lesson: the Study app, a move that kept teaching, a brand new lesson;
//  - "do part b" said over him was judged his own echo, thrown away, and he started his line again;
//  - "stop" had no way to stop him without his name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanLesson, LESSON_ACTIONS } from "../src/main/brain";
import { isQuestion, samePart, sameProblemAgain } from "../src/main/lessonKeeper";
import { isSure } from "../src/renderer/exact";
import { parseLessonNav, type LessonPlan } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";
import { isEcho } from "../src/renderer/echo";

const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const src = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");

describe("the lesson decider: one action inside the open lesson, whatever the words", () => {
  it("the menu", () => {
    expect([...LESSON_ACTIONS]).toEqual(["question", "next", "back", "part", "repeat", "explain_again", "do_it", "restart", "stop"]);
  });
  it("the AI's pick is checked in code: no lesson open = not a lesson action; an unknown action = a question; a part move needs a part", () => {
    expect(cleanLesson({ kind: "lesson", lesson_action: "next" }, { inLesson: false })).toEqual({ kind: "chat" });
    expect(cleanLesson({ kind: "lesson", lesson_action: "next" }, { inLesson: true })).toEqual({ kind: "lesson", lesson_action: "next" });
    expect(cleanLesson({ kind: "lesson", lesson_action: "submit_it" as never }, { inLesson: true })).toEqual({ kind: "lesson", lesson_action: "question" });
    expect(cleanLesson({ kind: "lesson", lesson_action: "part" }, { inLesson: true })).toEqual({ kind: "lesson", lesson_action: "question" });
    expect(cleanLesson({ kind: "lesson", lesson_action: "part", part: "Part b" }, { inLesson: true })).toEqual({ kind: "lesson", lesson_action: "part", part: "b" });
    expect(cleanLesson({ kind: "look", mode: "teach" }, { inLesson: true })).toEqual({ kind: "look", mode: "teach" });
  });
  it("the router is told the lesson that is open: its problem, its parts, the part he is on, his last line", () => {
    const b = src("main/brain.ts");
    const sys = b.slice(b.indexOf("function routeSystem("), b.indexOf("export async function classify"));
    for (const f of ["lessonProblem", "lessonParts", "lessonPart", "lessonMode", "lessonSaid"]) expect(sys, f).toContain(`ctx.${f}`);
    const app = src("renderer/App.tsx");
    const ctx = app.slice(app.indexOf("routeCtxRef.current = () => ({"), app.indexOf("const localQuestion = "));
    for (const f of ["lessonProblem", "lessonParts", "lessonPart", "lessonMode", "lessonSaid"]) expect(ctx, f).toContain(`${f}:`);
  });
  it("the app does each action inside the lesson: never a new lesson for a question, a move, or 'again'", () => {
    const app = src("renderer/App.tsx");
    const c = app.slice(app.indexOf('case "lesson": {'), app.indexOf('case "ask": {'));
    for (const a of ["stop", "explain_again", "next", "back", "repeat", "part", "restart", "do_it"]) expect(c, a).toContain(`"${a}"`);
    // only "do it" may look again (a new mode is a new piece of work); everything else stays in the lesson
    // (Dec 8: "do it" goes through doPart, which works the part from the text he already read; only doPart may
    // fall back to a new look, and only for a sure line. Nothing in this case looks at the screen itself.)
    expect(c.match(/\blook\(/g)).toBeNull();
    expect(c.indexOf("doPart(label, spoken")).toBeGreaterThan(c.indexOf('act === "do_it"'));
    expect(c).toContain("chat(`${text}"); // a question is answered about the part he is on
    expect(c).toContain("lastSaid.current");
  });
  it("'do part b for me' is not a move to part B (he kept teaching); 'just do part b' and 'go to part b' still are", () => {
    for (const t of ["Do part b for me.", "do part B for me", "solve part c for me", "can you do part b for me", "just give me the answer"]) expect(parseLessonNav(t), t).toBeNull();
    expect(parseLessonNav("just do part b")).toEqual({ kind: "part", label: "B", only: true });
    expect(parseLessonNav("go to part b")).toEqual({ kind: "part", label: "B", only: false });
    expect(parseLessonNav("next for me")).toEqual({ kind: "next" });
  });
  it("the same problem asked for again is the same lesson from the top, not a new one", () => {
    for (const t of ["problem 38", "teach me problem 38", "question 38", "number 38 again", "#38"]) expect(sameProblemAgain(t, plan), t).toBe(true);
    for (const t of ["problem 39", "teach me the next problem", "problem 38 part b", "teach me this", "problem thirty eight", "what's due"]) expect(sameProblemAgain(t, plan), t).toBe(false);
    expect(sameProblemAgain("problem 38", { ...plan, problem: "" })).toBe(false);
    const app = src("renderer/App.tsx");
    const look = app.slice(app.indexOf("const look = useCallback("), app.indexOf("lookRef.current = look;"));
    expect(look.indexOf("sameProblemAgain(request, planRef.current)")).toBeLessThan(look.indexOf("++runId.current"));
  });
});

describe("Dec 8, Jake's Mac (session 05-59-44): a question during a lesson is answered, never taken as a move", () => {
  it("a question that mentions a part is not a move to that part (it restarted part A; another moved him to part B)", () => {
    for (const t of ["why do we divide in part a?", "Milo, why do we divide in part a?", "what does part b want", "wait, how did you get the number in part a", "is part c the same formula", "why do we divide before we go to part b", "can you tell me what part b means?"]) {
      expect(isQuestion(t), t).toBe(true);
      expect(samePart(t, plan), t).toBeNull();
    }
    for (const t of ["teach me part a", "what about part b", "move to part c", "can you go to part b?", "do part a"]) expect(isQuestion(t), t).toBe(false);
    expect(sameProblemAgain("why is problem 38 so hard", plan)).toBe(false);
  });
  it("with a lesson open, a keyword guess of 'goto' or 'mode' is not sure: the decider reads the line", () => {
    const goto = { kind: "goto", request: "why do we divide in part a" } as never;
    expect(isSure(goto, "why do we divide in part a", true)).toBe(false);
    expect(isSure({ kind: "mode", mode: "do" } as never, "do it for me", true)).toBe(false);
    expect(isSure({ kind: "close" } as never, "close", true)).toBe(true);
    const app = src("renderer/App.tsx");
    expect(app).toContain('...(inLesson ? ["resume"] : ["mode", "goto"])');
  });
  it("it is read at once (no card, no countdown), answered over the lesson (no chat log), and he offers to pick up where he stopped", () => {
    const app = src("renderer/App.tsx");
    expect(app).toMatch(/!goAhead && inLesson && \["chat", "goto", "mode", "look"\]\.includes\(kind\)/);
    const c = app.slice(app.indexOf('case "lesson": {'), app.indexOf('case "ask": {'));
    expect(c).toContain("{ inLesson: true }");
    expect(c).toContain("keep going");
    expect(app).toContain("if (sp.cut && !o.inLesson) setChatOpen(true);");
  });
});

describe("talking over him", () => {
  const SAYING = "Part b. Determine the margin of error and provide a 95% confidence interval for the proportion.";
  it("a short request that shares a word or two with his line is the student (it was thrown away as 'echo')", () => {
    for (const t of ["Do part b.", "do part b for me", "stop", "wait why the margin", "go back to a", "what is a proportion", "why ninety five"]) expect(isEcho(t, SAYING), t).toBe(false);
  });
  it("a piece of his own sentence coming back through the mic is still an echo", () => {
    for (const t of ["Determine the margin of error", "the margin of error and provide", "confidence interval for the proportion", "margin of error"]) expect(isEcho(t, SAYING), t).toBe(true);
    expect(isEcho("determine the margin of errors and", SAYING)).toBe(true); // (a word misheard at the end)
    expect(isEcho("", SAYING)).toBe(false);
    expect(isEcho("margin", SAYING)).toBe(false);
  });
  it("in the app: a control or a 'stop' is never called an echo, and once they have spoken nothing later is", () => {
    const app = src("renderer/App.tsx");
    expect(app).toMatch(/!theirs && isEcho\(text, lastSaid\.current\)/);
    expect(app).toMatch(/controlRef\.current\(c, true\);\s*\n\s*\}\s*\n\s*e\.bargedAt = 0;/);
    expect(app).not.toMatch(/function isEcho\(/); // (one rule, in echo.ts)
  });
  it("'stop' / 'wait' / 'hold on' stop him with no name, heard on this Mac, only while a lesson is up", () => {
    const ctx = { lesson: true, waiting: false };
    for (const t of ["Stop.", "stop", "Wait.", "hold on", "okay stop", "stop please", "Shh"]) expect(localCommand(t, ctx), t).toBe("cmd:stop");
    for (const t of ["stop by the store later", "wait for me after class", "don't stop"]) expect(localCommand(t, ctx), t).toBeNull();
    expect(localCommand("stop", null)).toBeNull();
    expect(localCommand("Milo, stop", ctx)).toBeNull(); // (with his name it wakes him as usual)
    const app = src("renderer/App.tsx");
    const h = app.slice(app.indexOf("e.onLocalCommand = (cmd) => {"), app.indexOf("e.wakeEngine = "));
    expect(h.indexOf('cmd === "stop"')).toBeGreaterThan(-1);
    expect(h).toContain("resumeRef.current = null"); // he does not pick the line up again
    expect(h).toContain("hush()");
  });
  it("a try that fell short of interrupting leaves a trace (loudness only)", () => {
    const ears = src("renderer/ears.ts");
    expect(ears).toContain('this.onDebug("barge_missed"');
    const line = ears.slice(ears.indexOf('this.onDebug("barge_missed"'), ears.indexOf('this.onDebug("barge_missed"') + 400);
    expect(line).not.toMatch(/text|words|said/);
  });
});
