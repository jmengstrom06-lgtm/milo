// Homework with parts (Dec 4, Jake's log 18:02 to 18:17): the box surrounded problem 37, Milo said "part A", and
// the box shrank to part C. The box must follow what he is SAYING, in order, be Milo purple, and be steerable.
// $0: a recorded lesson, a fake voice and a fake audio device. No AI, no speech API.
import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
import {
  acceptRefine,
  APPROACHES,
  BOX_PURPLE,
  BoxDirector,
  helpOpening,
  isReexplain,
  keyNav,
  modeIsClear,
  navMove,
  openingAnswer,
  openingLine,
  parseLessonNav,
  partLabel,
  planLesson,
  previousExplanation,
  printedParts,
  reexplainPrompt,
  replanAfterRetry,
  RetryCount,
  runParts,
  spliceRetry,
  wantedPart,
  WHICH_PROBLEM,
  WORKED_EXAMPLE_OFFER,
  type LessonPlan,
  type PBox,
  type RunDeps,
  ownPartsRun,
} from "../src/main/lessonParts";
import { Highlight, PartStrip } from "../src/renderer/Effects";
import { pickSpoken } from "../src/renderer/exact";
import { PARTS_RULES, teachFromScreen } from "../src/main/brain";

// ---- the fixture: problem 37, three printed parts ----------------------------------------------------------
const WHOLE: PBox = { x: 153, y: 347, width: 483, height: 437 };
const A: PBox = { x: 170, y: 470, width: 440, height: 40 };
const B: PBox = { x: 170, y: 520, width: 440, height: 60 };
const C: PBox = { x: 170, y: 633, width: 440, height: 36 };
const TEXT =
  "37. A poll of 1007 adults asked whether the country is headed in the right direction. Use the RightDirection file.\n" +
  "a. Find the point estimate of the proportion who said Yes.\n" +
  "b. At 95% confidence, what is the margin of error?\n" +
  "c. What is the 95% confidence interval for the proportion who said Yes?";
const lesson3 = () => ({
  found: true,
  topic: "Confidence interval for proportion",
  intro: "Got it, number 37. Let's lay out the method.",
  target_label: "37",
  problem_text: TEXT,
  steps: [
    { part: "a", say: "Part a is the point estimate. Count the Yes responses, then divide by the sample size, one thousand seven.", write: "$\\bar p = x/1007$" },
    { part: "b", say: "Part b is the margin of error. First get the standard error from your p-hat.", write: "$SE$" },
    { part: "b", say: "Multiply by the critical value, one point nine six. That product is your margin of error.", write: "$ME = 1.96 SE$" },
    { part: "c", say: "Part c is the interval itself. Take p-hat, then go down and up by the margin of error.", write: "$\\bar p \\pm ME$" },
  ],
  answer: "",
  check_question: "",
  summary: "",
});
const parts3 = () => [
  { label: "a", starts: "Find the point estimate", answer: "0.41", box: A },
  { label: "b", starts: "At 95% confidence", answer: "0.030", box: B },
  { label: "c", starts: "What is the 95%", answer: "0.38 to 0.44", box: C },
];
const plan3 = () => planLesson(lesson3(), WHOLE, parts3());

/** A fake voice: nothing is "heard" until the test fires the chunk-start event for a line. */
class FakeVoice {
  lines: { text: string; chunk: (i: number) => void; done: () => void }[] = [];
  say = (text: string, onChunk: (i: number) => void) => new Promise<void>((done) => this.lines.push({ text, chunk: onChunk, done }));
  get last() {
    return this.lines[this.lines.length - 1];
  }
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};
function harness(plan: LessonPlan, v: FakeVoice) {
  const director = new BoxDirector(plan, WHOLE);
  const moves: string[] = [];
  const sleeps: number[] = [];
  const state = { alive: true, interrupted: false, revealed: [] as number[] };
  const deps: RunDeps = {
    say: v.say,
    sleep: async (ms) => void sleeps.push(ms),
    alive: () => state.alive,
    interrupted: () => state.interrupted,
    onStep: (i) => state.revealed.push(i),
    onPart: (pi) => moves.push(plan.parts[pi].label),
  };
  return { director, moves, sleeps, state, deps };
}

