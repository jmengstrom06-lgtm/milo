// Fixes from the health review of Milo on the desktop (Dec 29). Numbers = the findings.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ tools: {} as Record<string, () => unknown>, web: [] as unknown[][], ext: [] as [string, any][], page: {} as any }));
vi.mock("../src/main/brain", () => ({
  persona: () => "",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (_b: unknown, name: string) => h.tools[name]?.() ?? { ok: false, text: "down" },
  webActions: async () => ({ ok: true, data: h.web.shift() ?? [{ action: "done", text: "ok" }] }),
}));
vi.mock("../src/main/bridge", () => ({ bridgeConnected: () => true, call: async (cmd: string, args: any) => (h.ext.push([cmd, args]), cmd === "snapshot" ? h.page : cmd === "tabs" ? [] : cmd === "navigate" ? ((h.page = { ...h.page, url: args.url, title: "Grades" }), {}) : {}) }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {} }));
vi.mock("../src/main/recipes", async (orig) => ({ ...(await orig<object>()), verifyRecipe: () => {}, failRecipe: () => {}, recipeFor: () => null, saveRecipe: () => {} }));
vi.mock("../src/main/profile", () => ({ profileText: () => "", getProfile: () => null }));

import { asksToTake, liveAttempt, onlyPractice } from "../src/main/theirTest";
import { IS_IT_REAL, takeWord } from "../src/main/testWord";
import { resumeJob, startJob, type JobDeps } from "../src/main/jobs";
import { runWebTask } from "../src/main/webagent";
import { keepsChanges, parseAnswer, parseOfferAnswer, parseRemember } from "../src/renderer/decide";
import { parse } from "../src/renderer/commands";

const APP = readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
/** A piece of App.tsx by its first and last words. */
const cut = (from: string, to: string) => {
  const i = APP.indexOf(from), j = APP.indexOf(to, i);
  expect(i, from).toBeGreaterThan(0);
  expect(j, to).toBeGreaterThan(i);
  return APP.slice(i, j + to.length);
};
afterEach(() => ((h.tools = {}), (h.web = []), (h.ext = []), (h.page = {})));

describe("1, 7: a yes is nothing but a yes", () => {
  it.each(["please don't send it", "please don't", "yeah no", "ok never mind", "sure, never mind", "no", "go ahead and cancel it", "yes wait"])("no: %s", (t) => expect(parseAnswer(t)).toBe("no"));
  it.each(["sure, what's due tomorrow", "go ahead and quiz me", "sure, later", "please help me with bio", "ok make me flashcards", "yes but change the subject", "send it to my other professor", "i don't know"])("not an answer: %s", (t) => expect(parseAnswer(t)).toBeNull());
  it.each(["yes", "Yes, send it.", "yeah go ahead", "send it now please", "sure thing", "yes please do", "ok send it to her", "add it to my calendar", "looks good, send it", "yes that's right"])("yes: %s", (t) => expect(parseAnswer(t)).toBe("yes"));
  it("his own question before a click: the same rule", () => {
    const k = (t: string) => parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: "Want me to send it?" }).kind;
    expect(["yes", "send it", "okay"].map(k)).toEqual(["yes", "yes", "yes"]);
    expect([k("okay never mind"), k("please don't send it")]).toEqual(["no", "no"]);
    expect([k("sure, what's due"), k("okay quiz me")]).not.toContain("yes");
  });
  it("the changes to a paper: kept by words that keep them, never by a new request", () => {
    for (const t of ["accept", "keep them", "keep all", "yes", "looks good", "great", "apply the changes", "save it", "put them in", "yes keep it", "accept all"]) expect(keepsChanges(t), t).toBe(true);
    for (const t of ["great now make me flashcards", "yes but keep my title", "sure but shorten the intro", "ok what's due tomorrow", "save it as a pdf", "keep my title", "no"]) expect(keepsChanges(t), t).toBe(false);
  });
  it("the offer to start something", () => {
    for (const t of ["yes", "sure", "help me", "yeah let's do it together", "start it"]) expect(parseOfferAnswer(t), t).toBe("together");
    for (const t of ["sure, what's due tomorrow", "please don't", "go to my stats class", "start my bio lab"]) expect(parseOfferAnswer(t), t).not.toBe("together");
  });
  it("a waiting job asks the same rule", () => {
    const src = cut('if (j?.status === "needs_you" &&', ") {");
    expect(src).toContain('parseAnswer(text) === "yes"');
    const asked = new RegExp(/(\/\^\(\?:\(\?:yes.*?\$\/)/.exec(src)![1].slice(1, -1));
    for (const t of ["submit it", "approved"]) expect(asked.test(t), t).toBe(true);
    expect(asked.test("submit it and then what's due")).toBe(false);
  });
});

