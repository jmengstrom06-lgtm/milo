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

// Dec 11 review of PR #176: room talk with pointing words or numbers that got through the first version of the
// narrowed rule (or main). None may pass, in either kind of lesson.
const REVIEW_DEC11 = ["Did that number call you back?", "Is this number spam?", "is this number yours", "Did it fix the problem?", "Is that the problem?", "is this the problem with the dishwasher", "did that fix the problem with the wifi", "was that the answer on the chem quiz", "Is that the final answer from the landlord?", "should that be the next step with the lease", "Is that part 2 of the show?", "is part a of the movie good", "dude it's 3 am why are you still up?", "are you serious, why is it 95 degrees in here?", "is that why you got 3 tickets", "did you see how they scored 38", "you owe me 20 bucks how are you broke?", "it's already 2, how are you not ready?", "why did you give that answer to the cop", "what was that answer you gave in the interview", "what's the final answer on the apartment", "what's the problem with the wifi", "what's the problem with jessica", "what's the next step with the lease", "what was the answer on the chem quiz", "what's the answer to the venmo request", "how do I fix the problem with my paycheck", "what's that number on the fridge", "which step are you on in the recipe", "why is the answer always no with you", "why is it 3 already", "how are there 142 people at this party", "why did they lose by 38", "What's the next step with the IRS?", "what's the next step with my ex", "What's the next step for the job?", "what's the next step at work", "why do I owe the IRS that number?", "how do I pay the IRS that number", "Why did the cop want that number?", "why did my ex ask for that number", "why did Sam get that number", "What did the lab say the answer was?", "what's the answer on the DUI", "What was the answer from the VA?", "why is that number on my tax", "how did 911 get that number"];
// Dec 12, third review of PR #176: study words that also name everyday places and things, initials and grades,
// names in another script, "step" the verb, and short lines with a part name that aren't moves. None may pass.
const REVIEW_DEC12 = ["why did you get that number at the bar", "what's the next step at the bar", "why is that number on the check", "why did you write a check for that number", "how did you get that part in the show", "what's the next step for the show", "what was the answer on the final", "what's the next step for the final round", "what's that number on the hat", "how are there 142 at the bar", "why did you get 142 at the bar", "why did 李明 get that number", "why did мама get that number", "what's the next step with 妈妈", "why did Zoë get that number", "why did D get that number", "how did h get that number", "why did you get a b on that part", "how did we get a b on that step", "why did you step out", "where did you step out to", "why did you step out of the final", "was part a pregnant", "did you see part 2 yet", "why is part b so expensive", "there's no part c", "is two problems enough for part a",
  // Dec 12, fourth review: "do ... for me" and "I don't get it ..." inside longer talk (on main too), part talk
  // between people, a comma that isn't a thousands comma, an emoji in place of a name
  "my boyfriend won't do anything for me", "I can't do anything for me right now, my mom is in the hospital", "complete the form for me with my social security number", "do the dishes for me, I'm going to my therapist", "work out a payment plan for me with the bank", "she said she'd answer the phone for me but she didn't", "please finish the laundry for me before mom gets home", "you never do anything nice for me", "nobody would do that for me", "I don't get it, why is my mom so mad at me", "i still don't understand that, she broke up with me over text", "try a different approach with your girlfriend", "give me another example of when he lied to you", "I didn't see that, was the cop still there", "use a different way to get to the hospital please", "there's another way to the bar, try it", "can i help you with part b", "do you need help with part b", "you do part a i do part b", "let me show you part 2", "i want to read part two", "i need part a", "do you want part b", "why is it 1,42", "why did 🍺 get that number"];
const src = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");
const BOX = { x: 0, y: 0, width: 10, height: 10 };
const plan: LessonPlan = { parts: ["A", "B", "C"].map((label, i) => ({ label, box: BOX, steps: [i], answer: "" })), order: [0, 1, 2], problem: "38", total: 3, note: "", why: "ok" };
const st = { plan, cur: 1, waiting: false, canResume: true };

