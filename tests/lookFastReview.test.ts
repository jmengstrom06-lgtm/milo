// Review fixes for the fast look (Dec 4 2026): never teach one problem while the box sits on another, never reuse
// the wrong lesson, never promise parts the lesson doesn't have, the "Which one?" question, the bare ask and the
// do-mode card, and at most one extra paid call. Fake clocks and recorded answers only, no AI.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonCache, overlapRatio, problemKey, runFastLook, sameProblem, type FastDeps, type Head, type LookEvent, type Located } from "../src/main/lookFast";
import { BoxDirector, LiveLesson, livePlan, runParts, type PStep } from "../src/main/lessonParts";
import { localRoute } from "../src/renderer/localRoute";
import { needsWhichCheck } from "../src/main/areaRules";
import { AUTO_GO_CHANGE_MS } from "../src/renderer/listenFlow";

const BOX = { x: 150, y: 320, width: 490, height: 470 };
const OTHER = { x: 150, y: 900, width: 490, height: 300 }; // the next problem down the page
const PARTS = [
  { label: "a", starts: "Find", box: { x: 160, y: 400, width: 460, height: 60 } },
  { label: "b", starts: "Find", box: { x: 160, y: 480, width: 460, height: 60 } },
  { label: "c", starts: "Give", box: { x: 160, y: 560, width: 460, height: 60 } },
];
const TEXT = "37. A poll. a) Find the proportion. b) Find the margin. c) Give the interval.";
const LINES: PStep[] = [
  { say: "First, count the Yes answers.", write: "x" },
  { say: "Then divide by 1007.", write: "y" },
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
const main = fs.readFileSync(path.join(__dirname, "../src/main/main.ts"), "utf8");

function deps(o: { located?: Located | null; head: Head; headMs?: number; locateMs?: number; agree?: boolean; streamFails?: boolean }) {
  const events: { at: number; ev: LookEvent }[] = [];
  const calls = { full: [] as string[], abort: 0, which: 0 };
  const t0 = Date.now();
  const d: FastDeps<string> = {
    emit: (ev) => events.push({ at: Date.now() - t0, ev }),
    locate: async () => (await sleep(o.locateMs ?? 800), o.located === undefined ? { found: true, box: BOX, label: "", problemText: "", parts: [] } : o.located),
    stream: async (onHead, onStep) => {
      await sleep(o.headMs ?? 1500);
      onHead(o.head);
      for (const s of LINES) onStep(s), await sleep(1000);
      await sleep(3000);
      return o.streamFails ? null : { lesson: true };
    },
    abort: () => void calls.abort++,
    full: async (why) => (calls.full.push(why), "full"),
    whichOne: async () => (calls.which++, "asked"),
    finish: async () => ({ result: "streamed", extra: [], agree: o.agree ?? true }),
  };
  return { d, events, calls };
}

/** What the page does with the events and the result (App.tsx lookLive, reduced): it speaks live lines as they
 *  come, and speaks the finished lesson the usual way only when the live one didn't stand. */
async function pageSpeaks(o: Parameters<typeof deps>[0]) {
  const { d, events } = deps(o);
  const said: string[] = [];
  const run = runFastLook(d);
  await vi.runAllTimersAsync();
  const r = await run;
  for (const e of events) if (e.ev.kind === "step") said.push(e.ev.step.say);
  const dropped = events.some((e) => e.ev.kind === "restart");
  if (!r.live || dropped) said.push(...LINES.map((l) => l.say)); // (the usual way: the finished lesson, once)
  return { said, r, events };
}

describe("never teach one problem while the box sits on another", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("no labels anywhere ('explain this problem'): the lesson's own box must sit on the located box", () => {
    expect(sameProblem({ label: "", target: BOX }, { label: "", box: BOX })).toBe(true);
    expect(sameProblem({ label: "", target: OTHER }, { label: "", box: BOX })).toBe(false);
    expect(sameProblem({ label: "", target: null }, { label: "", box: BOX })).toBe(false); // can't tell = no
    expect(sameProblem({ label: "37", target: OTHER }, { label: "#37", box: BOX })).toBe(true); // both printed: the labels decide
    expect(overlapRatio(BOX, { ...BOX, x: BOX.x + 20 })).toBeGreaterThan(0.9);
  });

  it("unlabeled disagreement: not one live line is spoken, and the finished lesson is spoken once (no double speech)", async () => {
    const { said, r, events } = await pageSpeaks({ head: { found: true, target: OTHER, label: "" } });
    expect(events.some((e) => e.ev.kind === "step")).toBe(false);
    expect(r.live).toBe(false);
    expect(said).toEqual(LINES.map((l) => l.say)); // each line exactly once
  });

  it("agreement (same place, no labels): the lines go out live, and nothing is said twice", async () => {
    const { said, r } = await pageSpeaks({ head: { found: true, target: { ...BOX, y: BOX.y + 10 }, label: "" } });
    expect(r.live).toBe(true);
    expect(said).toEqual(LINES.map((l) => l.say));
  });

  it("the lesson's first fields name nothing (no label, no box): never spoken live", async () => {
    const { r, events } = await pageSpeaks({ head: { found: true, target: null, label: "" } });
    expect(r.live).toBe(false);
    expect(events.some((e) => e.ev.kind === "step")).toBe(false);
  });

  it("lines are held until the check has run: the box can be up, the voice waits", async () => {
    const { events } = await pageSpeaks({ head: { found: true, target: BOX, label: "" }, locateMs: 100, headMs: 2000 });
    const located = events.find((e) => e.ev.kind === "located")!;
    const firstStep = events.find((e) => e.ev.kind === "step")!;
    expect(located.at).toBe(100);
    expect(firstStep.at).toBeGreaterThanOrEqual(2000);
  });

  it("the finished lesson turns out to be about another problem: restart, nothing more live, the usual way", async () => {
    const { r, events } = await pageSpeaks({ head: { found: true, target: BOX, label: "" }, agree: false });
    expect(r.live).toBe(false);
    expect(events.map((e) => e.ev.kind)).toContain("restart");
    expect(events.map((e) => e.ev.kind)).not.toContain("done");
  });

  it("the app shows a fast result live only when main says it stood (streamed), and drops what was shown otherwise", () => {
    expect(app).toMatch(/if \(lv && !dropped && r\.ok && r\.streamed && lv\.steps\.length\)/);
    expect(main).toMatch(/const agree = !located\?\.box \|\| sameProblem\(\{ label: L\.target_label, target: own \}, located\)/);
    expect(main).toMatch(/return result\.ok \? \{ \.\.\.result, streamed: live \} : result;/);
  });
});