it("a very long line never holds him up", () => {
  const t0 = Date.now();
  for (const u of ["do the my this whole ", "do all of the questions on ", "take my a b c d ", "yes ", "help me do it ", "keep going "]) for (const f of [asksToTake, keepsChanges, parseOfferAnswer, parseAnswer]) f(u.repeat(3000) + "x!");
  expect(Date.now() - t0).toBeLessThan(1500);
});

describe("2: the see-through window lets go when nothing of his is under the mouse", () => {
  const run = (under: string | null, on: boolean, held = false) => {
    const calls: boolean[] = [];
    const js = cut("const letGo = useCallback(() => {", "}, [hover]);").replace("useCallback(", "(").replace(", [hover]);", ");");
    const el = (id: string) => ({ id });
    const doc: any = { documentElement: el("html"), body: el("body"), elementFromPoint: () => (under === null ? null : under === "body" ? doc.body : under === "html" ? doc.documentElement : el(under)) };
    new Function("mouseAt", "lastHover", "document", "hover", `${js}\nletGo();`)({ current: { x: 1, y: 1, held } }, { current: { on } }, doc, (v: boolean) => calls.push(v));
    return calls;
  };
  it("over nothing: clicks go through again", () => {
    for (const u of ["body", "html", "root", null]) expect(run(u, true), String(u)).toEqual([false]);
  });
  it("over him or a card, while dragging, or when it is already off: nothing changes", () => {
    expect(run("milo-wrap", true)).toEqual([]);
    expect(run("body", true, true)).toEqual([]);
    expect(run("body", false)).toEqual([]);
  });
  it("it looks after every change of what is shown, not only when the mouse moves", () => expect(APP).toContain("useEffect(() => letGo());"));
});

describe("4, 5: stop drops what is on its way, and nothing leaves him thinking", () => {
  const stop = (o: { lesson?: boolean; phase?: string; paper?: string; reading?: boolean }) => {
    const n = () => ({ current: 0 }), s: Record<string, any> = { stopRun: n(), loadRun: n(), studyRun: n(), runId: n(), partRun: n(), paperRun: n(), hwRun: n() };
    const did: string[] = [];
    const js = cut("const stopLoading = () => {", "\n  };").replace(/setMood\(\(m\) =>[^\n]*/, "").replace(/;$/, "");
    new Function("s", "o", "did", `const { stopRun, loadRun, studyRun, runId, partRun, paperRun, hwRun } = s; const progress = { current: { answered() {} } }, busy = true, sweep = null, lessonRef = { current: o.lesson ? {} : null }, writingOn = { current: !!o.reading }, paperRef = { current: o.paper ? { phase: o.paper } : null }, assign = o.phase ? { phase: o.phase } : null;
      const setBox = () => did.push("box"), setPaper = () => did.push("paper"), setWork = () => did.push("work"), setBusy = (v) => did.push("busy " + v);\n${js};\nstopLoading();`)(s, o, did);
    return { ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.current])), did };
  };
  it("a look, a plan, a quiz and a paper being read", () => {
    expect(stop({ reading: true, paper: "reading" })).toMatchObject({ runId: 1, loadRun: 1, hwRun: 1, paperRun: 1, stopRun: 1, did: ["box", "paper", "busy false"] });
    expect(stop({ phase: "reading" }).did).toContain("work");
  });
  it("a lesson that is up keeps its place, and a paper he is writing ends by its own stop", () => {
    expect(stop({ lesson: true })).toMatchObject({ runId: 0, partRun: 1 });
    expect(stop({ phase: "writing" })).toMatchObject({ hwRun: 0 });
    expect(stop({ paper: "review" }).did).not.toContain("paper");
  });
  it("stop, Escape and Pause all do it", () => {
    expect(cut('case "hush":', "return;")).toContain("stopHere();");
    expect(cut("const stopHere = () => {", "\n  };")).toContain("stopLoading();");
    expect(cut("const pauseLesson = () => {", "\n  };")).toContain("stopLoading();");
    expect(cut("else if (lesson) closeLesson();", "};")).toContain("stopLoadingRef.current()");
    expect(cut("window.milo.pause.onChange((p) => {", "} else {")).toContain("stopLoadingRef.current()");
  });
  it("whoever takes a look's place clears Thinking", () => {
    for (const from of ["const closeLesson = useCallback(() => {", "const runTask = useCallback(", "const runSweep = async (", "const closeOthers = () => {"]) expect(cut(from, "setBusy(false)").length, from).toBeLessThan(1400);
    expect(cut("const startResearch = (", "startResearchRef.current = startResearch;").match(/setBusy\(false\)/g)).toHaveLength(2);
  });
  it("a test, a quiz and an answer from D2L look before they open", () => {
    for (const api of ["exam(", "quiz(focus", "quizPrep(", "classesAsk(", "discussionDraft(", "readThis(", "preflight("]) expect(APP.slice(APP.indexOf(`await window.milo.${api}`)).slice(0, 520), api).toContain("if (load !== loadRun.current) return;");
  });
});