describe("the plan: parts really printed in the problem, or one problem", () => {
  it("three printed parts become three ordered parts, each with its own region and its own lines", () => {
    const p = plan3();
    expect(p.parts.map((x) => x.label)).toEqual(["A", "B", "C"]);
    expect(p.parts.map((x) => x.box)).toEqual([A, B, C]);
    expect(p.parts.map((x) => x.steps)).toEqual([[0], [1, 2], [3]]);
    expect(p.problem).toBe("37");
    expect(p.note).toBe("");
  });
  it("follows problem order (A, B, C) even when the model lists parts or steps out of order", () => {
    const L = lesson3();
    L.steps = [L.steps[3], L.steps[0], L.steps[1], L.steps[2]]; // c first
    const p = planLesson(L, WHOLE, [parts3()[2], parts3()[0], parts3()[1]]);
    expect(p.parts.map((x) => x.label)).toEqual(["A", "B", "C"]);
    expect(p.order.map((i) => L.steps[i].part)).toEqual(["a", "b", "b", "c"]);
  });
  it("an old single-region lesson (no parts, no tags) is one step with every line, and no label", () => {
    const old = { steps: [{ say: "First, the setup.", write: "x" }, { say: "Then solve.", write: "y" }] };
    const p = planLesson(old, WHOLE);
    expect(p.parts).toHaveLength(1);
    expect(p.parts[0]).toMatchObject({ label: "", box: WHOLE, steps: [0, 1] });
    expect(p.note).toBe("");
    expect(partLabel(p, 0)).toBe("");
  });
  it("parts the problem's text does not have are never faked: quietly one problem (no announcement)", () => {
    const L = { ...lesson3(), problem_text: "37. A poll of 1007 adults asked whether the country is headed in the right direction. Find the interval." };
    const p = planLesson(L, WHOLE, parts3());
    expect(p.parts).toHaveLength(1);
    expect(p.parts[0].box).toEqual(WHOLE);
    expect(p.parts[0].steps).toEqual([0, 1, 2, 3]);
    expect(p.note).toBe(""); // nothing is said about it
    expect(p.why).toBe("no_markers_in_text"); // (the log still knows why)
    expect(partLabel(p, 0)).toBe("");
    // a label that isn't printed, regions on top of each other, a region off the problem
    // (Dec 7: NO problem text at all used to mean one part too. On Jake's Mac the lesson never copied the text, so
    // every finished plan was one part while the lesson on screen had three. With no text, the parts' own labels
    // and first words stand in for it, exactly as the live lesson already does; every other check still applies.)
    const noText = planLesson({ ...lesson3(), problem_text: undefined }, WHOLE, parts3());
    expect(noText.parts.map((x) => x.label)).toEqual(["A", "B", "C"]);
    expect(noText.why).toBe("ok");
    expect(planLesson({ ...lesson3(), problem_text: "" }, WHOLE, parts3().map((x) => ({ ...x, box: A }))).parts).toHaveLength(1); // (on top of each other: still never)
    // ...and with no text to back them up, the parts must at least be a real run in order down the page:
    const p3 = parts3();
    expect(ownPartsRun(p3)).toBe(true);
    expect(ownPartsRun([p3[0], { ...p3[1], label: "c" }, { ...p3[2], label: "f" }])).toBe(false); // a, c, f: gaps
    expect(ownPartsRun([{ ...p3[0], label: "b" }, { ...p3[1], label: "c" }])).toBe(false); // doesn't start at the first
    expect(ownPartsRun([p3[0], { ...p3[1], box: p3[2].box }, { ...p3[2], box: p3[1].box }])).toBe(false); // out of order on the page
    expect(planLesson({ ...lesson3(), problem_text: "" }, WHOLE, [p3[0], { ...p3[1], label: "c" }, { ...p3[2], label: "f" }]).parts).toHaveLength(1);
    expect(planLesson(lesson3(), WHOLE, [...parts3(), { label: "d", starts: "Repeat for No", box: { x: 170, y: 700, width: 440, height: 30 } }]).parts).toHaveLength(1);
    expect(planLesson(lesson3(), WHOLE, parts3().map((x) => ({ ...x, box: A }))).parts).toHaveLength(1);
    expect(planLesson(lesson3(), WHOLE, [parts3()[0], parts3()[1], { ...parts3()[2], box: { x: 900, y: 40, width: 200, height: 40 } }]).parts).toHaveLength(1);
    expect(planLesson({ ...lesson3(), steps: lesson3().steps.map(({ say, write }) => ({ say, write })) }, WHOLE, parts3()).parts).toHaveLength(1);
  });
  it("reads only real part markers out of the problem's text", () => {
    expect(printedParts(TEXT)).toEqual(["a", "b", "c"]);
    expect(printedParts("(a) Find p. (b) Find the margin. (c) Build it.")).toEqual(["a", "b", "c"]);
    expect(printedParts("Compute the mean, e.g. a. simple average")).toEqual([]);
    expect(printedParts("What is the interval?")).toEqual([]);
  });
  it("the lock-on never shrinks a problem to one line of it (the real boxes from 18:05:04)", () => {
    const first = { x: 152.67857142857142, y: 347.69642857142856, width: 483.1186224489796, height: 437.31505102040813 };
    expect(acceptRefine({ x: 218.125, y: 633.375, width: 383.125, height: 35.625 }, first)).toBe(false);
    expect(acceptRefine({ x: 153.19, y: 347.25, width: 482.63, height: 437.21 }, first)).toBe(true); // the 18:03:08 lock-on
  });
});