describe("at most one extra paid call, each one logged", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a label mismatch costs no extra lesson call (the streamed lesson is shown the usual way)", async () => {
    const x = deps({ head: { found: true, target: BOX, label: "36" }, located: { found: true, box: BOX, label: "37", problemText: "", parts: [] } });
    const run = runFastLook(x.d);
    await vi.runAllTimersAsync();
    expect((await run).result).toBe("streamed");
    expect(x.calls.full).toEqual([]);
  });
  it("the stream fails: exactly one fallback lesson call", async () => {
    const x = deps({ head: { found: true, target: BOX, label: "" }, streamFails: true });
    const run = runFastLook(x.d);
    await vi.runAllTimersAsync();
    await run;
    expect(x.calls.full).toEqual(["stream_failed"]);
  });
  it("nothing found: the stream is stopped before the one fallback call", async () => {
    const x = deps({ head: { found: true, target: BOX, label: "" }, located: { found: false, box: null, label: "", problemText: "", parts: [] } });
    const run = runFastLook(x.d);
    await vi.runAllTimersAsync();
    await run;
    expect(x.calls.abort).toBe(1);
    expect(x.calls.full).toEqual(["not_found"]);
  });
  it("each extra call is logged with why (lesson fallback, math redo, unused early chat, chat fallback)", () => {
    expect(main).toMatch(/bb\("cost", "extra_call", \{ why, call: "lesson" \}\)/);
    expect(main).toMatch(/bb\("cost", "extra_call", \{ why: "math_redo", call: "lesson" \}\)/);
    expect(app).toMatch(/bb\("cost_extra_call", \{ why: `early_chat_unused_\$\{why\}` \}\)/);
    expect(app).toMatch(/bb\("cost_extra_call", \{ why: "chat_stream_failed" \}\)/);
  });
  it("a failed chat stream is not retried in main (the page makes the one fallback call)", async () => {
    const { askMiloStream } = await import("../src/main/brain");
    const r = await askMiloStream([{ role: "user", content: "hi" }], () => {}, true, undefined, async () => ({ ok: false as const, text: "stream broke" }));
    expect(r).toEqual({ ok: false, text: "stream broke" });
  });
  it("unused early answers are stopped: the router said it's not chat, the card was cancelled, or other words were used", () => {
    expect(app).toMatch(/r\.kind !== "chat"\) \{\s*earlyChat\.current = null;\s*dropEarlyChat\(e, "not_chat"\);/);
    expect(app).toMatch(/function cancelPending\(\) \{[\s\S]{0,200}dropEarlyChat\(earlyChat\.current, "cancelled"\)/);
    expect(app).toMatch(/window\.milo\.askAbort\(e\.s\.id\)/);
  });
});

