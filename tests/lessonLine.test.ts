// A line said over Milo during a lesson, with no "Milo" in it (Jake's decision, Dec 8: option A with four guards).
// Dec 8, his Mac: three interruptions, each thrown away for having no name, each said again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideLesson, DO_NEEDS_NAME } from "../src/main/lessonDecider";
import { lessonLine } from "../src/main/lessonLine";
import type { LessonPlan } from "../src/main/lessonParts";
import { localCommand } from "../src/main/wakeGate";

// (the lesson's topic and the problem as printed: what the app hands the judge. Never his own last line.)
const ABOUT = "Proportion confidence interval. 38. Franchise Profits. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. What is the point estimate of the proportion of casual dining restaurants that earned a profit of less than $50,000 last year? b. Determine the margin of error and provide a 95% confidence interval for the proportion. c. How large a sample is needed if the desired margin of error is .03?";
const src = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const st = { plan, cur: 1, waiting: false, canResume: true };

describe("guard 1: this Mac lets a line through only when it is plainly about the lesson", () => {
  it("questions about the work, in the words students use", () => {
    for (const t of ["Wait, why do we divide?", "why do we plug in p-bar", "Where did 1.96 come from?", "how did you get that number", "What does the margin of error mean?", "why the square root", "what is a point estimate?", "is that the same formula as before?", "How many restaurants were in the sample again?", "why is the proportion 81 over 142?", "what's the formula for part b", "How do you get the margin?", "wait why do we multiply by that"]) expect(lessonLine(t, ABOUT), t).toBe(true);
  });
  it("Dec 8 review: every sentence the reviewer found passing wrongly is dropped now", () => {
    for (const t of [
      "What do you mean by that?",
      "Why did you do that again?",
      "Can you explain that to your mother?",
      "Wait, what is that smell?",
      "What's that noise?",
      "Is it going to round up to a hundred?",
      "Where did you put the sample of cookies?",
      "Do you understand what I said about the answer to the text?",
      "Are you lost?",
      "Did you get that number I sent you?",
      "Is the game at 7 or 8?",
      "what does that mean for the game",
      "why are those people in my class so loud?",
      "what's the average person supposed to do?",
    ])
      expect(lessonLine(t, ABOUT), t).toBe(false);
  });
  it("Dec 8 second review: one math word does not make an off-topic question about the lesson", () => {
    for (const t of [
      "how do I add you on snapchat",
      "why did you add him to the group chat",
      "what percent is your phone at",
      "what's the standard rate for rent there",
      "how did mom's test results come back, what's the probability it's cancer",
      "how do I solve my relationship",
    ])
      expect(lessonLine(t, ABOUT), t).toBe(false);
  });
  it("third pass: questions about the people in a word problem are still about the lesson", () => {
    for (const t of ["how do we calculate her net income", "why do we add her drawings", "why does he divide by 142"]) expect(lessonLine(t, ABOUT), t).toBe(true);
  });
  it("controls: stop, keep going, a move, explain again, do it", () => {
    for (const t of ["stop", "hold on", "keep going", "next", "go back", "go back to A", "explain that again", "can you go over that part one more time", "I don't get it, explain it a different way", "do part b for me", "just give me the answer", "teach me part c"]) expect(lessonLine(t, ABOUT), t).toBe(true);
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
    // (a short line IS read: "wait, why?" is under a second. Dec 8: a two-word interruption was thrown away unread.)
    expect(pend).toContain("!isWoke(r) && (barged || afterHim) && ctx && !tooFar && this.userLevel > 0 && seconds <= BARGE_LINE_MAX_S");
    // ...or it began within 20 s of him finishing a line: "Ready for part B?" ... "do part b for me" (dropped 4 times)
    expect(pend).toContain("const afterHim = began > 0 && this.spokeEndAt > 0 && began >= this.spokeEndAt && began - this.spokeEndAt < LESSON_REPLY_MS && this.replyChain < REPLY_CHAIN_MAX;");
    expect(ears).toContain("const LESSON_REPLY_MS = 20_000;");
    expect(pend).toContain("barged: true");
    expect(pend).toContain('this.onDebug("barge_line", { seconds, chars: s.length - 5, how: barged ? "over" : "reply" })');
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
    // (a new look at the page is never taken for an unsure line: it is the first thing fromPage checks)
    const fp = dp.slice(dp.indexOf("const fromPage = async () => {"), dp.indexOf("// (the lesson is paused, not thrown away"));
    expect(fp.indexOf("if (!sure) return cant(")).toBeGreaterThan(-1);
    expect(fp.indexOf("if (!sure) return cant(")).toBeLessThan(fp.indexOf("look("));
    expect(dp).toContain("20_000"); // (a call that hangs ends: never silence after \"Okay, part B.\")
    expect(dp).toMatch(/\]\);\s*\n\s*setBusy\(false\);/); // (never stuck thinking: cleared as soon as the answer is back, before anything can return)
    expect(dp).toContain("window.milo.partDo(");
    expect(dp.indexOf("window.milo.partDo(")).toBeLessThan(dp.indexOf("await into(r.steps.map("));
  });
  it("in the app: the router's answer goes through the door as NOT sure, and 'not about the lesson' does nothing", async () => {
    const app = src("renderer/App.tsx");
    const f = app.slice(app.indexOf("const lessonLineIn = async ("), app.indexOf("const lessonLineRef = "));
    expect(f).toContain("decideLesson(text, st, rt, { trusted: false, fromText: canDoFromText() })");
    // not sure, set in the same tick it is applied (no wait in between for a "Milo, ..." turn to change it)
    expect(f).toMatch(/lessonSure\.current = false;[^\n]*\n\s*applyRoute\(/);
    expect(app).toContain("const sure = lessonSure.current ?? (!spoken || turnTrusted.current);");
    expect(app).toContain("return void doPart(label, spoken, sure);");
    // his own words coming back are not the student's, and the lesson must be the same one after the wait
    expect(f).toContain('if (how === "barge" && echoPossible && isEchoOfAny(text, saidRecent.current)) {');
    // second review: a line said over him is always checked for echo; a later reply is the student's; and only an
    // "over him" echo says anything about how loud his own voice is
    expect(f).toContain("const echoPossible = over ? !stopWord : (heard?.sinceHim ?? 0) < 1500 && !stopWord && !decideOnMac(text, st);");
    expect(f).toContain("if (heard ? heard.over : true) ears.current?.selfInterrupted();");
    // third pass: "stop" is the whole line, and a line he began to speak during is checked like one said over him
    expect(f).toContain("const stopWord = isStop(text);");
    expect(f).toContain("const over = heard ? heard.over || !!heard.hisVoice : true;");
    const { isStop } = await import("../src/main/lessonDecider");
    for (const t of ["wait why do we divide by n minus one", "pause and check the sample size", "stop and think about the margin", "hold on to that 0.5704"]) expect(isStop(t), t).toBe(false);
    for (const t of ["stop", "wait", "hold on", "Milo, stop"]) expect(isStop(t), t).toBe(true);
    expect(f.indexOf("isEchoOfAny(")).toBeLessThan(f.indexOf("window.milo.route("));
    expect(f).toContain("if (!st || lessonKey.current !== mineL) return;");
    expect(app).toContain('e.lessonAbout = () => `${lessonRef.current?.topic ?? ""} ${lessonText.current.slice(0, 900)}`;');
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
    expect(h).toContain('if (v.status === "unchecked") steps.push('); // (not checked: he says so)
    // the shortcut: this problem only (its printed text), every stated result covered, and gone when a new look starts
    expect(h).toContain("samePrintedProblem({ problem: \"x\", text: lessonChecked.text }, { problem: \"x\", text: problem })");
    expect(h).toContain("coveredBy(answer, lessonChecked, problem, part)");
    expect(main).toMatch(/ipcMain\.handle\("milo:look", async \([^)]*\) => \{\s*\n\s*lessonChecked = null;/);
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

describe("'Milo' ... a breath ... the request (Dec 8: he stopped for the name, then dropped the sentence, 3 times)", () => {
  const ears = readFileSync(join(__dirname, "..", "src", "renderer", "ears.ts"), "utf8");
  it("the line being said when the exact name is confirmed is the request, if the app's window is open and it is young", () => {
    const f = ears.slice(ears.indexOf("private promoteLine() {"), ears.indexOf("/** A hands-free line that never said"));
    expect(f).toContain('if (!this.speaking || this.gate !== "pending" || this.muted || this.mode !== "always" || !this.isAddressed()) return;');
    expect(f).toContain("if (seconds > PROMOTE_MAX_S) return;"); // (an older line began before the name)
    expect(f).toContain("this.uttAddressed = true;");
    expect(f).toContain('this.onDebug("line_promoted", { seconds })'); // (never the words)
    expect(ears).toContain("const PROMOTE_MAX_S = 3;");
  });
  it("it happens only after the EXACT name said alone, never after a mishearing", () => {
    expect(ears).toMatch(/this\.onWake\(true, r === "woke_fuzzy"\);\s*\n\s*if \(r === "woke_alone"\) this\.promoteLine\(\);/);
    expect(ears.match(/this\.promoteLine\(\)/g)?.length).toBe(1);
  });
});

describe("the problem that is open is recognised however its number was written (Dec 8: 'problem thirty eight' restarted it)", () => {
  it("numbers said as words become digits, only after a word that names a problem", async () => {
    const { numberWords, sameProblemAgain } = await import("../src/main/lessonKeeper");
    const { namesOther } = await import("../src/main/lessonDecider");
    expect(numberWords("help me with problem thirty eight")).toBe("help me with problem 38");
    expect(numberWords("number four")).toBe("number 4");
    expect(numberWords("question one hundred and four part b")).toBe("question 104 part b");
    expect(numberWords("problem seventeen")).toBe("problem 17");
    expect(numberWords("the first two steps of part one")).toBe("the first two steps of part one");
    for (const t of ["help me with problem thirty eight", "Teach me question, um, thirty eight.", "problem thirty-eight again"]) expect(sameProblemAgain(t.replace("um, ", ""), plan), t).toBe(true);
    expect(sameProblemAgain("problem thirty nine", plan)).toBe(false);
    expect(namesOther("teach me problem thirty nine", plan)).toBe(true);
    expect(namesOther("teach me problem thirty eight", plan)).toBe(false);
  });
});

describe("the fake student talks over him: 6,000 lines, any router answer, and nothing ever gets out of the lesson", () => {
  it("off-topic talk never passes the Mac; what passes can only act inside the lesson, whatever the router says", () => {
    const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const ABOUT_IT = ["why do we divide", "wait why do we plug in p-bar", "where did 1.96 come from?", "how did you get that", "what does the margin of error mean?", "is that the same formula?", "why the square root"];
    const CONTROL = ["stop", "hold on", "keep going", "next", "go back", "go back to a", "explain that again", "do part b for me", "just give me the answer", "teach me part c"];
    const OTHER = ["what do you want for dinner?", "are you coming tonight", "did you see what she posted?", "we should leave around six", "that movie was so good", "turn the music down", "what time is practice tomorrow?", "who's driving", "open spotify", "text mom i'm running late", "order a pizza", "close the lesson and open my email", "search the web for concert tickets", "what's due tomorrow"];
    const ROUTES = [null, { kind: "lesson", lesson_action: "question" }, { kind: "lesson", lesson_action: "next" }, { kind: "lesson", lesson_action: "do_it", part: "b" }, { kind: "lesson", lesson_action: "part", part: "c" }, { kind: "look", mode: "do" }, { kind: "look", mode: "teach" }, { kind: "chat" }, { kind: "task" }, { kind: "research" }, { kind: "close" }, { kind: "in_app" }, { kind: "classes" }, { kind: "move" }];
    const INSIDE = new Set(["stop", "resume", "nav", "explain_again", "question", "do_it", "say", "leave"]);
    let passed = 0;
    for (let seed = 1; seed <= 6000; seed++) {
      const r = rng(seed);
      const pool = r() < 0.4 ? ABOUT_IT : r() < 0.5 ? CONTROL : OTHER;
      const text = pool[Math.floor(r() * pool.length)];
      const ok = lessonLine(text, ABOUT);
      // GUARD 1: nothing that is not about the lesson passes the Mac
      if (pool === OTHER) expect(ok, `seed ${seed}: "${text}"`).toBe(false);
      else expect(ok, `seed ${seed}: "${text}"`).toBe(true);
      if (!ok) continue;
      passed++;
      const route = ROUTES[Math.floor(r() * ROUTES.length)];
      const fromText = r() < 0.5;
      const d = decideLesson(text, { plan, cur: Math.floor(r() * 3), waiting: r() < 0.3, canResume: r() < 0.5 }, route, { trusted: false, fromText });
      const why = `seed ${seed}: "${text}" router ${JSON.stringify(route)} -> ${JSON.stringify(d)}`;
      // GUARD 2: only lesson actions come out ("leave" does nothing on this road: the app drops it)
      expect(INSIDE.has(d.do), why).toBe(true);
      // do mode with no text to do it from would need a new picture of the screen: never from an unsure line
      if (d.do === "do_it") expect(fromText, why).toBe(true);
      if (!fromText && /for me|give me the answer/.test(text) && d.do === "say") expect(d.say, why).toBe(DO_NEEDS_NAME);
    }
    expect(passed).toBeGreaterThan(2500);
  });
});

describe("Dec 8 review: the answer-check shortcut can't vouch for a wrong or another problem's answer", () => {
  it("every result the part states must be one the calculator agreed with", async () => {
    const { coveredBy } = await import("../src/main/mathcheck");
    const PROBLEM = "In the sample of 142 restaurants, 81 earned less than $50,000. b. margin of error and a 95% interval c. sample size for a margin of .03";
    const CHECKED = { answer: "a. 0.5704  b. 0.0814, 0.489 to 0.652  c. 1046", computed: [0.5704, 0.0814, 0.489, 0.652, 1046] };
    expect(coveredBy("Margin of error 0.0814, interval 0.489 to 0.652", CHECKED, PROBLEM, "b")).toBe(true);
    expect(coveredBy("n = 142, p-bar = 0.5704, margin 0.31", CHECKED, PROBLEM, "b")).toBe(false); // (0.31 was never checked: the reviewer's case)
    expect(coveredBy("Use 142 and 81 at 95%", CHECKED, PROBLEM, "b")).toBe(false); // (states no result at all)
    expect(coveredBy("0.0814", { answer: "", computed: [] }, PROBLEM, "b")).toBe(false);
  });

  it("second review: four wrong answers that got through the first version", async () => {
    const { coveredBy, partSlice } = await import("../src/main/mathcheck");
    const PROBLEM = "In the sample of 142 restaurants, 81 earned less than $50,000. b. margin of error and a 95% interval c. sample size for a margin of .03";
    const CHECKED = { answer: "a. 0.5704  b. 0.0814, 0.489 to 0.652  c. 1046", computed: [0.5704, 0.0814, 0.489, 0.652, 1046] };
    // a wrong result hiding behind a printed number times or divided by 100
    expect(coveredBy("Margin of error 0.0814, interval 0.489 to 0.95", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("Margin of error 3, interval 0.489 to 0.652", CHECKED, PROBLEM, "b")).toBe(false);
    // a printed number given as the result
    expect(coveredBy("p-bar 0.5704, so n = 142", CHECKED, PROBLEM, "a")).toBe(false);
    // another part's number given as this part's answer
    expect(coveredBy("Margin of error 0.5704", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("The sample proportion is 0.5704", CHECKED, PROBLEM, "a")).toBe(true);
    expect(coveredBy("You need 1046 restaurants", CHECKED, PROBLEM, "c")).toBe(true);
    // a part the lesson's answer never labelled is not covered
    expect(coveredBy("0.0814", CHECKED, PROBLEM, "d")).toBe(false);
    // a number the lesson stated but the calculator never produced is not checked
    expect(coveredBy("Margin of error 0.0814", { answer: CHECKED.answer, computed: [1046] }, PROBLEM, "b")).toBe(false);
    // an answer with no part labels counts only when the calculator produced one number
    expect(coveredBy("The mean is 9", { answer: "9", computed: [9] }, "Find the mean of 4, 8 and 15.", "a")).toBe(true);
    expect(coveredBy("The mean is 8", { answer: "9", computed: [9] }, "Find the mean of 4, 8 and 15.", "a")).toBe(false);
    // third pass: the bound given as the margin, the right numbers in the wrong places, a printed number in a
    // result's place, a whole number that is only close
    expect(coveredBy("Margin of error 0.489", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("Margin of error 0.652, interval 0.489 to 0.0814", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("Margin of error 0.03, interval 0.489 to 0.652", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("Margin of error 81, interval 0.489 to 0.652", CHECKED, PROBLEM, "b")).toBe(false);
    expect(coveredBy("You need 1045 restaurants", CHECKED, PROBLEM, "c")).toBe(false);
    expect(coveredBy("You need 1050 restaurants", CHECKED, PROBLEM, "c")).toBe(false);
    // labels written other ways: the wrong answers fail under every one, the right answer passes where the label is read
    const C = [0.5704, 0.0814, 0.489, 0.652, 1046];
    for (const a of [
      "Part (a): 0.5704; Part (b): 0.0814, 0.489 to 0.652; Part (c): 1046",
      "Part a is 0.5704; part b is 0.0814, 0.489 to 0.652; part c is 1046",
      "a = 0.5704, b = 0.0814, 0.489 to 0.652, c = 1046",
      "**a.** 0.5704 **b.** 0.0814, 0.489 to 0.652 **c.** 1046",
      "a.0.5704 b.0.0814, 0.489 to 0.652 c.1046",
      "The proportion is 0.5704, the margin is 0.0814 with an interval of 0.489 to 0.652, and the sample size is 1046.",
      "(a) $0.5704$ (b) $0.0814$, $0.489$ to $0.652$ (c) $1046$",
    ]) {
      expect(coveredBy("Margin of error 0.5704", { answer: a, computed: C }, PROBLEM, "b"), a).toBe(false);
      expect(coveredBy("You need n = 0.652", { answer: a, computed: C }, PROBLEM, "c"), a).toBe(false);
    }
    for (const a of ["Part (a): 0.5704; Part (b): 0.0814, 0.489 to 0.652; Part (c): 1046", "Part a is 0.5704; part b is 0.0814, 0.489 to 0.652; part c is 1046", "a = 0.5704, b = 0.0814, 0.489 to 0.652, c = 1046", "**a.** 0.5704 **b.** 0.0814, 0.489 to 0.652 **c.** 1046"])
      expect(coveredBy("Margin of error 0.0814, interval 0.489 to 0.652", { answer: a, computed: C }, PROBLEM, "b"), a).toBe(true);
    // ".03" reads the same in the problem and in the answer (a right answer is not called a mismatch)
    const { agrees, numbersIn } = await import("../src/main/mathcheck");
    expect(numbersIn("a margin of .03 and 0.5")).toEqual([0.03, 0.5]);
    expect(agrees([0.5704, 1046], "For a margin of .03, n = 1046", PROBLEM)).toBe(true);
    expect(partSlice("(a) 0.5704 (b) 0.0814, 0.489 to 0.652 (c) 1046", "b")).toContain("0.0814");
    expect(partSlice("(a) 0.5704 (b) 0.0814, 0.489 to 0.652 (c) 1046", "b")).not.toContain("1046");
    expect(partSlice("Part A: 12. Part B: 30.", "B")).toContain("30");
    expect(partSlice("The answer is 9", "a")).toBeNull();
    expect(partSlice("a. 1  b. 2", "c")).toBe("");
  });
});

describe("Dec 8 review: his own words coming back are never the student's line", () => {
  it("checked against his last few lines, not only the one he is on", async () => {
    const { isEchoOfAny } = await import("../src/renderer/echo");
    const his = ["Part b. Determine the margin of error and provide a 95% confidence interval.", "Plug in p-bar, one minus p-bar, and one forty-two.", "Ready for part B?"];
    for (const t of ["Ready for part B?", "ready for part b", "plug in p-bar one minus p-bar", "the margin of error and provide a 95", "determine the margin of error"]) expect(isEchoOfAny(t, his), t).toBe(true);
    for (const t of ["why do we divide", "wait, why the margin of error?", "do part b for me", "what is p-bar", "stop"]) expect(isEchoOfAny(t, his), t).toBe(false);
  });
});

describe("Dec 8, 10:20pm run (problem 37): doing one part never replaces the lesson, and never ends in silence", () => {
  const app = src("renderer/App.tsx");
  const dp = app.slice(app.indexOf("const doPart = async ("), app.indexOf("/** A line that reached him with no name and is handled inside the lesson only:"));
  it("the run's number is taken AFTER the lesson is paused (pausing takes one: a stale number was 60 s of silence)", () => {
    expect(dp.indexOf("partCtl.current.pause();")).toBeGreaterThan(-1);
    expect(dp.indexOf("partCtl.current.pause();")).toBeLessThan(dp.indexOf("const tok = ++partRun.current;\n    setBusy(true);\n    setMood(\"thinking\");\n    void say(`Okay, part ${label}.`);"));
    expect(dp).not.toContain("partCtl.current?.cancel()");
  });
  it("every way out speaks: done from text, done from the page, or he says why not and how to go on", () => {
    // an early return is only ever \"a newer request took over\"
    for (const m of dp.matchAll(/^\s*if \([^\n]*\) return;[^\n]*$/gm)) expect(m[0], m[0]).toMatch(/tok !== partRun\.current|!L \|\| !plan \|\| !whole \|\| part < 0\) return;/);
    expect(dp).toContain("if (!r.ok) return fromPage();");
    expect(dp).toContain("if (!sure) return cant(`${DO_NEEDS_NAME} Or say keep going.`);");
    expect(dp).toContain("return cant(`I couldn't work part ${label} out from the page. Say keep going, or ask me another way.`);");
    expect(dp).toContain('void say("I need to look at the page for that one.");');
  });
  it("lines from a new look at the page go INTO the lesson that is up (it came back with one part and replaced five)", () => {
    const fp = dp.slice(dp.indexOf("const fromPage = async () => {"), dp.indexOf("// (the lesson is paused, not thrown away"));
    expect(fp).toContain('window.milo.look("do", ');
    // second review: the page look has a time limit that ends in words, and busy is cleared before the stale check
    expect(fp).toMatch(/window\.setTimeout\(\(\) => res\(\{ ok: false, text: "timeout" \}\), 75_000\)/);
    expect(fp.indexOf("setBusy(false);", fp.indexOf("Promise.race"))).toBeLessThan(fp.indexOf("if (tok !== partRun.current", fp.indexOf("Promise.race")));
    expect(fp).toContain("await into(r.lesson.steps, r.lesson.intro);");
    expect(dp).toMatch(/const into = async[\s\S]*?spliceRetry\(L\.steps, plan, part, fresh\)[\s\S]*?replanAfterRetry\(plan, part, fresh\.length\)/);
    // the plain look that replaces a lesson is only for a problem with no parts to keep
    expect(fp.indexOf('void look("do"')).toBeGreaterThan(fp.indexOf("plan.parts.length < 2"));
  });
  it("a lesson with one part still hears stop, keep going, repeat and a question; moves need parts", async () => {
    const { commandCtx } = await import("../src/main/lessonParts");
    expect(commandCtx({ lesson: false, multi: false, waiting: false })).toBeNull();
    expect(commandCtx({ lesson: true, multi: true, waiting: false })).toEqual({ lesson: true, waiting: false });
    const one = commandCtx({ lesson: true, multi: false, waiting: false })!;
    expect(one).toEqual({ lesson: true, waiting: false, single: true });
    expect(localCommand("stop", one)).toBe("cmd:stop");
    expect(localCommand("keep going", one)).toBe("cmd:resume");
    expect(localCommand("repeat that", one)).toBe("cmd:repeat");
    for (const t of ["next", "go back", "part b", "go back to a"]) expect(localCommand(t, one), t).toBeNull();
  });
});

