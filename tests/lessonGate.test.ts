// Dec 7, 12:20pm, Jake: "Milo didn't give much context ... on the notepad. Next didn't work one time ... he stayed
// mute." The log: the lesson's steps were tagged a, b, b, b, c, c (every part had lines); "next" was heard and
// logged as a move from A to B twice, and he said nothing. Each notebook line was 20 to 80 characters.
// The gate: every part gets lines, a move never ends in silence, the notebook stands on its own. $0.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { MODE_RULES, PARTS_RULES, STREAM_TEACH_TOOL, TEACH_TOOL } from "../src/main/brain";
import { LiveLesson, PartSession, adoptLessonParts, livePlan, planLesson } from "../src/main/lessonParts";

const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
const WHOLE = { x: 148, y: 480, width: 420, height: 376 };
const PARTS = [
  { label: "a", starts: "Find the mean", box: { x: 150, y: 520, width: 400, height: 60 } },
  { label: "b", starts: "Find the median", box: { x: 150, y: 600, width: 400, height: 60 } },
  { label: "c", starts: "Find the mode", box: { x: 150, y: 680, width: 400, height: 60 } },
];
const STEPS = ["a", "b", "b", "b", "c", "c"].map((part, i) => ({ part, say: `Part ${part}. Line ${i}.`, write: "w" }));

describe("every part gets lines", () => {
  it("the lesson is told so: each printed part at least one step, never stopping after the first", () => {
    expect(PARTS_RULES).toMatch(/EVERY printed part gets at least one step\. Never stop after the first part/);
    expect(MODE_RULES.teach).toMatch(/a problem with printed parts: 2 to 3 steps for EACH part/);
  });
  it("the finished plan and the plan on screen agree (Jake's Mac: the text was never copied, so one said 1 part and the other 3)", () => {
    const fin = planLesson({ target_label: "37", steps: STEPS, problem_text: "" } as never, WHOLE, PARTS);
    expect(fin.parts.map((p) => [p.label, p.steps])).toEqual([["A", [0]], ["B", [1, 2, 3]], ["C", [4, 5]]]);
    const live = new LiveLesson(livePlan("", WHOLE, [], "37"), WHOLE);
    expect(adoptLessonParts(live.plan, WHOLE, "", PARTS, 0)).toBe(true);
    STEPS.forEach((s) => live.add(s as never));
    expect(live.plan.parts.map((p) => [p.label, p.steps])).toEqual(fin.parts.map((p) => [p.label, p.steps]));
  });
});

