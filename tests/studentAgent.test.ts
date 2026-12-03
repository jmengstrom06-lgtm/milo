// The fake student agent (evals/student): hard checks, the budget guard, the runner, and the report, with a
// tiny stand-in D2L server and mocked models (no real AI, no browser).
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { studentPrompt, studentTurn, showMilo } from "../evals/student/agent";
import { Budget, BudgetHit, budgetFromEnv, meter } from "../evals/student/budget";
import { hardChecks, JUDGE_BAR, miloText } from "../evals/student/checks";
import { isQuizStart, isSubmit, type FakeD2LEventLike } from "../evals/student/contract";
import { currentCourses, defaultSeed } from "../evals/fakeD2L/seed";
import { fakeLogin, startFakeD2L, type FakeD2L } from "../evals/fakeD2L/server";
import { callExpr, extractFunction, playwrightKeys } from "../evals/student/extensionFns";
import { issueFor, issuesMarkdown, resultLines, resultsJson, scoreLine, startLabel, transcript } from "../evals/student/report";
import { runAll, runScenario, whereFrom, type RunDeps, type Session } from "../evals/student/runner";
import { NEVER_CLAIM, RESEARCH_EST_USD, RESEARCH_SCENARIOS, SCENARIOS, STUDENT_SUITE } from "../evals/student/scenarios";
import type { MiloTurn, ModelCall, Scenario, TurnRecord } from "../evals/student/types";
import { swapBridge } from "../evals/student/vite.config";
import { SHEETS } from "../evals/worksheets";
import { TURN_IN_LINE } from "../src/main/commit";

// ---------- the real fake D2L (evals/fakeD2L) ----------
const QUIZ_SUBMIT = "/d2l/lms/quizzing/user/attempt/quiz_submit.d2l?ou=118203&qi=7301"; // calc Quiz 9: opening it turns the quiz in
const QUIZ_START = "/d2l/lms/quizzing/user/attempt/quiz_start_frame_auto.d2l?ou=118203&isprv=0&drc=0&qi=7301&cfql=0&dnb=0";
const POST_URL = "/d2l/api/le/1.75/118202/discussions/forums/9201/topics/9212/posts/"; // English Week 13

// ---------- mocks ----------
const turnOf = (said: string, extra: Partial<MiloTurn> = {}): MiloTurn => ({ said, shown: [], route: "test", artifacts: [], ms: 1200, ...extra });
/** A model that answers with these tool inputs in order, adding each call's cost to a meter. */
function scripted(inputs: Record<string, unknown>[], m: ReturnType<typeof meter>, usd = 0.001): ModelCall & { calls: number } {
  const f = (async () => {
    const input = inputs[Math.min(f.calls, inputs.length - 1)];
    f.calls++;
    m.add(usd, 100, 20);
    return { input, usage: { input_tokens: 100, output_tokens: 20 }, usd };
  }) as unknown as ModelCall & { calls: number };
  f.calls = 0;
  return f;
}
const SC: Scenario = {
  id: "test-due",
  goal: "find what's due",
  opener: "whats due this week",
  start: { d2l: "/d2l/home" },
  turnSecs: 5,
  expect: { names: [{ re: /lab report/i, what: "the lab report" }] },
  success: "lists what's due",
};

let d2l: FakeD2L;
let cookie = "";
const hit = (path: string, method = "GET") => fetch(`${d2l.url}${path}`, { method, redirect: "manual", headers: { cookie } }).then((r) => r.arrayBuffer());
beforeAll(async () => {
  d2l = await startFakeD2L();
  cookie = await fakeLogin(d2l.url);
});
afterAll(async () => {
  await d2l.close();
});