describe("the box follows the voice, in order", () => {
  it("TEACH: A, then B, then C, each at its first chunk and never ahead of speech", async () => {
    const plan = plan3();
    const v = new FakeVoice();
    const h = harness(plan, v);
    const L = lesson3();

    let run = runParts(plan, L.steps, h.director, { mode: "teach", fromPart: 0 }, h.deps);
    await flush();
    // the line for part A is queued, but nothing has been heard yet: the box is still on the whole problem
    expect(v.last.text).toMatch(/^Part a/);
    expect(h.director.box).toEqual(WHOLE);
    expect(h.director.label()).toBe("");
    v.last.chunk(0); // the voice engine: the first chunk of part A's first line started playing
    expect(h.director.box).toEqual(A);
    expect(h.director.label()).toBe("Part A of 3");
    v.last.chunk(1);
    v.last.chunk(2);
    expect(h.director.box).toEqual(A); // later chunks of the same line never move it
    v.last.done();
    await flush();
    // after part A: a short pause, "Ready for part B?", and the box has NOT gone to B
    expect(h.sleeps).toContain(600);
    expect(v.last.text).toBe("Ready for part B?");
    v.last.chunk(0);
    expect(h.director.box).toEqual(A);
    v.last.done();
    expect(await run).toEqual({ end: "waiting", next: 1 });
    expect(h.director.box).toEqual(A);

    // "next": part B has two lines
    run = runParts(plan, L.steps, h.director, { mode: "teach", fromPart: 1 }, h.deps);
    await flush();
    expect(h.director.box).toEqual(A); // queued, not spoken
    v.last.chunk(0);
    expect(h.director.box).toEqual(B);
    expect(h.director.label()).toBe("Part B of 3");
    v.last.done();
    await flush();
    expect(v.last.text).toMatch(/^Multiply by/);
    v.last.chunk(0);
    expect(h.director.box).toEqual(B); // still part B
    v.last.done();
    await flush();
    expect(v.last.text).toBe("Ready for part C?");
    v.last.done();
    expect(await run).toEqual({ end: "waiting", next: 2 });
    expect(h.director.box).toEqual(B);

    run = runParts(plan, L.steps, h.director, { mode: "teach", fromPart: 2 }, h.deps);
    await flush();
    expect(h.director.box).toEqual(B);
    v.last.chunk(0);
    expect(h.director.box).toEqual(C);
    expect(h.director.label()).toBe("Part C of 3");
    v.last.done();
    expect(await run).toEqual({ end: "done" });
    expect(h.moves).toEqual(["A", "B", "C"]);
    expect(v.lines.map((l) => l.text).filter((t) => /^Ready/.test(t))).toEqual(["Ready for part B?", "Ready for part C?"]);
  });

  it("DO: flows on through the parts with no questions, and the box still waits for each part's first chunk", async () => {
    const plan = plan3();
    const v = new FakeVoice();
    const h = harness(plan, v);
    const run = runParts(plan, lesson3().steps, h.director, { mode: "do", fromPart: 0 }, h.deps);
    const seen: (PBox | string)[] = [];
    for (let i = 0; i < 4; i++) {
      await flush();
      seen.push(h.director.box); // before this line is heard
      v.last.chunk(0);
      seen.push(h.director.box); // the moment it starts
      v.last.done();
    }
    expect(await run).toEqual({ end: "done" });
    expect(seen).toEqual([WHOLE, A, A, B, B, B, B, C]);
    expect(v.lines.some((l) => /^Ready/.test(l.text))).toBe(false);
    expect(h.sleeps).not.toContain(600);
  });

  it("a timer never moves the box: with no chunk-start event it stays put however long the line takes", async () => {
    const plan = plan3();
    const v = new FakeVoice();
    const h = harness(plan, v);
    void runParts(plan, lesson3().steps, h.director, { mode: "do", fromPart: 0 }, h.deps);
    await flush();
    await new Promise((r) => setTimeout(r, 60));
    expect(h.director.box).toEqual(WHOLE);
    expect(h.moves).toEqual([]);
  });

  it("a cancelled run (they said next) can't move the box when its old audio event arrives late", async () => {
    const plan = plan3();
    const v = new FakeVoice();
    const h = harness(plan, v);
    const run = runParts(plan, lesson3().steps, h.director, { mode: "do", fromPart: 2 }, h.deps);
    await flush();
    h.state.alive = false;
    v.last.chunk(0);
    expect(h.director.box).toEqual(WHOLE);
    v.last.done();
    expect(await run).toEqual({ end: "cancelled" });
  });

  it("an old single-region lesson still runs: one box, every line, no label, no 'Ready for part'", async () => {
    const steps = [{ say: "First, who's in it and where.", write: "Characters" }, { say: "The story runs on the baby asking why.", write: "Q1" }];
    const plan = planLesson({ steps }, WHOLE);
    const v = new FakeVoice();
    const h = harness(plan, v);
    const run = runParts(plan, steps, h.director, { mode: "teach", fromPart: 0 }, h.deps);
    for (let i = 0; i < 2; i++) {
      await flush();
      v.last.chunk(0);
      expect(h.director.box).toEqual(WHOLE);
      expect(h.director.label()).toBe("");
      v.last.done();
    }
    expect(await run).toEqual({ end: "done" });
    expect(v.lines.map((l) => l.text)).toEqual(steps.map((s) => s.say));
    expect(h.state.revealed).toEqual([0, 1]);
  });

  it("an interruption remembers the next line, so 'keep going' picks up there", async () => {
    const plan = plan3();
    const v = new FakeVoice();
    const h = harness(plan, v);
    const run = runParts(plan, lesson3().steps, h.director, { mode: "do", fromPart: 1 }, h.deps);
    await flush();
    v.last.chunk(0);
    h.state.interrupted = true;
    v.last.done();
    expect(await run).toEqual({ end: "interrupted", step: 2 });
  });
});