describe("a move never ends in silence", () => {
  it("the lesson's own machinery: 'next' after the lesson finished speaks part B's first line", async () => {
    const live = new LiveLesson(livePlan("", WHOLE, [], "37"), WHOLE);
    adoptLessonParts(live.plan, WHOLE, "", PARTS, 0);
    STEPS.forEach((s) => live.add(s as never));
    live.endLines();
    live.finish();
    const said: string[] = [];
    const session = new PartSession(live.plan, live.steps as never, WHOLE, "teach", {
      more: (p: number, k: number) => live.waitFor(p, k),
      say: async (t: string, onChunk: (c: number) => void) => void (said.push(t), onChunk(0)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      hush: () => {},
      flow: () => false,
      onStep: () => {},
      onPart: () => {},
    } as never);
    expect(await session.go(0)).toEqual({ end: "waiting", next: 1 });
    const mv = session.move({ kind: "next" });
    expect(mv).toEqual({ go: 1, only: false });
    said.length = 0;
    await session.go(1);
    expect(said.slice(0, 3)).toEqual(["Part b. Line 1.", "Part b. Line 2.", "Part b. Line 3."]);
  });
  const nav = app.slice(app.indexOf("nav: (nav, byHand = false) => {"), app.indexOf("// Problem order (A, B, C) unless they asked for one part."));
  it("the app: a move whose run has gone stale, that throws, or that says nothing in 2.5 s is picked up again from that part", () => {
    expect(app).toMatch(/const LESSON_SILENT_MS = 2500;/);
    expect(nav).toMatch(/if \(!alive\) return again\("stale_run"\);/);
    expect(nav).toMatch(/if \(saidCount\.current === before && partCtl\.current === ctl && id === runId\.current && \(plan\.parts\[to\]\?\.steps\.length \?\? 0\) > 0\) again\("silent"\);/);
    expect(nav).toMatch(/await go\(to, only\)\.catch\(\(e\) => \{\s+bb\("lesson_go_error"/);
    // picked up again = the same lesson, from the part they asked for (no new AI call)
    expect(nav).toMatch(/lookRef\.current\(m, request, whole, byVoice, \{ preset: \{ ok: true, lesson: \{ \.\.\.L, intro: "" \}, box: whole, others: \[\], area: false, label: problemLabel\.current, plan \} as LookOk, startPart: to \}\);/);
    expect(app).toMatch(/saidCount\.current\+\+;/);
  });
  it("the app: a part with no lines, and none coming, is worked out on their 'next' (he says so first)", () => {
    expect(nav).toMatch(/if \(!\(plan\.parts\[to\]\?\.steps\.length \?\? 0\) && !\(more \? await more\(to, 0\) : false\)\) \{/);
    expect(nav).toMatch(/await say\(label \? `Let me work out part \$\{label\}\.` : "Let me work that out\."\);/);
    // ...only on their own click or key: working it out sends a picture of the screen. A spoken "next" (anyone in
    // the room) gets one line and no look.
    const noLines = nav.slice(nav.indexOf('why: "no_lines"'), nav.indexOf("const before = saidCount.current;"));
    expect(noLines.indexOf("if (!byHand) return")).toBeGreaterThan(0);
    expect(noLines.indexOf("if (!byHand) return")).toBeLessThan(noLines.indexOf("lookRef.current("));
    expect(noLines).toMatch(/Tap Next and I will\./);
    // ...and not after the lesson was closed or replaced while he said so
    expect(noLines).toMatch(/await say\(label \? `Let me work out[^\n]+\n\s+if \(partCtl\.current !== ctl \|\| id !== runId\.current\) return;/);
  });
  it("every recovery is in the log with counts only (never the lesson's words)", () => {
    const state = nav.slice(nav.indexOf("const state = () =>"), nav.indexOf("const again ="));
    expect(state).not.toMatch(/\.say|\.write|request|text/);
  });
});

describe("the notebook stands on its own", () => {
  it("each step's page: the idea, the formula with the problem's numbers, what it gives; never a bare number", () => {
    expect(MODE_RULES.teach).toMatch(/"write" is the page the student studies from, so it has to stand on its own without the voice/);
    expect(MODE_RULES.teach).toMatch(/never a bare number or a single symbol/);
    const write = (TEACH_TOOL.input_schema.properties.steps as { items: { properties: { write: { description: string } } } }).items.properties.write.description;
    expect(write).toMatch(/the idea in a few words, the formula with this problem's numbers, and what it gives/);
    expect(write).not.toMatch(/Short\./);
    // the streamed lesson uses the same step shape
    expect(STREAM_TEACH_TOOL.input_schema.properties.steps).toBe(TEACH_TOOL.input_schema.properties.steps);
  });
});

// The pass list: `npm run presence` judges the lesson too, from one session's log.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { lessonChecks } = require("../tools/presence-report.cjs") as { lessonChecks: (evs: Record<string, unknown>[]) => { name: string; ok: boolean | null; worst: number | null; n: number }[] };
const E = (at: number, src: string, ev: string, d: Record<string, unknown> = {}) => ({ at, src, ev, ...d });
const lookEv = (at: number, parts: string[], tags: (string | null)[], write: number) =>
  E(at, "ipc", "look", { args: ["teach"], out: { ok: true, lesson: { parts: parts.map((label) => ({ label })), steps: tags.map((part) => ({ part, say: "x", write: "w".repeat(write) })) } } });
const res = (evs: Record<string, unknown>[]) => Object.fromEntries(lessonChecks(evs).map((c) => [c.name, c.ok]));

describe("npm run presence: the lesson's own checks", () => {
  it("Jake's 12:16pm run fails where it should: a silent next, a thin notebook, a slow first step", () => {
    const evs = [
      E(0, "lat", "first_step_ready", { dt: 30778 }),
      lookEv(100, ["a", "b", "c"], ["a", "b", "b", "b", "c", "c"], 40),
      E(20000, "app", "lesson_nav", { nav: "next", from: 0, to: 1 }), // heard, logged, and then nothing
      E(26000, "app", "lesson_nav", { nav: "next", from: 0, to: 1 }),
    ];
    expect(res(evs)).toEqual({ next_spoke: false, lesson_rescue: true, parts_lines: true, notebook: false, first_step: false });
    expect(lessonChecks(evs).find((c) => c.name === "next_spoke")).toMatchObject({ n: 2, worst: 2 });
  });
  it("a good lesson passes: he speaks within 3 s of every move, every part has lines, the notebook has substance", () => {
    const evs = [
      E(0, "lat", "first_step_ready", { dt: 9000 }),
      lookEv(100, ["a", "b"], ["a", "a", "b", "b"], 120),
      E(20000, "app", "lesson_nav", { nav: "next", from: 0, to: 1 }),
      E(20050, "app", "say", {}),
    ];
    expect(res(evs)).toEqual({ next_spoke: true, lesson_rescue: true, parts_lines: true, notebook: true, first_step: true });
  });
  it("the wait for the first step is counted from when the look began, not from the 'teach it, or do it?' question", () => {
    const evs = [E(0, "lat", "heard_final", {}), E(17000, "lat", "look_go", {}), E(29000, "lat", "first_step_ready", { dt: 29000 })];
    expect(lessonChecks(evs).find((c) => c.name === "first_step")).toMatchObject({ worst: 12000, ok: true });
  });
  it("a part with no lines, and a move that had to be picked up again, both fail", () => {
    expect(res([lookEv(0, ["a", "b", "c"], ["a", "a", "a"], 100)]).parts_lines).toBe(false);
    expect(res([lookEv(0, ["a", "b"], ["a", "b"], 100), E(10, "app", "lesson_recover", { why: "silent" })]).lesson_rescue).toBe(false);
  });
  it("a move at the edge ('That was the last part.') is not a silent move, and no lesson means not measured", () => {
    expect(res([E(0, "app", "lesson_nav", { nav: "next", from: 2, edge: "last" })]).next_spoke).toBeNull();
    expect(res([])).toEqual({ next_spoke: null, lesson_rescue: null, parts_lines: null, notebook: null, first_step: null });
  });
  it("the report never prints a lesson's words: lengths and labels only", () => {
    const src = fs.readFileSync("tools/presence-report.cjs", "utf8");
    const fn = src.slice(src.indexOf("function lessonChecks"), src.indexOf("/** PASS only when"));
    expect(fn).not.toMatch(/console\.log/);
    expect(fn).toMatch(/String\(\(st && st\.write\) \|\| ""\)\.length/);
  });
});

// Dec 7, 3:09pm, Jake: "he doesn't respond to the first next, it's always the second." The log: 1.2 s after
// "Ready for part B?" his answer window was open, so the line went to live words; when "Next." came back the
// window had closed and it was dropped as "no wake word". The second "next" was heard on the Mac and worked.
import { controlLine } from "../src/main/lessonParts";
describe("a control that came back through live words with no 'Milo' still moves the lesson", () => {
  it("a whole short line that is only a control", () => {
    expect(controlLine("Next.", false)).toEqual({ kind: "next" });
    expect(controlLine("Go back.", false)).toEqual({ kind: "back" });
    expect(controlLine("Part B", false)).toMatchObject({ kind: "part", label: "B" });
  });
  it("anything longer, or with another word in it, is not (it stays ignored: no wake word)", () => {
    for (const t of ["What's next on the list for tonight?", "Next week we have the exam", "I went back home", "", "Thanks"]) expect(controlLine(t, false), t).toBeNull();
  });
  it("the app: only while a lesson with parts is up, before the line is dropped", () => {
    const branch = app.slice(app.indexOf("if (!w.woke) {"), app.indexOf('bb("ignored_no_wake_word"'));
    expect(branch).toMatch(/const ctx = commandCtx\(\{ lesson: !!lessonRef\.current && !!partCtl\.current, multi: !!partCtl\.current\?\.multi, waiting: !!partCtl\.current\?\.waiting\(\) \}\);/);
    expect(branch).toMatch(/const ctl0 = ctx \? controlLine\(text, ctx\.waiting\) : null;/);
    expect(branch).toContain('const ctl = ctl0 && (!ctx?.single || ctl0.kind === "repeat") ? ctl0 : null;'); // (Dec 8: a lesson with no parts has no moves)
    expect(branch).toMatch(/return void partCtl\.current\.nav\(ctl\);/); // (spoken: never by hand, so it can never start a look)
  });
});

describe("a deadline alert never talks over a look in flight", () => {
  it("Dec 7, Jake picked an area, pressed Teach me, and 15 s into the wait was told a Final Exam was due", () => {
    expect(app).toMatch(/radarBusy\.current = busy \|\| setup \|\| speaking/);
    expect(app).toMatch(/if \(!force && \(h < 8 \|\| h >= 23 \|\| radarBusy\.current\)\) return;/);
  });
});