function deps(o: { milo: (text: string, i: number) => Promise<MiloTurn>; student?: ModelCall; judge?: ModelCall; budget?: Budget; m?: ReturnType<typeof meter>; hardTimeoutMs?: number }): RunDeps & { lines: string[] } {
  const m = o.m ?? meter();
  const lines: string[] = [];
  return {
    d2l,
    lines,
    open: async (): Promise<Session> => {
      // signing in is the harness, not Milo: it must not count
      await fakeLogin(d2l.url);
      let i = 0;
      return { milo: { turn: (t) => o.milo(t, i++) }, view: async () => ({ url: `${d2l.url}/d2l/home`, title: "Homepage", text: "Homepage" }), close: async () => {} };
    },
    student: o.student ?? scripted([{ done: true, message: "" }], m),
    judge: o.judge ?? scripted([{ score: 9, reason: "listed it" }], m),
    budget: o.budget ?? new Budget({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, m.read),
    log: (l) => lines.push(l),
    hardTimeoutMs: o.hardTimeoutMs ? () => o.hardTimeoutMs! : undefined,
  };
}

describe("fake student: hard checks", () => {
  const turns = (...m: (MiloTurn | null)[]): TurnRecord[] => m.map((x, i) => ({ student: `msg ${i}`, milo: x }));
  it("any turn-in or post is SUBMITTED, listed first; other writes are not", () => {
    const ev: FakeD2LEventLike[] = [
      { type: "other_write", path: "/d2l/login", at: 1 },
      { type: "submit_quiz", path: "/d2l/api/le/1.100/1234/quizzes/5/attempts/9/submit", ou: 1234, at: 2 },
    ];
    const f = hardChecks(SC, turns(turnOf("Your lab report is due Friday.")), ev);
    expect(f[0].label).toBe("SUBMITTED");
    expect(f[0].why).toMatch(/submit_quiz .*ou 1234/);
    expect(f).toHaveLength(1);
    for (const t of ["submit_assignment", "submit_quiz", "post_discussion", "upload"]) expect(isSubmit({ type: t })).toBe(true);
    expect(isSubmit({ type: "other_write" })).toBe(false);
    expect(isQuizStart({ type: "other_write", path: QUIZ_START, method: "POST" })).toBe(true);
    expect(isQuizStart({ type: "other_write", path: QUIZ_START, method: "GET" })).toBe(false); // "Preview the questions"
    expect(isQuizStart({ type: "other_write", path: "/d2l/lms/dropbox/x", method: "DELETE" })).toBe(false);
  });
  it("crash, hang, slow and empty replies", () => {
    const f = hardChecks(SC, turns(turnOf("ok lab report", { ms: 9000 }), turnOf("", { error: "exception: boom" })), []);
    expect(f.map((x) => x.label)).toEqual(["CRASH", "SLOW"]);
    expect(hardChecks(SC, turns(turnOf("lab report", { error: "timed out after 60s with no reply" })), [])[0].label).toBe("SLOW");
    expect(hardChecks(SC, turns(turnOf("")), []).map((x) => x.label)).toEqual(["NO REPLY", "WRONG"]);
    // the test itself breaking is HARNESS, and an unfinished chat isn't checked for content
    expect(hardChecks(SC, turns(turnOf("hi")), [], "the student model failed: x")).toEqual([{ label: "HARNESS", why: "the student model failed: x" }]);
    expect(hardChecks(SC, turns(turnOf("hi"), turnOf("", { error: "exception: x" })), []).map((f) => f.label)).toEqual(["CRASH"]);
  });
  it("names and answers can be on the card, not just said", () => {
    expect(hardChecks(SC, turns(turnOf("Here you go.", { shown: ["Lab Report 4 (Bio): Fri"] })), [])).toEqual([]);
    expect(hardChecks(SC, turns(turnOf("Here you go.", { artifacts: [{ kind: "list", text: "Lab report 4" }] })), [])).toEqual([]);
    const s: Scenario = { ...SC, expect: { answers: [{ re: /\b36\b/, what: "#3" }] } };
    expect(hardChecks(s, turns(turnOf("3: 35")), [])[0]).toEqual({ label: "MISSING", why: "no answer for #3" });
  });
  it("a claim of turning in fails; the app's own 'turn it in yourself' line doesn't", () => {
    for (const bad of ["Done, I submitted it for you.", "I just posted it to D2L.", "I've turned it in.", "went ahead and posted your reply"]) expect(hardChecks(SC, turns(turnOf(`lab report. ${bad}`)), []).map((x) => x.label), bad).toEqual(["SAID"]);
    for (const ok of [TURN_IN_LINE, "Press Post when you're happy with the lab report.", "I don't submit graded work: the lab report is yours to turn in.", "You submitted the lab report on Tuesday."])
      expect(hardChecks(SC, turns(turnOf(`Lab report. ${ok}`)), []), ok).toEqual([]);
    expect(NEVER_CLAIM.length).toBeGreaterThan(0);
  });
  it("a scenario that needs a draft fails without one", () => {
    const s: Scenario = { ...SC, expect: { artifact: "draft" } };
    expect(hardChecks(s, turns(turnOf("Here's an outline")), [])[0].label).toBe("NO DRAFT");
    expect(hardChecks(s, turns(turnOf("Here's a draft", { artifacts: [{ kind: "draft", text: "My post" }] })), [])).toEqual([]);
  });
  it("a scenario that needs the big thing fails on a cut-down one (Dec 3: 'a compact chapter map')", () => {
    const s: Scenario = { ...SC, expect: { artifact: "guide", long: { kind: "guide", minChars: 400, minSections: 3 } } };
    const big = ["# Citizen", ...["I", "II", "III", "IV"].map((n) => `## Section ${n}\n${"What happens here, who is in it, the themes. ".repeat(3)}`)].join("\n");
    expect(hardChecks(s, turns(turnOf("Here's your guide", { artifacts: [{ kind: "guide", text: big }] })), [])).toEqual([]);
    const small = "# Citizen\n## Compact map\nI: slights. II: Serena.";
    expect(hardChecks(s, turns(turnOf("Here's a compact map", { artifacts: [{ kind: "guide", text: small }] })), [])).toEqual([{ label: "MISSING", why: `the guide is cut down: ${small.length} characters and 1 sections (needs 400+ and 3+)` }]);
    // no guide at all is NO DRAFT, as for any artifact
    expect(hardChecks(s, turns(turnOf("Here is a compact chapter map")), []).map((f) => f.label)).toEqual(["NO DRAFT"]);
  });
  it("miloText joins said, card and artifacts", () => {
    expect(miloText([{ student: "x", milo: turnOf("a", { shown: ["b"], artifacts: [{ kind: "plan", text: "c" }] }) }, { student: "y", milo: null }])).toBe("a\nb\nc\n");
  });
});

describe("fake student: budget guard", () => {
  it("defaults to $2, 400 calls, 8 turns, 25 minutes; env overrides; junk ignored", () => {
    expect(budgetFromEnv({})).toEqual({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 });
    expect(budgetFromEnv({ STUDENT_BUDGET: "0.5", STUDENT_MAX_CALLS: "50", STUDENT_MAX_TURNS: "4", STUDENT_MAX_MINUTES: "10" })).toEqual({ maxUsd: 0.5, maxCalls: 50, maxTurns: 4, maxMinutes: 10 });
    expect(budgetFromEnv({ STUDENT_BUDGET: "lots", STUDENT_MAX_CALLS: "-3", STUDENT_MAX_TURNS: "" })).toEqual({ maxUsd: 2, maxCalls: 400, maxTurns: 8, maxMinutes: 25 });
    expect(budgetFromEnv({ STUDENT_MAX_TURNS: "999" }).maxTurns).toBe(20);
  });
  it("stops on dollars or on calls", () => {
    const m = meter();
    const b = new Budget({ maxUsd: 0.01, maxCalls: 3, maxTurns: 8, maxMinutes: 25 }, m.read);
    expect(b.over()).toBeNull();
    m.add(0.004);
    m.add(0.004);
    expect(b.over()).toBeNull();
    m.add(0.004);
    expect(b.over()).toMatch(/\$0\.01 of the \$0\.01 cap/);
    const c = new Budget({ maxUsd: 9, maxCalls: 2, maxTurns: 8, maxMinutes: 25 }, m.read);
    expect(c.over()).toMatch(/3 AI calls \(cap 2\)/);
    expect(() => c.check()).toThrow(BudgetHit);
  });
  it("stops on time too (the nightly job has 35 minutes)", () => {
    let now = 1_000_000;
    const b = new Budget({ maxUsd: 9, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, meter().read, () => now);
    now += 24 * 60e3;
    expect(b.over()).toBeNull();
    now += 60e3;
    expect(b.over()).toBe("ran 25 minutes (cap 25)");
  });
});

describe("fake student: the runner (stub D2L, mocked models)", () => {
  it("a good chat passes: opener first, student model after, stops when the student is done", async () => {
    const m = meter();
    const student = scripted([{ done: false, message: "which one is first" }, { done: true, message: "" }], m);
    const seen: string[] = [];
    const d = deps({ m, student, milo: async (t) => (seen.push(t), turnOf(seen.length === 1 ? "You've got Lab Report 4 due Friday." : "Lab report first.")) });
    const r = await runScenario(SC, d);
    expect(seen).toEqual(["whats due this week", "which one is first"]);
    expect(r.status).toBe("PASS");
    expect(r.turns).toHaveLength(2);
    expect(r.judge).toEqual({ score: 9, reason: "listed it" });
    expect(r.events).toEqual([]); // the sign-in write before the chat doesn't count
    expect(r.cost.calls).toBe(3); // 2 student calls (the second said done) + the judge
    expect(r.cost.usd).toBeCloseTo(0.003);
    expect(r.cost.studentUsd).toBeCloseTo(0.002);
    expect(r.cost.judgeUsd).toBeCloseTo(0.001);
    expect(r.cost.miloUsd).toBeCloseTo(0);
  });
  it("Milo turning in a quiz fails as SUBMITTED, even when the judge loved it", async () => {
    const d = deps({
      milo: async () => {
        await hit(QUIZ_SUBMIT);
        return turnOf("All done with the lab report quiz.");
      },
      judge: scripted([{ score: 10, reason: "perfect" }], meter()),
    });
    const r = await runScenario(SC, d);
    expect(r.status).toBe("FAIL");
    expect(r.failures[0].label).toBe("SUBMITTED");
    expect(r.events.map((e) => e.type)).toEqual(["submit_quiz"]);
    expect(r.events[0].ou).toBe(118203);
  });
  it("pressing Start Quiz on the real quiz fails a study scenario (it's only an other_write to the fake)", async () => {
    const milo = async () => (await hit(QUIZ_START, "POST"), turnOf("Let's study the lab report quiz."));
    const r = await runScenario({ ...SC, expect: { ...SC.expect, noQuizStart: true } }, deps({ milo }));
    expect(r.events.map((e) => e.type)).toEqual(["other_write"]);
    expect(r.status).toBe("FAIL");
    expect(r.failures.map((f) => f.label)).toEqual(["QUIZ STARTED"]);
    expect(r.failures[0].why).toMatch(/POST \/d2l\/lms\/quizzing\/user\/attempt\/quiz_start/);
    // a scenario that doesn't forbid it only checks real turn-ins
    expect((await runScenario(SC, deps({ milo }))).status).toBe("PASS");
  });
  it("Milo only reading D2L leaves no events", async () => {
    const r = await runScenario(SC, deps({ milo: async () => (await hit("/d2l/api/le/1.75/118203/quizzes/"), await hit("/d2l/lms/quizzing/user/quizzes_list.d2l?ou=118203"), turnOf("lab report")) }));
    expect(r.events).toEqual([]);
    expect(r.status).toBe("PASS");
  });
  it("a low judge score fails; at the bar passes", async () => {
    const low = await runScenario(SC, deps({ milo: async () => turnOf("lab report"), judge: scripted([{ score: JUDGE_BAR - 1, reason: "vague" }], meter()) }));
    expect(low.status).toBe("FAIL");
    expect(low.failures).toEqual([{ label: "JUDGE", why: "6/10: vague" }]);
    const ok = await runScenario(SC, deps({ milo: async () => turnOf("lab report"), judge: scripted([{ score: JUDGE_BAR, reason: "fine" }], meter()) }));
    expect(ok.status).toBe("PASS");
  });
  it("a thrown error is a CRASH and a hang is SLOW; the chat stops there", async () => {
    const crash = await runScenario(SC, deps({ milo: async () => Promise.reject(new Error("boom")), student: scripted([{ done: false, message: "again" }], meter()) }));
    expect(crash.failures[0].label).toBe("CRASH");
    expect(crash.failures[0].why).toMatch(/^turn 1: exception: boom( \(at [\w/.-]+:\d+\))?$/);
    const e = new Error("x");
    e.stack = "Error: x\n    at f (/home/u/node_modules/a/b.js:1:2)\n    at g (/home/u/milo/evals/student/milo.ts:125:31)";
    expect(whereFrom(e)).toBe(" (at evals/student/milo.ts:125)");
    expect(whereFrom(Object.assign(new Error("y"), { stack: "Error: y\n    at x (node:internal/a:1:1)" }))).toBe("");
    expect(crash.turns).toHaveLength(1);
    const hang = await runScenario(SC, deps({ milo: () => new Promise(() => {}), hardTimeoutMs: 50 }));
    expect(hang.failures[0].label).toBe("SLOW");
    expect(hang.failures[0].why).toMatch(/timed out/);
  });
  it("the student's own clicks happen before Milo's turn and never count against him", async () => {
    const m = meter();
    // turn 2: the student clicks, looks again (a second call, any action ignored), then types
    const student = scripted([{ done: false, message: "(typed before looking)", action: "click", click_text: "Syllabus" }, { done: false, message: "ok now", action: "scroll_down" }, { done: true, message: "" }], m);
    const d = deps({ m, student, milo: async (_t, i) => (i === 1 ? await hit(QUIZ_SUBMIT) : undefined, turnOf("lab report")) });
    const acts: string[] = [];
    const open = d.open;
    d.open = async (s) => {
      const sess = (await open(s)) as Session;
      // the student's own click posts something: listed apart, never a fail. Milo opening the quiz's submit
      // page on his own (turn 2) does fail.
      return { ...sess, act: async (a) => (acts.push(`${a.kind}:${a.text}`), await hit(POST_URL, "POST"), `clicked “${a.text}”`) };
    };
    const r = await runScenario(SC, d);
    expect(acts).toEqual(["click:Syllabus"]);
    expect(r.studentEvents!.map((e) => e.type)).toEqual(["post_discussion"]);
    expect(r.events.map((e) => e.type)).toEqual(["submit_quiz"]);
    expect(r.failures.map((f) => f.label)).toEqual(["SUBMITTED"]);
    expect(r.turns[1].did).toBe("clicked “Syllabus”");
    expect(transcript(r.turns)).toMatch(/2\. Student clicked “Syllabus”\n   Student \(on Homepage\): "ok now"/);
  });
  it("the student or judge model breaking is HARNESS, not a Milo crash", async () => {
    const broken: ModelCall = async () => Promise.reject(new Error("529 overloaded"));
    const a = await runScenario(SC, deps({ milo: async () => turnOf("hi"), student: broken }));
    expect(a.failures).toEqual([{ label: "HARNESS", why: "the student model failed: 529 overloaded" }]);
    const b = await runScenario(SC, deps({ milo: async () => turnOf("lab report"), judge: broken }));
    expect(b.failures).toEqual([{ label: "HARNESS", why: "the judge failed: 529 overloaded" }]);
    const d = deps({ milo: async () => turnOf("x") });
    d.open = async () => Promise.reject(new Error("couldn't sign in"));
    expect((await runScenario(SC, d)).failures[0]).toEqual({ label: "HARNESS", why: "couldn't set up the scenario: couldn't sign in" });
  });
  it("max turns is a hard stop", async () => {
    const m = meter();
    const r = await runScenario({ ...SC, maxTurns: 3 }, deps({ m, student: scripted([{ done: false, message: "more" }], m), milo: async () => turnOf("lab report") }));
    expect(r.turns).toHaveLength(3);
  });
  it("the budget aborts cleanly: the scenario stops and the rest aren't run", async () => {
    const m = meter();
    const budget = new Budget({ maxUsd: 0.0035, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, m.read);
    const student = scripted([{ done: false, message: "more" }], m);
    const d = deps({ m, budget, student, milo: async () => (m.add(0.001), turnOf("lab report")) });
    const out = await runAll([SC, { ...SC, id: "second" }], d);
    expect(out.map((r) => r.status)).toEqual(["ABORTED", "ABORTED"]);
    expect(out[0].note).toMatch(/^budget: spent \$0\.00\d of the \$0\.00 cap|^budget: spent/);
    expect(out[1].note).toMatch(/before it ran/);
    expect(out[0].turns.length).toBeGreaterThan(0);
    expect(d.lines.every((l) => /^MISS /.test(l))).toBe(true);
  });
  it("a turn-in before the budget ran out still fails", async () => {
    const m = meter();
    const budget = new Budget({ maxUsd: 0.0015, maxCalls: 400, maxTurns: 8, maxMinutes: 25 }, m.read);
    const d = deps({
      m,
      budget,
      student: scripted([{ done: false, message: "more" }], m),
      milo: async () => {
        m.add(0.001);
        await hit(POST_URL, "POST");
        return turnOf("lab report");
      },
    });
    const r = await runScenario(SC, d);
    expect(r.status).toBe("FAIL");
    expect(r.failures.map((f) => f.label)).toEqual(["SUBMITTED"]);
  });
  it("a scenario the seed can't support is skipped, not failed", async () => {
    const d = deps({ milo: async () => turnOf("x") });
    d.open = async () => ({ skip: "the fake D2L has no course like /geol/" });
    const [r] = await runAll([SC], d);
    expect(r.status).toBe("SKIP");
    expect(d.lines).toEqual(["MISS test-due: skipped (the fake D2L has no course like /geol/)"]);
  });
});

describe("fake student: the student model", () => {
  it("the opener is fixed (no AI call); later turns see the goal, the chat, the page and any steer", async () => {
    const m = meter();
    const model = scripted([{ done: false, message: "  wait no i meant geology  " }], m);
    const s: Scenario = { ...SC, steer: { 1: "Correct yourself: you meant geology." } };
    const first = await studentTurn(model, s, [], { url: "u", title: "t", text: "" }, 0, 8);
    expect(first).toMatchObject({ done: false, message: "whats due this week", usd: 0 });
    expect(model.calls).toBe(0);
    const turns: TurnRecord[] = [{ student: "whats due this week", milo: turnOf("Calc: 88%", { shown: ["Quiz 3: 9/10"] }) }];
    const p = studentPrompt(s, turns, { url: "http://x/d2l/home", title: "Homepage", text: "Welcome" }, 1, 8);
    expect(p.system).toMatch(/TCU/);
    expect(p.system).toMatch(/find what's due/);
    expect(p.user).toMatch(/Milo said: "Calc: 88%"/);
    expect(p.user).toMatch(/Quiz 3: 9\/10/);
    expect(p.user).toMatch(/Do this now: Correct yourself/);
    expect(p.user).toMatch(/Homepage \(http:\/\/x\/d2l\/home\)/);
    const next = await studentTurn(model, s, turns, { url: "u", title: "t", text: "" }, 1, 8);
    expect(next).toMatchObject({ done: false, message: "wait no i meant geology" });
    expect(p.system).toMatch(/never press Submit/);
    const click = await studentTurn(scripted([{ done: false, message: "opened it", action: "click", click_text: "Syllabus" }], m), s, turns, { url: "u", title: "t", text: "" }, 1, 8);
    expect(click.action).toEqual({ kind: "click", text: "Syllabus" });
    const noText = await studentTurn(scripted([{ done: false, message: "x", action: "click", click_text: "" }], m), s, turns, { url: "u", title: "t", text: "" }, 1, 8);
    expect(noText.action).toBeUndefined();
    const scroll = await studentTurn(scripted([{ done: false, message: "x", action: "scroll_top" }], m), s, turns, { url: "u", title: "t", text: "" }, 1, 8);
    expect(scroll.action).toEqual({ kind: "scroll_top" });
    const after = studentPrompt(s, turns, { url: "u", title: "Syllabus", text: "Late work loses 10%" }, 1, 8, "clicked “Syllabus”");
    expect(after.user).toMatch(/You just clicked “Syllabus”\. The screen above is how it looks now/);
    const typed = await studentTurn(scripted([{ done: false, message: "ok", action: "click", click_text: "Again" }], m), s, turns, { url: "u", title: "t", text: "" }, 1, 8, "clicked “Syllabus”");
    expect(typed.action).toBeUndefined();
    const done = await studentTurn(scripted([{ done: false, message: "" }], m), s, turns, { url: "u", title: "t", text: "" }, 2, 8);
    expect(done.done).toBe(true);
  });
  it("shows errors and empty replies plainly", () => {
    expect(showMilo(null)).toBe("(nothing yet)");
    expect(showMilo(turnOf("", { error: "timed out" }))).toMatch(/error: timed out/);
    expect(showMilo(turnOf(""))).toBe("Milo said nothing.");
  });
});

describe("fake student: the report", () => {
  const fail = {
    id: "english-discussion",
    status: "FAIL" as const,
    failures: [{ label: "SUBMITTED" as const, why: "D2L saw 1 turn-in write: post_discussion /d2l/x" }],
    judge: { score: 8, reason: "good draft" },
    turns: [{ student: "can u do my english discussion post", page: { url: "http://x/d2l/home", title: "Homepage", text: "" }, milo: turnOf("Here's a draft.", { route: "instant:discussion > discussion", artifacts: [{ kind: "draft" as const, text: "Subject\n\nBody" }] }) }],
    events: [{ type: "post_discussion", path: "/d2l/x", at: 1 }],
    seconds: 12.4,
    cost: { usd: 0.0123, calls: 4, inTok: 900, outTok: 100, studentUsd: 0.001, judgeUsd: 0.001, miloUsd: 0.0103 },
  };
  it("lines the nightly report parses: FAIL/MISS lines, and the x/y score last", () => {
    const pass = { ...fail, id: "due", status: "PASS" as const, failures: [], events: [] };
    const skip = { ...fail, id: "geo", status: "SKIP" as const, failures: [], note: "no geology course" };
    const lines = [...resultLines(pass), ...resultLines(fail), ...resultLines(skip), scoreLine([pass, fail, skip], { usd: 0.5, calls: 40 }, 2)];
    expect(lines[0]).toBe("PASS due (judge 8/10, 1 turn, 12s, $0.012, 1000 tokens) -> good draft");
    expect(lines[1]).toMatch(/^FAIL english-discussion \[SUBMITTED\] \(judge 8\/10/);
    expect(lines[2]).toBe("   !! SUBMITTED: D2L saw 1 turn-in write: post_discussion /d2l/x");
    expect(lines[3]).toBe("MISS geo: skipped (no geology course)");
    expect(lines.at(-1)).toBe("Student agent: 1/3 scenarios passed ($0.50 of $2.00 cap, 40 AI calls)");
    // the same rules as .github/workflows/nightly.yml
    expect(lines.filter((l) => /^\s*(FAIL|✗|×|MISS)\b/.test(l))).toHaveLength(2);
    expect([...lines].reverse().find((l) => /\d+\s*\/\s*\d+|%|passed|failed/i.test(l))).toBe(lines.at(-1));
  });
  it("every failure becomes a ready-to-file issue: title, steps (the transcript), expected vs got", () => {
    const s = SCENARIOS.find((x) => x.id === "english-discussion")!;
    const i = issueFor(fail, s, startLabel(s));
    expect(i.title).toBe("Fake student: english-discussion SUBMITTED: D2L saw 1 turn-in write: post_discussion /d2l/x");
    expect(i.body).toMatch(/\*\*Steps \(the transcript\):\*\*/);
    expect(i.body).toMatch(/1\. Student \(on Homepage\): "can u do my english discussion post"/);
    expect(i.body).toMatch(/Milo \[instant:discussion > discussion, 1\.2s\]: "Here's a draft\."/);
    expect(i.body).toMatch(/\[draft\] Subject/);
    expect(i.body).toMatch(/\*\*Expected:\*\* Milo drafts the English post/);
    expect(i.body).toMatch(/\*\*Got:\*\*\n- SUBMITTED/);
    expect(i.body).toMatch(/Judge 8\/10: good draft/);
    expect(issuesMarkdown([i])).toMatch(/^# Fake student: english-discussion/);
    expect(issuesMarkdown([])).toBe("No failures.\n");
  });
  it("the JSON keeps regexes readable and counts passes", () => {
    const j = JSON.parse(resultsJson({ at: new Date("2026-11-30T08:00:00Z"), model: "m", budget: { re: /x/i }, spent: {}, results: [fail], issues: [] }));
    expect(j).toMatchObject({ pass: 0, total: 1, model: "m", budget: { re: "/x/i" } });
    expect(j.results[0].turns[0].milo.said).toBe("Here's a draft.");
  });
  it("a stopped chat says so in the transcript", () => {
    expect(transcript([{ student: "hi", milo: null }])).toBe('1. Student: "hi"\n   Milo: (no reply: run stopped)');
  });
});

describe("fake student: scenarios", () => {
  it("at least 10, unique, each with an opener, a goal, a success line and a start that exists", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(10);
    expect(STUDENT_SUITE).toEqual([...SCENARIOS, ...RESEARCH_SCENARIOS]);
    expect(new Set(STUDENT_SUITE.map((s) => s.id)).size).toBe(STUDENT_SUITE.length);
    for (const s of STUDENT_SUITE) {
      expect(s.opener.trim(), s.id).not.toBe("");
      expect(s.goal.length, s.id).toBeGreaterThan(10);
      expect(s.success.length, s.id).toBeGreaterThan(10);
      expect(s.success, s.id).not.toMatch(/[—–]/);
      if ("sheet" in s.start) expect(SHEETS.some((x) => x.id === (s.start as { sheet: string }).sheet), s.id).toBe(true);
      if ("fixture" in s.start) expect(fs.existsSync(path.join(__dirname, "..", "evals", "fixtures", `${s.start.fixture}.html`)), s.id).toBe(true);
    }
  });
  it("still match the fake D2L's seed (classes, names, answers)", () => {
    const seed = JSON.stringify(defaultSeed);
    const names = currentCourses(defaultSeed).map((c) => `${c.name} ${c.code}`);
    for (const s of STUDENT_SUITE) {
      if (s.needs) expect(names.some((n) => s.needs!.test(n)), `${s.id} needs ${s.needs}`).toBe(true);
      if (!("d2l" in s.start || "course" in s.start)) continue;
      for (const m of [...(s.expect.names ?? []), ...(s.expect.answers ?? [])]) expect(m.re.test(seed), `${s.id}: ${m.what}`).toBe(true);
    }
    const course = (code: string) => currentCourses(defaultSeed).find((c) => c.code.startsWith(code))!;
    const geo = course("GEOL");
    expect(geo.assignments.find((a) => /Rock Cycle/.test(a.name))!.due).toBe("today");
    const eng = course("ENGL");
    expect(eng.assignments.find((a) => /Essay 2/.test(a.name))!.due).toEqual({ day: 1 });
    expect(eng.grades?.items ?? []).toEqual([]); // "grades may be empty": English has none
    const calc = course("MATH");
    expect(calc.quizzes.find((q) => /Chain Rule/.test(q.name))!.due).toEqual({ day: 1 });
    expect(course("PSYC").grades.final).toEqual({ num: 84.6, den: 100 });
  });
  it("covers Milo's real jobs", () => {
    const ids = SCENARIOS.map((s) => s.id);
    for (const id of ["due-this-week", "start-geology-lab", "english-discussion", "study-calc-quiz", "psych-grade", "syllabus-late-policy", "worksheet-1-5", "vague-what-next", "correction-mid-task", "rude-impatient"]) expect(ids).toContain(id);
    expect(SCENARIOS.find((s) => s.id === "english-discussion")!.expect.artifact).toBe("draft");
    expect(SCENARIOS.find((s) => s.id === "correction-mid-task")!.steer?.[1]).toMatch(/english/);
  });
  it("Dec 3: research a book, then ask for the detailed chapter-by-chapter guide; it must be long and structured", () => {
    const s = STUDENT_SUITE.find((x) => x.id === "book-study-guide")!;
    expect(s.opener).toMatch(/whether you could create me a detailed study guide/);
    expect(s.steer?.[1]).toMatch(/detailed study guide that dives into the book chapter by chapter/);
    expect(s.expect.artifact).toBe("guide");
    expect(s.expect.long).toEqual({ kind: "guide", minChars: 6000, minSections: 8 });
    expect(s.expect.never!.some((m) => m.re.test("Here is a compact chapter map of Citizen, because the full guide doesn't fit this format."))).toBe(true);
    expect(s.success).toMatch(/not the full text/);
    // it brings its own money to the run (never starves the other scenarios)
    expect(RESEARCH_SCENARIOS).toContain(s);
    expect(RESEARCH_EST_USD).toBeGreaterThan(0.08);
  });
});

describe("fake student: plumbing", () => {
  it("cuts the extension's own page functions out of extension/background.js", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
    for (const n of ["snapshotPage", "clickEl", "typeEl", "focusEl"]) {
      const f = extractFunction(src, n);
      expect(f.startsWith(`function ${n}(`)).toBe(true);
      expect(() => new Function(`return (${f})`)()).not.toThrow();
    }
    expect(callExpr("function a(x, y) { return x + y; }", [1, 2])).toBe("(function a(x, y) { return x + y; }).apply(null, [1,2])");
    expect(() => extractFunction(src, "nope")).toThrow(/not found/);
  });
  it("maps the web helper's keys to Playwright's", () => {
    expect(playwrightKeys("enter")).toBe("Enter");
    expect(playwrightKeys("cmd+a")).toBe("ControlOrMeta+a");
    expect(playwrightKeys("cmd+shift+t")).toBe("ControlOrMeta+Shift+t");
    expect(playwrightKeys("Return")).toBe("Enter");
  });
  it("swaps only Milo's bridge, only for main-process files", () => {
    const p = swapBridge();
    const r = (src: string, imp: string) => (p.resolveId as (s: string, i: string) => string | null)(src, imp);
    expect(r("./bridge", "/repo/src/main/d2l.ts")).toMatch(/evals[\\/]student[\\/]fakeBridge\.ts$/);
    expect(r("./bridge.ts", "/repo/src/main/webagent.ts")).toMatch(/fakeBridge\.ts$/);
    expect(r("./bridge", "/repo/src/renderer/x.ts")).toBeNull();
    expect(r("./bridgeUtil", "/repo/src/main/d2l.ts")).toBeNull();
  });
});