describe("guard 1: this Mac lets a line through only when it is plainly about the lesson", () => {
  it("questions about the work, in the words students use", () => {
    // Dec 11 (Jake): until the sorter is ready, only questions that point at the step or ask about a number pass
    for (const t of ["why do we plug in p-bar", "Where did 1.96 come from?", "how did you get that number", "is that the same formula as before?", "why is the proportion 81 over 142?", "what's the formula for part b", "is that the final answer?", "why that step"]) expect(lessonLine(t, ABOUT), t).toBe(true);
    // ...and general questions about the work need his name for now (they shared words with the problem, which also
    // let room talk through: "how much did my car depreciate this year" in an accounting lesson)
    for (const t of ["Wait, why do we divide?", "What does the margin of error mean?", "why the square root", "what is a point estimate?", "How many restaurants were in the sample again?", "How do you get the margin?", "wait why do we multiply by that"]) expect(lessonLine(t, ABOUT), t).toBe(false);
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
      "why does she get an equal share",
      "why does he think her test came back positive, what's the probability she's pregnant",
      "what's the probability he texts her back",
      "how do I add her on linkedin",
      "what percent chance does he like me",
      "why did he add her on facebook",
      "what fraction of her paycheck goes to him",
    ])
      expect(lessonLine(t, ABOUT), t).toBe(false);
  });
  it("questions about the people in the word problem, and room talk with study words, need his name for now", () => {
    const MARIA = "Accrual accounting. Maria runs a bakery. Her net income is revenue minus her expenses; her drawings reduce her capital. Compute her net income and ending capital for the 142 orders.";
    // (Dec 11: these need his name until the sorter is ready: "her" / "he" can't be told from room talk by words)
    for (const t of REVIEW_DEC11) {
      expect(lessonLine(t, ABOUT), t).toBe(false);
      expect(lessonLine(t, MARIA), t).toBe(false);
    }
    // and the real ones the review checked still work: "where did 4,500 come from" with $4,500 on the page, said with
    // or without the comma
    expect(lessonLine("Where did 4,500 come from?", "Wages of $4,500 were earned but not paid.")).toBe(true);
    expect(lessonLine("why is it 4500?", "Wages of $4,500 were earned but not paid.")).toBe(true);
    expect(lessonLine("why is it 4,500", "Wages of $4,500 were earned but not paid.")).toBe(true);
    expect(lessonLine("why is the profit 50,000 last year", ABOUT)).toBe(true);
    // Dec 12: none of the third review's lines pass, in either lesson, or with no lesson words at all (a "p-bar"
    // printed on the page doesn't make "at the bar" a lesson word)
    for (const t of REVIEW_DEC12)
      for (const a of [ABOUT, MARIA, "Wages of $4,500 were earned but not paid.", "", "Use p-bar and the square root. Round to the final answer."]) expect(lessonLine(t, a), `${t} | ${a.slice(0, 20)}`).toBe(false);
    // ...and the pairs still work where they mean the work
    for (const t of ["why do we plug in p-bar", "is that your final answer", "why did we round that number", "why is that number the same as before", "why is it the same formula as before", "what's the next step for part b"]) expect(lessonLine(t, ABOUT), t).toBe(true);
    // a word that only starts like a page word is not that word ("expensive" is not "expenses")
    expect(lessonLine("why is that part so expensive", MARIA)).toBe(false);
    // (known limit, Dec 11 review: room talk built from the page's own words, e.g. "why did you order that part" when
    //  the problem says "orders", can't be told apart by words. That is the sorter's job.)
    expect(lessonLine("so is that the final answer", ABOUT)).toBe(true);
    expect(lessonLine("and is that the answer", ABOUT)).toBe(true);
    for (const t of ["how do we calculate her net income", "why do we add her drawings", "why do we subtract her expenses", "why does he divide by 142"]) expect(lessonLine(t, MARIA), t).toBe(false);
  });
  it("controls: stop, keep going, a move, explain again, do it", () => {
    for (const t of ["stop", "hold on", "keep going", "next", "go back", "go back to A", "explain that again", "can you go over that part one more time", "I don't get it, explain it a different way", "do part b for me", "just give me the answer", "teach me part c", "Skip to part C.", "No, I said part C.", "Actually, just do part C.", "go to part 2", "can you do part b for me", "do my homework for me", "I still don't get it", "give me another example", "explain it in simpler terms"]) expect(lessonLine(t, ABOUT), t).toBe(true);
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
    // (L2, Dec 12: everyday side talk is filtered out before the lesson-line judge)
    expect(gate).toMatch(/r === "no" && cmds\?\.lesson && cmds\.barged === true && \(\(!sideTalk\(text, cmds\) && lessonLine\(text, cmds\.about \?\? ""\)\) \|\| \(!!cmds\.answer && answerLine\(/);
    expect(gate).toContain('result: said ? "said" : r'); // (the log never shows the words)
    const ears = src("renderer/ears.ts");
    const pend = ears.slice(ears.indexOf("He was talked over during a lesson, by a voice at the student's usual level"), ears.indexOf('if (!isWoke(r)) return drop(tooShort ? "too_short" : tooFar ? "too_quiet_not_you" : "no_wake_word");\n        if (r === "woke_alone"'));
    // guard 3: a voice much quieter than the student's (tooFar), a cough (tooShort) or a speech is never read
    // (a short line IS read: "wait, why?" is under a second. Dec 8: a two-word interruption was thrown away unread.)
    expect(pend).toContain("!isWoke(r) && (barged || afterHim) && ctx && !tooFar && this.userLevel > 0 && seconds <= BARGE_LINE_MAX_S");
    // ...or it began within 20 s of him finishing a line: "Ready for part B?" ... "do part b for me" (dropped 4 times)
    // (L1, Dec 12: judged by "he just finished" as it was when the line began)
    expect(pend).toContain("const afterHim = inAnswer || (began > 0 && spokeEnd > 0 && began >= spokeEnd && began - spokeEnd < LESSON_REPLY_MS && this.replyChain < REPLY_CHAIN_MAX);");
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
    // (L1, Dec 12: the echo rule is one pure function in src/renderer/echo.ts, lessonLineEcho)
    expect(f).toContain('if (how === "barge" && lessonLineEcho(text, saidRecent.current, heard, st)) {');
    const echoSrc = src("renderer/echo.ts");
    const rule = echoSrc.slice(echoSrc.indexOf("export function lessonLineEcho("));
    // second review: a line said over him is always checked for echo; a later reply is the student's; and only an
    // "over him" echo says anything about how loud his own voice is
    expect(rule).toContain("if (over) return !stopWord && isEchoOfAny(text, his);");
    expect(rule).toContain("if ((heard?.sinceHim ?? 0) >= 1500 || stopWord || decideOnMac(text, st)) return false;");
    expect(f).toContain("if (heard ? heard.over : true) ears.current?.selfInterrupted();");
    // third pass: "stop" is the whole line, and a line he began to speak during is checked like one said over him
    expect(rule).toContain("const stopWord = isStop(text);");
    expect(rule).toContain("const over = heard ? heard.over || !!heard.hisVoice : true;");
    expect(f).toContain("const over = heard ? heard.over || !!heard.hisVoice : true;");
    const { isStop } = await import("../src/main/lessonDecider");
    for (const t of ["wait why do we divide by n minus one", "pause and check the sample size", "stop and think about the margin", "hold on to that 0.5704"]) expect(isStop(t), t).toBe(false);
    for (const t of ["stop", "wait", "hold on", "Milo, stop"]) expect(isStop(t), t).toBe(true);
    expect(f.indexOf("lessonLineEcho(")).toBeGreaterThan(-1);
    expect(f.indexOf("lessonLineEcho(")).toBeLessThan(f.indexOf("window.milo.route("));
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
    const brain = src("main/brain.ts");
    const f = brain.slice(brain.indexOf("export async function doPartFromText("), brain.indexOf("export async function teachFromScreen("));
    expect(f).not.toContain('type: "image"');
  });
});

describe("'keep going' is a command the Mac hears (it sat on a card for 4 s twice, and was missed once)", () => {
  it("heard with no name while a lesson is up, alone or with whisper's padding", () => {
    const ctx = { lesson: true, waiting: false };
    for (const t of ["Keep going.", "keep going", "Continue.", "okay keep going", "Keep going! Thank you."]) expect(localCommand(t, ctx), t).toBe("cmd:resume");
    // (L2, Dec 12, Jake: a bare "go on" is everyday talk; it needs "Milo" unless he is waiting on his own question)
    expect(localCommand("go on", ctx)).toBeNull();
    expect(localCommand("go on", { lesson: true, waiting: true })).toBe("cmd:resume");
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
    // (Dec 11: only the kinds that still pass without his name: pointing at the step or at a number)
    const ABOUT_IT = ["wait why do we plug in p-bar", "where did 1.96 come from?", "how did you get that", "is that the same formula?", "is that the final answer", "why that step", "what's the formula for part b"];
    const CONTROL = ["stop", "hold on", "keep going", "next", "go back", "go back to a", "explain that again", "do part b for me", "just give me the answer", "teach me part c"];
    const OTHER = [...REVIEW_DEC11, "what do you want for dinner?", "are you coming tonight", "did you see what she posted?", "we should leave around six", "that movie was so good", "turn the music down", "what time is practice tomorrow?", "who's driving", "open spotify", "text mom i'm running late", "order a pizza", "close the lesson and open my email", "search the web for concert tickets", "what's due tomorrow"];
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

describe("do a part: always the calculator (the shortcut three reviews broke is gone)", () => {
  it("no part answer stands on an earlier check", () => {
    const main = src("main/main.ts");
    const h = main.slice(main.indexOf('ipcMain.handle("milo:part-do"'), main.indexOf('ipcMain.handle("milo:look"'));
    expect(main).not.toMatch(/lessonChecked|coveredBy/);
    expect(h).toContain("const v = await checkMath(");
    expect(h.indexOf("return { ok: true as const, steps, answer };")).toBeGreaterThan(h.indexOf("const v = await checkMath("));
    expect(h.match(/return \{ ok: true as const/g)?.length).toBe(1); // one way out with an answer, and it is after the check
  });
  it("numbers read the same in the problem and the answer", async () => {
    const { agrees, numbersIn } = await import("../src/main/mathcheck");
    const PROBLEM = "In the sample of 142 restaurants, 81 earned less than $50,000. b. margin of error and a 95% interval c. sample size for a margin of .03";
    expect(numbersIn("a margin of .03 and 0.5")).toEqual([0.03, 0.5]);
    expect(numbersIn("p<.05, -.5, $.03, x=.5")).toEqual([0.05, -0.5, 0.03, 0.5]);
    expect(agrees([0.5704, 1046], "For a margin of .03, n = 1046", PROBLEM)).toBe(true);
    // abbreviations are not decimals
    expect(numbersIn("No.5 of 12")).toEqual([5, 12]);
    expect(numbersIn("see p.12")).toEqual([12]);
    expect(numbersIn("a.0.5704 b.0.0814 c.1046")).toEqual([0.5704, 0.0814, 1046]);
    expect(numbersIn("is 5.3 apples, v1.2.3")).toEqual(numbersIn("is 5.3 apples, v1.2.3"));
    // the typographic minus is a minus: a wrong sign is a mismatch
    expect(numbersIn("x = \u22123")).toEqual([-3]);
    expect(agrees([3], "x = \u22123")).toBe(false);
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

