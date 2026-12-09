// A line said over Milo during a lesson, with no "Milo" in it (Jake's decision, Dec 8: option A with four guards).
// Dec 8, his Mac: three interruptions, each thrown away for having no name, each said again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideLesson, DO_NEEDS_NAME } from "../src/main/lessonDecider";
import { lessonLine } from "../src/main/lessonLine";
import type { LessonPlan } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";

const ABOUT = "Proportion confidence interval. 38. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. Plug in p-bar, one minus p-bar, and one forty-two. Take the square root, then multiply by one point nine six.";
const src = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const st = { plan, cur: 1, waiting: false, canResume: true };

describe("guard 1: this Mac lets a line through only when it is plainly about the lesson", () => {
  it("questions about the work, in the words students use", () => {
    for (const t of ["Wait, why do we divide?", "why do we plug in p-bar", "Where did 1.96 come from?", "how did you get that number", "What does the margin of error mean?", "why the square root", "what is a point estimate?", "is that the same formula as before?", "How many restaurants were in the sample again?", "what does that mean"]) expect(lessonLine(t, ABOUT), t).toBe(true);
  });
  it("controls: stop, keep going, a move, explain again, do it", () => {
    for (const t of ["stop", "hold on", "keep going", "next", "go back", "go back to A", "explain that again", "I don't get it, explain it a different way", "do part b for me", "just give me the answer", "teach me part c"]) expect(lessonLine(t, ABOUT), t).toBe(true);
  });
  it("talk that is not about the lesson is dropped here, on the Mac: it never leaves it", () => {
    for (const t of [
      "What do you want for dinner?",
      "are you coming to the game tonight",
      "Hey, did you see what she posted?",
      "I think we should leave around six",
      "that movie was so good",
      "mom says turn the music down",
      "What time is practice tomorrow?",
      "who's driving",
      "",
      "yeah",
    ])
      expect(lessonLine(t, ABOUT), t).toBe(false);
    // a speech is not an interruption
    expect(lessonLine(`why ${"and then we went to the store ".repeat(6)}`, ABOUT)).toBe(false);
    // a statement that happens to use a lesson word is not a question or a control
    expect(lessonLine("I had a sample of that restaurant's food", ABOUT)).toBe(false);
  });
  it("it is only ever asked for a line that talked over him during a lesson", () => {
    const gate = src("main/wakeGate.ts");
    expect(gate).toMatch(/r === "no" && cmds\?\.lesson && cmds\.barged === true && lessonLine\(/);
    expect(gate).toContain('result: said ? "said" : r'); // (the log never shows the words)
    const ears = src("renderer/ears.ts");
    const pend = ears.slice(ears.indexOf("He was talked over during a lesson, by a voice at the student's usual level"), ears.indexOf('if (!isWoke(r)) return drop(tooShort ? "too_short" : tooFar ? "too_quiet_not_you" : "no_wake_word");\n        if (r === "woke_alone"'));
    // guard 3: a voice much quieter than the student's (tooFar), a cough (tooShort) or a speech is never read
    expect(pend).toContain("!isWoke(r) && barged && ctx && !tooFar && !tooShort && seconds <= BARGE_LINE_MAX_S");
    expect(pend).toContain("barged: true");
    expect(pend).toContain('this.onDebug("barge_line", { seconds, chars: s.length - 5 })');
    // a "said" from any other check is thrown away
    expect(ears).toContain('if (isSaid(r)) r = "no";');
    // the line is marked only where he is talked over in hands-free
    expect(ears.match(/this\.bargeLine = true;/g)?.length).toBe(1);
  });
});

describe("guard 2: a line that came this way can only act inside the lesson", () => {
  it("a new picture of the screen still needs a sure line; a part done from text he already read does not", () => {
    expect(decideLesson("do part b for me", st, { kind: "lesson", lesson_action: "do_it", part: "b" }, { trusted: false })).toEqual({ do: "say", say: DO_NEEDS_NAME });
    expect(decideLesson("do part b for me", st, { kind: "lesson", lesson_action: "do_it", part: "b" }, { trusted: false, fromText: true })).toEqual({ do: "do_it", part: "B" });
    const app = src("renderer/App.tsx");
    const dp = app.slice(app.indexOf("const doPart = async ("), app.indexOf("const lessonLineIn = async ("));
    expect(dp).toContain("if (!sure) return void say(DO_NEEDS_NAME)"); // (the fallback look is never taken for an unsure line)
    expect(dp).toContain("window.milo.partDo(");
    expect(dp.indexOf("window.milo.partDo(")).toBeLessThan(dp.indexOf("spliceRetry("));
  });
  it("in the app: the router's answer goes through the door as NOT sure, and 'not about the lesson' does nothing", () => {
    const app = src("renderer/App.tsx");
    const f = app.slice(app.indexOf("const lessonLineIn = async ("), app.indexOf("const lessonLineRef = "));
    expect(f).toContain("turnTrusted.current = false;");
    expect(f).toContain("decideLesson(text, st, rt, { trusted: false, fromText: canDoFromText() })");
    expect(f).toMatch(/if \(d\.do === "leave"\) \{[\s\S]*?BARGE_HINT/);
    expect(f).not.toMatch(/\blook\(|routeNow\(|runPending\(|chat\(/); // (no road out of the lesson from here)
    expect(f).toContain('bb("lesson_line", { how, do: d.do, chars: text.length })'); // (never the words)
  });
  it("the part is done with no screenshot, and gets the calculator check", () => {
    const main = src("main/main.ts");
    const h = main.slice(main.indexOf('ipcMain.handle("milo:part-do"'), main.indexOf('ipcMain.handle("milo:look"'));
    expect(h).not.toMatch(/captureScreen|jpeg|shot/i);
    expect(h).toContain("checkMath(");
    expect(h).toContain('if (v.status === "mismatch" || !steps.length) return { ok: false as const, why: "math" };');
    const brain = src("main/brain.ts");
    const f = brain.slice(brain.indexOf("export async function doPartFromText("), brain.indexOf("export async function teachFromScreen("));
    expect(f).not.toContain('type: "image"');
  });
});

describe("'keep going' is a command the Mac hears (it sat on a card for 4 s twice, and was missed once)", () => {
  it("heard with no name while a lesson is up, alone or with whisper's padding", () => {
    const ctx = { lesson: true, waiting: false };
    for (const t of ["Keep going.", "keep going", "Continue.", "go on", "okay keep going", "Keep going! Thank you."]) expect(localCommand(t, ctx), t).toBe("cmd:resume");
    for (const t of ["keep going to the store", "I'll continue later tonight"]) expect(localCommand(t, ctx), t).toBeNull();
    expect(localCommand("keep going", null)).toBeNull();
  });
  it("and it runs at once in the app", () => {
    const app = src("renderer/App.tsx");
    expect(app).toContain('...(inLesson ? ["resume"] : ["mode", "goto"])');
    const h = app.slice(app.indexOf("e.onLocalCommand = (cmd) => {"), app.indexOf("e.wakeEngine = "));
    expect(h).toContain('if (cmd === "resume") {');
    expect(h).toContain('lessonLineRef.current("keep going", "mac")');
  });
});