describe('"Which one?" is back (two windows could hold the problem)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("the question goes up, nothing is shown or spoken, and the lesson stream is stopped", async () => {
    const x = deps({ head: { found: true, target: BOX, label: "" }, located: { found: false, box: null, label: "", problemText: "", parts: [], which: { question: "Which one?" } } });
    const run = runFastLook(x.d);
    await vi.runAllTimersAsync();
    expect((await run).result).toBe("asked");
    expect(x.calls.which).toBe(1);
    expect(x.calls.abort).toBe(1);
    expect(x.events).toEqual([]);
  });
  it("main runs it quietly (nothing flashes), only when two windows are plausible, and the locate call looks where it picked", () => {
    expect(main).toMatch(/if \(!quiet\) overlay\?\.webContents\.send\("milo:area-flash"/);
    const start = main.slice(main.indexOf("async function startLocate("), main.indexOf('ipcMain.handle("milo:look-prepare"'));
    expect(start).toMatch(/const plausible = needsWhichCheck\(/);
    expect(start).toMatch(/if \(plausible\) \{\s*const which = await focusFor\(shot, toJpeg\(shot\.full, 1568\), request, true, true\)/);
    // Dec 7 (speed): the locate call starts beside the check, and its answer stands only if the problem it found is
    // inside the picked region; otherwise it looks again in the dimmed picture (so it still looks where it picked)
    expect(start.indexOf("const firstP = locateProblem(")).toBeLessThan(start.indexOf("if (plausible) {"));
    expect(start).toMatch(/dimOutside\(resized, which\.box\)[\s\S]{0,600}if \(inRegion\(t, which\.box\)\) r = first;[\s\S]{0,200}r = await locateProblem\(small\.b64/);
    expect(start.match(/focusFor\(/g)).toHaveLength(1);
  });
  it("the local check: a picked area or a front window that fills the screen never pays for it", () => {
    const screen = { x: 0, y: 0, width: 1440, height: 900 };
    expect(needsWhichCheck({ picked: true, front: null, screen })).toBe(false);
    expect(needsWhichCheck({ picked: false, front: { x: 0, y: 25, width: 1440, height: 875 }, screen })).toBe(false);
    expect(needsWhichCheck({ picked: false, front: { x: 0, y: 25, width: 720, height: 875 }, screen })).toBe(true); // room for a second window
    expect(needsWhichCheck({ picked: false, front: null, screen })).toBe(true);
  });
  it("the do-mode card's answer is reused at look time (no second check): kept even when it was 'Which one?'", () => {
    const prep = main.slice(main.indexOf('ipcMain.handle("milo:look-prepare"'), main.indexOf('ipcMain.on("milo:look-prepare-drop"'));
    expect(prep).toMatch(/if \(loc\?\.which\) return \{ ok: false, which: true \};/);
    expect(prep).not.toMatch(/prepared = null;\s*return \{ ok: false, which/);
    // the same problem by its number counts as the same ask (the card's words and the routed words can differ)
    expect(main).toMatch(/problemKey\("", p\.request\) !== problemKey\("", request\)/);
  });
  it("a prepared picture is ALWAYS checked against the screen before use (moved or unknown: a fresh one)", () => {
    const take = main.slice(main.indexOf("async function takePrepared("), main.indexOf("async function freshShot("));
    expect(take).toMatch(/const patch = loc\?\.box \?\? \{ x: 0, y: 0, width: wa\.width, height: wa\.height \};\s*const now = await captureScreen\(true\);\s*if \(!now\.ok \|\| regionMoved\(/);
  });
});

describe("reuse only a lesson for the same numbered problem", () => {
  it("'teach me this one' is never reused (it could be any problem on the page)", () => {
    expect(problemKey("teach", "teach me this one")).toBe("");
    expect(problemKey("teach", "explain this problem")).toBe("");
    const c = new LessonCache<string>(() => 0);
    c.put(problemKey("teach", "teach me this one"), BOX, new Uint8Array([1]), "the first one");
    expect(c.get(problemKey("teach", "teach me this one"), () => true)).toBeNull();
    expect(c.size).toBe(0);
  });
  it("a numbered problem still is", () => {
    const c = new LessonCache<string>(() => 0);
    c.put(problemKey("teach", "problem 37"), BOX, new Uint8Array([1]), "37");
    expect(c.get(problemKey("teach", "look at problem 37"), () => true)).toBe("37");
  });
});

describe("live parts never promise what the lesson doesn't have", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const run = (live: LiveLesson, mode: "teach" | "do" = "teach") => {
    const said: string[] = [];
    const p = runParts(live.plan, live.steps, new BoxDirector(live.plan, BOX), { mode, fromPart: 0 }, {
      more: (pp, k) => live.waitFor(pp, k),
      say: async (t) => void said.push(t),
      sleep: (ms) => sleep(ms),
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    return { said, p };
  };

  it("the locate call found a, b, c but the lesson tags nothing: one problem, one box, no 'Ready for part B?'", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"), BOX);
    const { said, p } = run(live);
    live.add(LINES[0]);
    setTimeout(() => (live.add(LINES[1]), live.finish()), 500);
    await vi.runAllTimersAsync();
    expect(await p).toEqual({ end: "done" });
    expect(live.plan.parts).toHaveLength(1);
    expect(live.plan.parts[0]).toMatchObject({ label: "", box: BOX });
    expect(said).toEqual(LINES.map((l) => l.say));
  });

  it("teach: 'Ready for part B?' only once part B really has a line; never about nothing", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"), BOX);
    const { said, p } = run(live);
    live.add({ part: "a", say: "Part a.", write: "" });
    setTimeout(() => live.finish(), 1000); // the lesson ends with part A only
    await vi.runAllTimersAsync();
    await p;
    expect(said).toEqual(["Part a."]);
  });

  it("a part B line arriving before part A's: A is not skipped, and is said first", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"), BOX);
    const { said, p } = run(live, "do");
    live.add({ part: "a", say: "Part a starts.", write: "" }); // (tags confirmed)
    setTimeout(() => live.add({ part: "c", say: "Part c.", write: "" }), 100);
    setTimeout(() => live.add({ part: "b", say: "Part b, late.", write: "" }), 300);
    setTimeout(() => live.finish(), 600);
    await vi.runAllTimersAsync();
    await p;
    expect(said).toEqual(["Part a starts.", "Part b, late.", "Part c."]);
  });

  it("one stray part B line doesn't close part A: a later A line is still said before B", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"), BOX);
    const { said, p } = run(live, "do");
    live.add({ part: "a", say: "a1", write: "" });
    setTimeout(() => live.add({ part: "b", say: "b1", write: "" }), 100);
    setTimeout(() => live.add({ part: "a", say: "a2", write: "" }), 200);
    setTimeout(() => live.add({ part: "b", say: "b2", write: "" }), 300);
    setTimeout(() => live.add({ part: "c", say: "c1", write: "" }), 400);
    setTimeout(() => live.finish(), 500);
    await vi.runAllTimersAsync();
    await p;
    expect(said).toEqual(["a1", "a2", "b1", "b2", "c1"]);
  });

  it("the opening line names the problem only ('Problem 37.'), never a count the lesson hasn't confirmed", () => {
    expect(app).toMatch(/const line = locateLine\(lv\.plan\);/);
    expect(app).toMatch(/new LiveLesson\(livePlan\(ev\.problemText, ev\.box, ev\.parts, ev\.label\), ev\.box\)/);
  });
});

describe("local routes that skipped the card wrongly", () => {
  it.each(["check number 4", "check problem 4", "read number 2", "read question 2", "move to my other monitor", "move to the left display", "move to the left monitor"])("%s -> the router decides", (t) => {
    expect(localRoute(t)).toBeNull();
  });
});

describe("the early screenshot, the bare ask, the do-mode card, stop, and restarts", () => {
  it("only an explicit 'stop' (or a new request) drops a chat answer; mute or push-to-talk keep it on screen, quietly", () => {
    // (part A, deliberate: SPEC2 3.2 item 4 moves the body of `case "hush"` into `const stopEverything`, and the case calls it. The pin is the same fact in either place: an explicit stop bumps stopRun first.)
    expect(app).toMatch(/case "hush":\s*(?:stopRun\.current\+\+;|stopEverything\(\);\s*return;)/);
    if (/case "hush":\s*stopEverything\(\)/.test(app)) expect(app).toMatch(/const stopEverything = \(\)[^{]*\{\s*stopRun\.current\+\+;/);
    expect(app).toMatch(/bb\("card_run"[^\n]*\n\s*stopRun\.current\+\+;/);
    // (Dec 8: during a lesson the quiet answer goes in his bubble instead, so the lesson stays up. Still on screen.)
    expect(app).toMatch(/if \(!voiced\(\)\) \{\s*setChatOpen\(!o\.inLesson\);[^\n]*\n\s*setBubble\(o\.inLesson \? reply\.text\.slice\(0, 400\) : null\);/);
    const chat = app.slice(app.indexOf("const chat = async"), app.indexOf("// ---- voice commands"));
    expect(chat).not.toMatch(/hushRun\.current !== run\) \{\s*\/\/[^\n]*\n\s*window\.milo\.askAbort/);
  });
  it("an unused early screenshot is dropped, and it lives longer than the card's longest pause", () => {
    const ms = Number(main.match(/const PRESHOT_MS = (\d+);/)![1]);
    expect(ms).toBeGreaterThan(AUTO_GO_CHANGE_MS);
    expect(main).toMatch(/setTimeout\(\(\) => preShot === mine && \(preShot = null\), PRESHOT_MS \+ 100\)/);
  });
  it("bare 'look at problem 37': the question at once, the picture and locate call meanwhile, no lesson until they answer", () => {
    expect(app).toMatch(/if \(num\) return void askTeachOrDo\(said, num, ticket\);/);
    const ask = app.slice(app.indexOf("const askTeachOrDo = async"), app.indexOf("const handleThis = async"));
    expect(ask.indexOf("const asked = say(line);")).toBeLessThan(ask.indexOf("window.milo.lookPrepare(said)"));
    expect(ask.match(/lookRef\.current\(/g)).toHaveLength(1); // only from their pick
    const prep = main.slice(main.indexOf('ipcMain.handle("milo:look-prepare"'), main.indexOf('ipcMain.on("milo:look-prepare-drop"'));
    expect(prep).not.toMatch(/streamLesson|teachFromScreen/); // no lesson is paid for on a guess
    expect(main).toMatch(/const prep = opts\?\.stream === true && !focus && !again \? await takePrepared\(/);
  });
  it("do mode keeps the card; during it only the picture and locate call run, and cancel throws both away", () => {
    expect(localRoute("do number 5 for me")?.skipCard).toBeFalsy();
    expect(app).toMatch(/if \(loc\?\.kind === "look" && loc\.mode === "do"\) \{[\s\S]{0,400}window\.milo\.lookPrepare\?\.\(/);
    expect(app).toMatch(/function cancelPending\(\) \{[\s\S]{0,400}window\.milo\.lookPrepareDrop\?\.\(\);/);
  });
  it("a line cut off by the next one never unmutes the mic while that one plays (per-say token)", () => {
    expect(app).toMatch(/const myTok = \+\+sayTok\.current;/);
    expect(app).toMatch(/setTimeout\(\(\) => sayTok\.current === myTok && ears\.current\?\.mute\(false\), 250\)/);
  });
  it("'stop' before the first sentence stops the streamed answer and its request; a failed stream gives one coherent answer", () => {
    expect(app).toMatch(/hushRun\.current\+\+;/);
    expect(app).toMatch(/if \(stopRun\.current !== stop\) \{\s*\/\/[^\n]*\n\s*window\.milo\.askAbort\(s\.id\);/);
    expect(app).toMatch(/restart \? `Let me try that again\. \$\{sp\.say\}`/);
    expect(main).toMatch(/ipcMain\.on\("milo:ask-abort"[\s\S]{0,120}askStops\.get\(String\(id \?\? ""\)\)\?\.abort\(\)/);
  });
  it("a restart after he started talking: 'Let me look again.' and the progress line, never long silence", () => {
    expect(app).toMatch(/if \(announce && spoke && id === runId\.current\) \{[\s\S]{0,200}void say\("Let me look again\."\);\s*startProgress\(request\);/);
  });
});