describe("the real voice engine fires the chunk-start event the box moves on", () => {
  type Src = { started: boolean; onended: null | (() => void); start: () => void; stop: () => void; connect: () => void; buffer: unknown };
  let sources: Src[] = [];
  beforeEach(() => {
    sources = [];
    class FakeAudioContext {
      state = "running";
      destination = {};
      decodeAudioData = async () => ({ duration: 0.01 });
      createBufferSource = () => {
        const s: Src = { started: false, onended: null, buffer: null, connect: () => {}, start: () => void (s.started = true), stop: () => s.onended?.() };
        sources.push(s);
        return s;
      };
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("window", { milo: { log: () => {}, tts: async () => ({ ok: true, audio: "AAAA", engine: "kokoro" }), macSay: async () => ({ ok: false }) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("natural_chunks: onChunk(i) fires when piece i starts playing, not when the line is asked for", async () => {
    const { play } = await import("../src/renderer/voice");
    const events: string[] = [];
    const line = "Part b is the margin of error. First get the standard error from your p-hat. Same formula for every part, just swap in the right p-hat.";
    const done = play(line, () => events.push("start"), (i, n) => events.push(`chunk ${i}/${n}`));
    expect(events).toEqual([]); // asked for, nothing heard yet
    await flush();
    expect(sources).toHaveLength(1);
    expect(events[0]).toBe("chunk 0/" + events[0].split("/")[1]);
    expect(events.filter((e) => e.startsWith("chunk"))).toHaveLength(1); // piece 1 is made, but not playing yet
    const n = Number(events[0].split("/")[1]);
    expect(n).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) {
      await flush();
      expect(events.filter((e) => e.startsWith("chunk"))).toHaveLength(i + 1);
      sources[i].onended?.();
    }
    await done;
    expect(events.filter((e) => e.startsWith("chunk"))).toEqual(Array.from({ length: n }, (_, i) => `chunk ${i}/${n}`));
  });

  it("the 3-part lesson through the real engine: the box is A, B, C at each part's first chunk and never early", async () => {
    const { play } = await import("../src/renderer/voice");
    const plan = plan3();
    const director = new BoxDirector(plan, WHOLE);
    const log: string[] = [];
    const name = (b: PBox) => (b === WHOLE ? "whole" : b === A ? "A" : b === B ? "B" : "C");
    const deps: RunDeps = {
      say: (t, onChunk) => play(t, () => {}, (i) => onChunk(i)),
      sleep: async () => {},
      alive: () => true,
      interrupted: () => false,
      onStep: (i) => log.push(`queued step ${i}: box ${name(director.box)}`),
      onPart: (pi) => log.push(`speaking part ${plan.parts[pi].label}: box ${name(director.box)}`),
    };
    const run = runParts(plan, lesson3().steps, director, { mode: "do", fromPart: 0 }, deps);
    let ended = 0;
    let finished = false;
    void run.then(() => (finished = true));
    while (!finished) {
      await flush();
      if (sources.length > ended) sources[ended++].onended?.(); // each piece of audio plays out, one at a time
    }
    expect(await run).toEqual({ end: "done" });
    expect(log).toEqual([
      "queued step 0: box whole",
      "speaking part A: box A",
      "queued step 1: box A",
      "speaking part B: box B",
      "queued step 2: box B",
      "queued step 3: box B",
      "speaking part C: box C",
    ]);
  });
});

describe("the look of the box", () => {
  const css = fs.readFileSync("src/renderer/styles.css", "utf8");
  const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
  it("is Milo purple, about 2px, with a soft purple glow: no yellow left", () => {
    expect(BOX_PURPLE).toBe("#A77BFF");
    const ring = rule(".hl__ring");
    expect(ring).toContain("stroke: #A77BFF");
    expect(ring).toMatch(/stroke-width: 2;/);
    expect(ring).toMatch(/drop-shadow\([^)]*rgba\(167, 123, 255/);
    expect(rule(".hl--locked .hl__ring")).toContain("stroke: #A77BFF");
    for (const yellow of ["#ffcf3f", "#ffd400", "255, 207, 63"]) expect(rule(".hl__ring") + rule(".hl--locked .hl__ring") + rule("@keyframes hlPulse") + css.slice(css.indexOf("@keyframes hlPulse"), css.indexOf("@keyframes hlPulse") + 200)).not.toContain(yellow);
  });
  it("carries the small label 'Part A of 3', and nothing for a single part", () => {
    const p = plan3();
    expect([0, 1, 2].map((i) => partLabel(p, i))).toEqual(["Part A of 3", "Part B of 3", "Part C of 3"]);
    const html = renderToStaticMarkup(createElement(Highlight, { box: A, dim: false, label: partLabel(p, 0) }));
    expect(html).toContain('<span class="hl__label">Part A of 3</span>');
    const single = planLesson({ steps: [{ say: "a", write: "b" }] }, WHOLE);
    expect(renderToStaticMarkup(createElement(Highlight, { box: WHOLE, dim: false, label: partLabel(single, 0) }))).not.toContain("hl__label");
  });
  it("has the control strip under it: Part A of 3 · Next · Back · Do it for me", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(createElement(PartStrip, { box: A, label: "Part A of 3", mode: "teach", canNext: true, canBack: false, hover: noop, onNext: noop, onBack: noop, onDoIt: noop }));
    expect(html.split(/<[^>]*>/).join("")).toBe("Part A of 3·Next·Back·Do it for me");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Back<\/button>/); // nothing before part A
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Next<\/button>/);
    expect(html).not.toMatch(/submit|turn in/i);
    const strip = rule(".part-strip");
    expect(strip).toContain("#A77BFF");
  });
});

describe("steering: voice, arrow keys, bounds", () => {
  const p = plan3();
  it("understands next / go back / repeat that / just do part B, and variants", () => {
    for (const t of ["next", "Next.", "okay next", "next part", "move on", "Milo, next"]) expect(parseLessonNav(t), t).toEqual({ kind: "next" });
    for (const t of ["go back", "Go back.", "back", "previous", "previous part", "back up", "go back one"]) expect(parseLessonNav(t), t).toEqual({ kind: "back" });
    for (const t of ["repeat that", "repeat", "say that again", "one more time", "can you repeat that", "what did you say"]) expect(parseLessonNav(t), t).toEqual({ kind: "repeat" });
    expect(parseLessonNav("just do part B")).toEqual({ kind: "part", label: "B", only: true });
    expect(parseLessonNav("Just do part b.")).toEqual({ kind: "part", label: "B", only: true });
    expect(parseLessonNav("only part c")).toEqual({ kind: "part", label: "C", only: true });
    expect(parseLessonNav("go to part c")).toEqual({ kind: "part", label: "C", only: false });
    // Dec 7, Jake's video: "go back to A" (no "part") went to the chat, which said it could not move the page
    for (const [t, l] of [["go back to A", "A"], ["Go back to a.", "A"], ["back to b", "B"], ["skip to see", "C"], ["go to bee", "B"], ["Milo, go back to A", "A"]] as const) expect(parseLessonNav(t), t).toEqual({ kind: "part", label: l, only: false });
    for (const t of ["a", "see", "go back to chrome", "go to a store", "back to a different one"]) expect(parseLessonNav(t), t).toBeNull();
    expect(parseLessonNav("skip to part b")).toEqual({ kind: "part", label: "B", only: false });
    expect(parseLessonNav("part two")).toEqual({ kind: "part", label: "B", only: false });
    expect(parseLessonNav("do the second part")).toEqual({ kind: "part", label: "B", only: false });
  });
  it("'yes' / 'ready' means next only while he is waiting on 'Ready for part B?'", () => {
    expect(parseLessonNav("yes")).toBeNull();
    expect(parseLessonNav("yeah", { waiting: true })).toEqual({ kind: "next" });
    expect(parseLessonNav("I'm ready", { waiting: true })).toEqual({ kind: "next" });
    // "keep going" mid-part picks the interrupted line back up (the app's resume), so it is next only while waiting
    for (const t of ["keep going", "continue", "go on"]) {
      expect(parseLessonNav(t), t).toBeNull();
      expect(parseLessonNav(t, { waiting: true }), t).toEqual({ kind: "next" });
    }
  });
  it("leaves everything else alone", () => {
    for (const t of ["what's next on my calendar", "go back to chrome", "I got 0.41", "what is a margin of error", "open my stats class", "is part b on the test", ""]) expect(parseLessonNav(t), t).toBeNull();
  });
  it("moves correctly, with bounds at the first and the last part", () => {
    expect(navMove(p, 0, { kind: "next" })).toEqual({ go: 1, only: false });
    expect(navMove(p, 1, { kind: "next" })).toEqual({ go: 2, only: false });
    expect(navMove(p, 2, { kind: "next" })).toMatchObject({ edge: "last" });
    expect(navMove(p, 2, { kind: "back" })).toEqual({ go: 1, only: false });
    expect(navMove(p, 0, { kind: "back" })).toMatchObject({ edge: "first" });
    expect(navMove(p, 1, { kind: "repeat" })).toEqual({ go: 1, only: false });
    expect(navMove(p, 0, { kind: "part", label: "B", only: true })).toEqual({ go: 1, only: true });
    expect(navMove(p, 0, { kind: "part", label: "E", only: true })).toMatchObject({ missing: "E", say: "I only see parts A to C here." });
    expect(navMove(p, -1, { kind: "next" })).toEqual({ go: 0, only: false }); // before he has started: the first part
  });
  it("Right Arrow is next and Left Arrow is back, with the same bounds", () => {
    expect(keyNav("ArrowRight")).toEqual({ kind: "next" });
    expect(keyNav("ArrowLeft")).toEqual({ kind: "back" });
    expect(keyNav("ArrowUp")).toBeNull();
    expect(keyNav("a")).toBeNull();
    let at = 0;
    const press = (k: string) => {
      const mv = navMove(p, at, keyNav(k)!);
      if ("go" in mv) at = mv.go;
    };
    press("ArrowLeft");
    expect(at).toBe(0);
    for (let i = 0; i < 5; i++) press("ArrowRight");
    expect(at).toBe(2);
    press("ArrowLeft");
    expect(at).toBe(1);
  });
  it("'just do part B' speaks only part B and puts the box on B", async () => {
    const v = new FakeVoice();
    const h = harness(p, v);
    const mv = navMove(p, 0, parseLessonNav("just do part B")!);
    if (!("go" in mv)) throw new Error("should move");
    const run = runParts(p, lesson3().steps, h.director, { mode: "teach", fromPart: mv.go, only: mv.only }, h.deps);
    for (let i = 0; i < 2; i++) {
      await flush();
      v.last.chunk(0);
      expect(h.director.box).toEqual(B);
      v.last.done();
    }
    expect(await run).toEqual({ end: "done" });
    expect(v.lines).toHaveLength(2); // no part C, no "Ready for part C?"
  });
  it("a part named in the first ask starts there", () => {
    expect(wantedPart("teach me part b of problem 37")).toEqual({ label: "B", only: false });
    expect(wantedPart("just do part c")).toEqual({ label: "C", only: true });
    expect(wantedPart("teach me problem 37")).toBeNull();
    expect(wantedPart("do all the parts")).toBeNull();
  });
});

describe("homework guidance", () => {
  const seen = { seen: "A D2L stats homework: CH08 confidence intervals, problem 37.", homework: true, problem: "37", parts: [{ label: "a", starts: "Find the point" }, { label: "b", starts: "At 95%" }, { label: "c", starts: "What is the" }], options: [{ label: "Make a game plan", say: "start this" }] };
  it("an unclear ask on homework opens with one line and a choice", () => {
    expect(helpOpening(seen)).toEqual({ kind: "homework", say: "This is problem 37, parts A to C. Want me to teach it, or do it and show my work?" });
    expect(openingLine({ homework: true, problem: "#12", parts: [] })).toBe("This is problem 12. Want me to teach it, or do it and show my work?");
    expect(openingLine({ homework: true, problem: "", parts: [] })).toBe("I see the problem. Want me to teach it, or do it and show my work?");
    // parts that don't run a, b, c with printed words after them are never named
    expect(openingLine({ homework: true, problem: "5", parts: [{ label: "a", starts: "Find" }, { label: "c", starts: "Then" }] })).toBe("This is problem 5. Want me to teach it, or do it and show my work?");
    expect(openingLine({ homework: true, problem: "5", parts: [{ label: "a", starts: "" }, { label: "b", starts: "" }] })).not.toMatch(/parts/);
  });
  it("knows a clear ask from an unclear one", () => {
    for (const t of ["help me with this", "look at problem 37", "can you help with number 4", "what about this one", "this question"]) expect(modeIsClear(t), t).toBe(false);
    for (const t of ["teach me the problem", "do this one for me in the background", "explain number 4", "give me a hint", "solve number 3", "walk me through this", "just give me the answer"]) expect(modeIsClear(t), t).toBe(true);
  });
  it("hears the answer to the opening line", () => {
    expect(openingAnswer("teach it")).toBe("teach");
    expect(openingAnswer("Teach me.")).toBe("teach");
    expect(openingAnswer("do it and show your work")).toBe("do");
    expect(openingAnswer("do it for me")).toBe("do");
    expect(openingAnswer("what's the weather")).toBeNull();
  });
  it("'help me with this' with nothing found on screen asks which problem: never silence (18:07)", () => {
    expect(WHICH_PROBLEM).toBe("Which problem? Point me to it or say its number.");
    expect(helpOpening({ seen: "", options: [], homework: false })).toEqual({ kind: "ask", say: WHICH_PROBLEM });
    expect(helpOpening({ seen: "A desktop with no windows.", options: [] })).toEqual({ kind: "ask", say: WHICH_PROBLEM });
    expect(helpOpening(null)).toEqual({ kind: "ask", say: WHICH_PROBLEM });
    expect(helpOpening({ seen: "An article about camels.", options: [{ label: "Summarize this", say: "summarize this" }] })).toEqual({ kind: "offers", say: "An article about camels. Want me to summarize this?" });
  });
  it("'teach me how to do this' no longer taps the 'Make flashcards on this' button (18:07:49)", () => {
    const offers = [{ label: "Make a game plan", say: "start this" }, { label: "Explain confidence intervals", say: "explain this" }, { label: "Make flashcards on this", say: "make flashcards on this" }];
    expect(pickSpoken("teach me how to do this", offers)).toBe(-1);
    expect(pickSpoken("the flashcards one", offers)).toBe(2);
  });
});

describe("'explain it differently' is a new approach, not the same lesson again (18:16)", () => {
  it("hears it in all its forms", () => {
    for (const t of ["I don't really get it. Can you explain it differently?", "explain it differently", "I don't get it", "I still don't understand", "simpler", "can you explain that another way", "explain it in simpler terms", "that didn't make sense", "I'm lost", "try a different way", "explain it like I'm five", "dumb it down"]) expect(isReexplain(t), t).toBe(true);
    for (const t of ["explain number 4", "teach me this", "next", "I got 0.41", "explain confidence intervals", "what's different about part b"]) expect(isReexplain(t), t).toBe(false);
  });
  it("the prompt carries the previous explanation and says not to reuse that approach", () => {
    const L = lesson3();
    const plan = plan3();
    const previous = previousExplanation(L.steps, plan, 1);
    expect(previous).toContain("Part b is the margin of error.");
    expect(previous).toContain("Multiply by the critical value");
    expect(previous).not.toContain("Part c"); // the part they're on, not the whole lesson
    const p1 = reexplainPrompt({ previous, part: "B", tries: 1 });
    expect(p1).toContain(previous);
    expect(p1).toMatch(/do not reuse this approach/i);
    expect(p1).toMatch(/SAME problem, and ONLY part B/);
    expect(p1).toMatch(/DIFFERENT approach/);
    expect(APPROACHES.some((a) => p1.includes(a))).toBe(true);
    for (const a of ["analogy", "smaller steps", "worked example with NEW numbers", "visual"]) expect(p1).toContain(a);
    // the second retry asks for a different approach than the first
    const lead = (s: string) => s.match(/DIFFERENT approach: ([^.]+)\./)![1];
    expect(lead(reexplainPrompt({ previous, part: "B", tries: 2 }))).not.toBe(lead(p1));
    expect(lead(reexplainPrompt({ previous, tries: 3, worked: true }))).toMatch(/worked example/);
    // an old lesson with no parts: the whole thing is the previous explanation, and no part is named
    const old = [{ say: "First, who's in it and where.", write: "Characters" }];
    expect(reexplainPrompt({ previous: previousExplanation(old, null, 0), tries: 1 })).toContain("First, who's in it and where.");
    expect(reexplainPrompt({ previous: "x", tries: 1 })).not.toMatch(/ONLY part/);
  });
  it("that prompt really reaches the model, with the same problem's box (a recorded answer, no AI)", async () => {
    const sent: Record<string, any>[] = [];
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const b = JSON.parse(init.body);
      sent.push(b);
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: b.tools[0].name, input: { found: true, topic: "t", intro: "Okay, another way.", steps: [{ part: "b", say: "Picture a dartboard.", write: "" }], answer: "", check_question: "", summary: "" } }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
    });
    try {
      const previous = previousExplanation(lesson3().steps, plan3(), 1);
      const r = await teachFromScreen("aGk=", { width: 1280, height: 800 }, "teach", "teach me the problem", { focus: WHOLE, again: { previous, part: "B", tries: 1 } });
      expect(r.ok).toBe(true);
      const user = sent[0].messages[0].content.find((c: { type: string }) => c.type === "text").text as string;
      expect(user).toContain(previous);
      expect(user).toMatch(/do not reuse this approach/i);
      expect(user).toMatch(/FOCUS box \(keep helping with this same question\)/);
      expect(user).toContain('Student says: "teach me the problem"');
      // and a first ask carries none of it
      await teachFromScreen("aGk=", { width: 1280, height: 800 }, "teach", "teach me the problem");
      expect(JSON.stringify(sent[1].messages)).not.toMatch(/PREVIOUS EXPLANATION/);
      // the lesson prompt asks for parts tied to regions, and forbids inventing them
      const system = sent[1].system.map((x: { text: string }) => x.text).join("");
      expect(system).toContain(PARTS_RULES);
      expect(PARTS_RULES).toMatch(/NEVER invent parts/);
      expect(Object.keys(sent[1].tools[0].input_schema.properties)).toEqual(expect.arrayContaining(["parts", "problem_text"]));
    } finally {
      vi.unstubAllGlobals();
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
  it("two retries on a step, then the third ask offers a fully worked example", () => {
    const c = new RetryCount();
    expect(c.ask("37|B")).toEqual({ tries: 1, offer: false });
    expect(c.ask("37|B")).toEqual({ tries: 2, offer: false });
    expect(c.ask("37|B")).toEqual({ tries: 3, offer: true });
    expect(WORKED_EXAMPLE_OFFER).toBe("Want me to show it with a fully worked example?");
    expect(c.ask("37|C")).toEqual({ tries: 1, offer: false }); // another step starts over
  });
  it("the new lines replace only the current part: same problem, same step, same regions", () => {
    const L = lesson3();
    const plan = plan3();
    const fresh = [{ say: "Picture a dartboard.", write: "" }, { say: "Now shrink the ring.", write: "" }, { say: "That ring is the margin.", write: "" }];
    const steps = spliceRetry(L.steps, plan, 1, fresh);
    expect(steps.map((s) => s.part)).toEqual(["a", "b", "b", "b", "c"]);
    expect(steps[0].say).toBe(L.steps[0].say);
    expect(steps[4].say).toBe(L.steps[3].say);
    const plan2 = replanAfterRetry(plan, 1, fresh.length);
    expect(plan2.parts.map((p) => p.steps)).toEqual([[0], [1, 2, 3], [4]]);
    expect(plan2.parts.map((p) => p.box)).toEqual([A, B, C]);
    expect(plan2.parts.map((p) => p.label)).toEqual(["A", "B", "C"]);
    // and it matches a fresh plan of the spliced lesson
    expect(planLesson({ ...L, steps }, WHOLE, parts3()).parts.map((p) => p.steps)).toEqual(plan2.parts.map((p) => p.steps));
    // a lesson with no parts: the whole lesson is replaced
    const one = planLesson({ steps: [{ say: "old", write: "" }] }, WHOLE);
    expect(replanAfterRetry(one, 0, 3).parts[0]).toMatchObject({ steps: [0, 1, 2], box: WHOLE, label: "" });
  });
});