describe("6: stop while he plans a job", () => {
  const job = () => {
    const did: string[] = [];
    let stopped = false;
    const deps: JobDeps = { doTask: async (t) => (did.push(t.split("\n")[0]), { ok: true, status: "done", text: "Did it." }), look: async () => ({ pageText: "Hello club", url: "u" }), emit: () => {}, aborted: () => stopped, resetAbort: () => (stopped = false) };
    return { did, deps, stop: () => (stopped = true) };
  };
  const plan = { ok: true, data: { steps: [{ do: "Open the club page", done_when: "open", proof: { kind: "page_has", value: "hello club" } }] } };
  const goal = { ok: true, data: { complete: true, missing: [], summary: "Done." } };
  it("nothing is done; keep going does it", async () => {
    const j = job();
    j.stop(); // (left over from before: it doesn't count)
    h.tools = { job_plan: () => (j.stop(), plan), goal_check: () => goal };
    const r = await startJob("open the club page and look around", j.deps);
    expect([r.status, j.did]).toEqual(["stopped", []]);
    const again = await resumeJob(r.id, j.deps);
    expect([again?.status, j.did]).toEqual(["done", ["Open the club page"]]);
  });
  it("stopped with no plan yet: keep going plans it", async () => {
    const j = job();
    h.tools = { job_plan: () => (j.stop(), { ok: false, text: "down" }), goal_check: () => goal };
    const r = await startJob("open the club page and look around", j.deps);
    expect(r.status).toBe("stopped");
    h.tools.job_plan = () => plan;
    expect((await resumeJob(r.id, j.deps))?.status).toBe("done");
    expect(j.did).toEqual(["Open the club page"]);
  });
  it("stop, then another job before the first plan is back: the stopped one stays stopped, the new one is done", async () => {
    const did: string[] = [];
    let flag = false, first = (_: unknown) => {}, n = 0;
    const deps: JobDeps = { doTask: async (t) => (did.push(t.split("\n")[0]), { ok: true, status: "done", text: "Did it." }), look: async () => ({ pageText: "Hello club", url: "u" }), emit: () => {}, aborted: () => flag, resetAbort: () => void (flag = false) };
    const slow = new Promise((ok) => (first = ok)), named = (d: string) => ({ ok: true, data: { steps: [{ ...plan.data.steps[0], do: d }] } });
    h.tools = { job_plan: () => (n++ ? named("Second") : slow.then(() => named("First"))), goal_check: () => goal };
    const one = startJob("open the club page", deps);
    await new Promise((r) => setTimeout(r, 5));
    flag = true; // Stop
    const two = startJob("open the art page", deps);
    await new Promise((r) => setTimeout(r, 5));
    first(0);
    expect([(await one).status, (await two).status, did]).toEqual(["stopped", "done", ["Second"]]);
    expect((await resumeJob((await one).id, deps))?.status).toBe("done"); // ("keep going" still can)
    expect(did).toEqual(["Second", "First"]);
  });
  it("3: a job asks before a real test, asked for or walked into, and takes their word", async () => {
    const j = job();
    h.tools = { job_plan: () => plan, goal_check: () => goal };
    expect((await startJob("go to d2l and take my bio quiz for me", j.deps)).summary).toBe(IS_IT_REAL);
    expect(j.did).toEqual([]);
    const walked = await startJob("open the club page and look around", { ...j.deps, doTask: async () => ({ ok: true, status: "done", text: IS_IT_REAL, theirs: true }) });
    expect([walked.status, walked.summary, walked.steps[0].status]).toEqual(["done", IS_IT_REAL, "skipped"]);
    expect((await startJob("go to d2l and take my bio quiz for me, it's practice", job().deps)).summary).not.toBe(IS_IT_REAL);
  });
});

describe("8, 9, 10, 11", () => {
  it("8: something to save is not a fact to remember", () => {
    for (const t of ["save this essay to my desktop", "save the file to my downloads", "note this page for later", "save my work", "save that the essay to my desktop"]) expect(parseRemember(t), t).toBeNull();
    expect(parseRemember("note that my lab is on Tuesdays")).toBe("Their lab is on Tuesdays");
    expect(parseRemember("remember my locker is 214")).toBe("Their locker is 214");
  });
  it("9: the Stop button is always on the screen", () => {
    const js = /style=\{panelAt \? .* : (pos\.y \+ MILO_H.*?)\}\n/.exec(cut('className="stop-pill"', "Stop (Esc)"))![1];
    const at = (x: number, y: number, H = 900) => new Function("pos", "MILO_W", "MILO_H", "H", `return ${js}`)({ x, y }, 120, 140, H) as { left: number; top: number };
    for (const [x, y] of [[1296, 752], [24, 752], [600, 752], [600, 40], [16, 700]]) {
      const p = at(x, y);
      expect(p.top + 26, `${x},${y}`).toBeLessThanOrEqual(900);
      expect(p.left, `${x},${y}`).toBeGreaterThanOrEqual(0);
    }
  });
  it("10: call me when it's done is not a name", () => {
    const test = (t: string) => {
      const nm = t.match(/^(?:call me|my name is|my name's|i'?m called)\s+([a-z][a-z' -]{0,30})$/i);
      return !!new Function("nm", `return !!(${cut("if (nm && nm[1]", ".test(nm[1])").slice(4)})`)(nm);
    };
    for (const t of ["call me when it's done", "call me later", "call me if you need me", "call me back"]) expect(test(t), t).toBe(false);
    for (const t of ["call me Jake", "my name is Mary Ann Smith", "my name's Whenona"]) expect(test(t), t).toBe(true);
  });
  it("11: the area shortcut gives him the keyboard", () => {
    const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    expect(main.slice(main.indexOf('"CommandOrControl+Shift+2"')).slice(0, 200)).toContain("overlay?.focus()");
  });
});

describe("3: in Chrome he can leave a test they are taking, and nothing more", () => {
  const go = () => runWebTask("check my page", [], () => {}, () => false, async () => {});
  const live = { tabId: 1, url: "https://x.instructure.com/courses/1/quizzes/2/take", title: "Exam 1", elements: [{ id: "e1", tag: "input", label: "4", inView: true }], total: 1, text: "Exam 1", canvasHeavy: false, focused: null, scroll: { y: 0, max: 0 } };
  it.each(["click", "type", "scroll", "done", "key"])("%s: no", async (action) => {
    takeWord("no");
    h.page = live;
    h.web = [[{ action, id: "e1", text: "4", say: "" }]];
    expect(await go()).toEqual({ status: "theirs", text: IS_IT_REAL });
    expect(h.ext.map((x) => x[0]).filter((c) => !["snapshot", "tabs"].includes(c))).toEqual([]);
  });
  it("going somewhere else: yes", async () => {
    h.page = live;
    h.web = [[{ action: "navigate", url: "https://x.instructure.com/courses/1/grades", say: "" }], [{ action: "done", text: "Here are your grades." }]];
    expect(await go()).toMatchObject({ status: "done", text: "Here are your grades." });
  });
  it("a practice one: he goes on, also when only the page says so", async () => {
    for (const p of [{ ...live, title: "Practice Exam 1" }, { ...live, title: "Canvas", text: "Practice Exam 1\nQuestion 1" }]) {
      h.page = p;
      h.web = [[{ action: "click", id: "e1", say: "" }], [{ action: "done", text: "ok" }]];
      expect((await go()).status).toBe("done");
    }
  });
});

describe("a quiz or an exam is theirs alone (review finding 3)", () => {
  it("an attempt that is going on, by its address", () => {
    for (const [u, t] of [
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_start_frame_auto.d2l?ou=1&qi=2", "Quiz 3 - Statistics - TCU"],
      ["https://tcu.brightspace.com/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l?qi=2", ""],
      ["https://tcu.brightspace.com/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l?qi=2", "Quiz 3 - Nursing Practice - TCU"],
      ["https://x.instructure.com/courses/12/quizzes/34/take", "Exam 1"],
      ["https://x.instructure.com/courses/12/quizzes/34/take/questions/9", "Midterm"],
      ["https://learn.x.edu/webapps/assessment/take/launch.jsp?course=1", "Test"],
      ["https://learn.x.edu/ultra/courses/_1/outline/assessment/_2/overview/attempt/_3", ""],
      ["https://moodle.x.edu/mod/quiz/attempt.php?attempt=1", "Quiz 1"],
    ]) expect(liveAttempt(u, t), u + t).toBe(true);
  });
  it("never a normal page, homework, a look back, or a practice one", () => {
    for (const [u, t] of [
      ["", ""],
      ["https://d2l.tcu.edu/d2l/home/123", "Statistics"],
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/quizzes_list.d2l?ou=1", "Quizzes"],
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/quiz_summary.d2l?qi=2&ou=1", "Quiz 3"],
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/quiz_submissions_attempt.d2l?qi=2", "Quiz 3"],
      ["https://d2l.tcu.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1", "Homework 4"],
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l", "Practice Quiz 2 - Stats"],
      ["https://d2l.tcu.edu/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l", "Exam 1 Review - Stats"],
      ["https://x.instructure.com/courses/12/quizzes/34", "Quiz 1"],
      ["https://x.instructure.com/courses/12/quizzes/34/history", "Quiz 1"],
      ["https://x.instructure.com/courses/12/assignments/9", "Problem Set 2"],
      ["https://moodle.x.edu/mod/quiz/review.php?attempt=1", "Quiz 1"],
      ["https://quizlet.com/123/test", "Bio quiz set"],
      ["https://www.webassign.net/web/Student/Assignment-Responses/last?dep=1", "Quiz practice set 4"],
      ["https://mylab.pearson.com/Student/PlayerHomework.aspx?homeworkId=1", "Do Homework - Chapter 3 Quiz Problems"],
      ["https://docs.google.com/document/d/abc/edit", "Exam 2 study guide"],
      ["https://www.google.com/search?q=quiz+attempt+take", "take my quiz"],
    ]) expect(liveAttempt(u, t), u).toBe(false);
  });
  it("what a practice one is called", () => {
    for (const t of ["Practice Quiz 2", "Practice Midterm", "Sample Final Exam", "Mock Exam 1", "Exam 1 Review", "Chapter 5 Review", "Review Quiz - Bio"]) expect(onlyPractice(t), t).toBe(true);
    for (const t of ["Quiz 3", "Exam 1", "Quiz 3 - Nursing Practice", "Quiz 3: Evidence-based practice", "Midterm"]) expect(onlyPractice(t), t).toBe(false);
  });
  it.each([
    "do this quiz", "take this quiz for me", "answer all the questions on this test", "finish my stats quiz on d2l", "open d2l and take my bio quiz for me",
    "complete the quiz", "can you do my exam", "do my online midterm for me", "take my final for me", "do my final exam", "solve this test", "answer question 3 on this quiz",
    "i need you to take my accounting test", "help me do this quiz", "do quiz 3 for me", "fill in this quiz", "finish the rest of my chapter 4 quiz", "do number 4 on my exam", "Milo, take the quiz.",
  ])("he does not take it: %s", (t) => expect(asksToTake(t)).toBe(true));
  it.each([
    "do this practice quiz", "take this practice test for me", "do the exam review", "finish my quiz corrections", "do my homework", "do this worksheet", "do number 4", "answer question 5",
    "quiz me on chapter 4", "test me on this", "make me a practice test for bio", "help me study for my accounting test", "i have a test tomorrow", "when do i take my exam", "did i finish the quiz",
    "i have to take my bio exam tomorrow, help me study", "before i take my test teach me z scores", "do the t-test on this data", "do a chi-square test", "do the ratio test on this series", "do this hypothesis test",
    "finish my final paper", "do the final step", "complete my final project", "finish my study guide for the exam", "do the homework before the quiz", "solve these problems for my exam", "take notes for my exam",
    "take a quiz on chapter 4", "do test prep with me", "finish my lab test report", "complete the test cases", "answer this email about the exam", "make flashcards for my quiz", "don't do my quiz", "do my unit tests",
    "take my exam off my calendar", "do this test for independence", "what do i need on the final", "how do i do the quiz", "start a study plan for my final", "write my final essay", "",
  ])("still his to help with: %s", (t) => expect(asksToTake(t)).toBe(false));
});

describe("after the merge", () => {
  it("“go on” under an answer that ran out of room is the rest of it, and nothing else is", async () => {
    const { asksForRest, CUT_OFF } = await import("../src/main/limitWords");
    const cutOff = `The femur, the tibia\n\n${CUT_OFF}`;
    for (const t of ["go on", "Go on.", "keep going please", "continue", "ok, the rest"]) expect(asksForRest(t, cutOff), t).toBe(true);
    for (const t of ["go on d2l", "continue my essay", "what's due"]) expect(asksForRest(t, cutOff), t).toBe(false);
    expect(asksForRest("go on", "A whole answer.")).toBe(false);
    // and he gets his own answer to go on from: what was typed in Aevos is in the conversation too
    const chat = cut("const chat = async (text: string", "setBusy(true);");
    expect(chat).toContain("const typedThere = !spoken && newBaseRef.current && Date.now() < homeQuietUntil.current;");
    expect(chat).toContain("if (spoken || typedThere) setMessages(");
    expect(APP.indexOf("asksForRest(text, lastReply.current)")).toBeLessThan(APP.indexOf("if (jobVoice(text)) return;"));
  });
  it("a question typed in one chat in Aevos takes that chat along whole, the others in short, and stays bounded", async () => {
    const { talkBefore, talkThatFits } = await import("../src/main/limitWords");
    const body = cut("const chatHistory = (text: string", "/** The talk itself, without the note").replace(/\/\*\* The talk itself[^\n]*$/, "").split("\n").slice(1).join("\n").replace(/ as const/g, "").replace(/\};\s*$/, "");
    const pick = /const history = (chatHistory\(text, .*\));/.exec(cut("const chat = async (text: string", "setBusy(true);"))![1];
    type M = { role: string; content: string };
    const ask = new Function("talkBefore", "talkThatFits", "lessonRef", "typedThere", "messages", "chatNow", "text", "elsewhere", "FROM_ELSEWHERE", "newBaseRef", "savedChats", "aevosClasses", `const chatHistory = (text, msgs) => {${body}}; return ${pick};`) as (...a: unknown[]) => M[];
    const everything = [{ role: "user", content: "something private in nursing" }, { role: "assistant", content: "ok" }];
    const send = (typed: boolean, chat: unknown, text = "and the median?", others = "") => ask(talkBefore, talkThatFits, { current: null }, typed, everything, () => chat, text, () => others, "(memory)", { current: true }, () => [], { current: [] });
    // the other chats go first, in short, and the question stays last
    expect(send(true, null, "and the median?", "\n- nursing: x").map((m) => m.content)).toEqual(["(memory)\n- nursing: x", "Got it.", "and the median?"]);
    const stats = { messages: [{ role: "user", text: "what is a mean" }, { role: "work", text: "Looking" }, { role: "milo", text: "The average." }, { role: "user", text: "and the median?" }] };
    expect(send(true, stats)).toEqual([{ role: "user", content: "what is a mean" }, { role: "assistant", content: "The average." }, { role: "user", content: "and the median?" }]);
    expect(send(true, { messages: [{ role: "user", text: "and the median?" }] })).toEqual([{ role: "user", content: "and the median?" }]); // a new chat
    expect(send(true, null)).toHaveLength(1);
    expect(send(false, null)).toHaveLength(3); // out loud: the one conversation, as before
    // pasted papers are not sent again and again, but the last answer always goes ("go on" needs it)
    const long = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(20_000) }));
    const fits = talkThatFits([...long, { role: "user", content: "go on" }]);
    expect(fits.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(48_000);
    expect(fits[0].role).toBe("user");
    expect(talkThatFits([{ role: "user", content: "p".repeat(40_000) }, { role: "assistant", content: "y".repeat(16_000) }, { role: "user", content: "go on" }])).toHaveLength(3);
  });
  it("Stop on Home goes past the lock-in and the waiting email", () => {
    expect(cut('.kind === "stop") return void', "\n")).toContain("stopRun.current++, stopHereRef.current()"); // (an answer still being written is dropped too)
    const all = cut("const stopHere = () => {", "\n  };");
    for (const x of ["stopResearch()", "stopTask()", "paperStop()", "studyStop()", "makeRun.current++"]) expect(all, x).toContain(x);
    expect(all).not.toMatch(/lockRef|pendingGoogle/);
  });
});
