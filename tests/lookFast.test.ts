// The fast look (src/main/lookFast.ts) and the lesson that is still being written (src/main/lessonParts.ts
// LiveLesson): fake clocks, recorded answers, no AI. Dec 4 2026: 17 to 30 s from "look at problem 37" to the lesson.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonCache, normLabel, problemKey, runFastLook, StepReader, CACHE_MS, type FastDeps, type Head, type LookEvent, type Located } from "../src/main/lookFast";
import { BoxDirector, LiveLesson, livePlan, locateLine, runParts, type PStep } from "../src/main/lessonParts";

// A recorded 3-part lesson (problem 37, a confidence interval), as the lesson call writes it.
const BOX = { x: 150, y: 320, width: 490, height: 470 };
const PARTS = [
  { label: "a", starts: "Find the sample proportion", box: { x: 160, y: 400, width: 460, height: 60 } },
  { label: "b", starts: "Find the margin of error", box: { x: 160, y: 480, width: 460, height: 60 } },
  { label: "c", starts: "Give the interval", box: { x: 160, y: 560, width: 460, height: 60 } },
];
const TEXT = "37. A poll of 1007 adults asked about the direction of the country. a) Find the sample proportion of Yes. b) Find the margin of error at 95%. c) Give the interval.";
const STEPS: PStep[] = [
  { part: "a", say: "Part a. Count the Yes answers and divide by 1007.", write: "$\\hat p = Y/1007$" },
  { part: "b", say: "Part b. The standard error comes from p-hat.", write: "$SE$" },
  { part: "b", say: "Multiply by 1.96 for the margin.", write: "$ME = 1.96 SE$" },
  { part: "c", say: "Part c. Go down and up by the margin.", write: "$\\hat p \\pm ME$" },
];
const LESSON = { found: true, target_label: "37", target: BOX, topic: "CI for a proportion", intro: "", steps: STEPS, answer: "", check_question: "What do you get?", summary: "" };
const LOCATED: Located = { found: true, box: BOX, label: "37", problemText: TEXT, parts: PARTS };

/** The lesson's JSON as it streams, cut into pieces the way the API sends them. */
function jsonPieces(lesson: object, size = 23): string[] {
  const full = JSON.stringify(lesson);
  const out: string[] = [];
  for (let i = size; i < full.length; i += size) out.push(full.slice(0, i));
  out.push(full);
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fake calls on a fake clock: locate answers at locateMs; the stream sends its head at headMs and each line at stepMs[i]; it ends at endMs. */
function fakeDeps(o: { locateMs?: number; located?: Located | null; headMs?: number; head?: Head; stepMs?: number[]; endMs?: number; streamFails?: boolean; full?: () => unknown }) {
  const events: { at: number; ev: LookEvent }[] = [];
  const t0 = Date.now();
  let fullCalls = 0;
  const d: FastDeps<unknown> = {
    emit: (ev) => events.push({ at: Date.now() - t0, ev }),
    locate: async () => {
      await sleep(o.locateMs ?? 800);
      return o.located === undefined ? LOCATED : o.located;
    },
    stream: async (onHead, onStep) => {
      const stepMs = o.stepMs ?? [2500, 6000, 9000, 12000];
      let now = 0;
      const wait = async (to: number) => {
        await sleep(Math.max(0, to - now));
        now = to;
      };
      await wait(o.headMs ?? 1500);
      onHead(o.head ?? { found: true, target: BOX, label: "37" });
      for (let i = 0; i < STEPS.length; i++) {
        await wait(stepMs[i]);
        onStep(STEPS[i]);
      }
      await wait(o.endMs ?? 15000);
      return o.streamFails ? null : LESSON;
    },
    full: async () => {
      fullCalls++;
      await sleep(20000);
      return o.full ? o.full() : { full: true };
    },
    finish: async (lesson) => ({ result: { streamed: true, lesson }, extra: [], agree: true }),
  };
  return { d, events, fullCalls: () => fullCalls };
}

describe("the fast look", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the box when the locate call answers, long before the lesson is finished", async () => {
    const f = fakeDeps({});
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.how).toBe("stream");
    const located = f.events.find((e) => e.ev.kind === "located")!;
    const done = f.events.find((e) => e.ev.kind === "done")!;
    expect(located.at).toBeLessThan(3000); // "look at problem 37" -> purple box: under 3 s
    expect(located.at).toBeLessThan(done.at);
    expect(located.ev).toMatchObject({ kind: "located", label: "37", from: "locate", box: BOX });
  });

  it("hands over each line as it is written: the first one at once, not after the whole lesson", async () => {
    const f = fakeDeps({});
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    const steps = f.events.filter((e) => e.ev.kind === "step");
    expect(steps.map((e) => (e.ev as { index: number }).index)).toEqual([0, 1, 2, 3]);
    expect(steps[0].at).toBe(2500); // as soon as part A's line is complete
    expect(steps[0].at).toBeLessThan(15000); // the lesson ended at 15 s
  });

  it("lines written before the box are held until the box is up (never a line with no box)", async () => {
    const f = fakeDeps({ locateMs: 3000, stepMs: [1000, 2000, 9000, 12000] });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    const kinds = f.events.map((e) => e.ev.kind);
    expect(kinds.indexOf("located")).toBeLessThan(kinds.indexOf("step"));
    expect(f.events.filter((e) => e.ev.kind === "step")[0].at).toBe(3000);
  });

  it("the two calls disagree on the problem: nothing live is shown, the finished lesson goes the usual way", async () => {
    const f = fakeDeps({ head: { found: true, target: BOX, label: "36" }, headMs: 500, locateMs: 800 });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(f.events.some((e) => e.ev.kind === "located")).toBe(false);
    expect(f.events.some((e) => e.ev.kind === "step")).toBe(false);
    expect(r.how).toBe("stream"); // the result is still the lesson (its own box): shown the usual way
  });

  it("a mismatch found after the box went up: restart (what was shown is dropped)", async () => {
    const f = fakeDeps({ head: { found: true, target: BOX, label: "38" }, headMs: 1500, locateMs: 800 });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    const kinds = f.events.map((e) => e.ev.kind);
    expect(kinds).toContain("located");
    expect(kinds).toContain("restart");
    expect(kinds).not.toContain("step");
    expect(kinds).not.toContain("done");
  });

  it("the stream fails: today's full lesson (never worse than today)", async () => {
    const f = fakeDeps({ streamFails: true, full: () => ({ today: true }) });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r).toEqual({ result: { today: true }, how: "full", live: false });
    expect(f.fullCalls()).toBe(1);
    expect(f.events.map((e) => e.ev.kind)).toContain("restart");
  });

  it("the stream throws: same fallback", async () => {
    const f = fakeDeps({});
    f.d.stream = async () => {
      throw new Error("network");
    };
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    expect((await p).how).toBe("full");
  });

  it("the locate call fails: today's whole-problem box, from the lesson itself (no parts)", async () => {
    const f = fakeDeps({ located: null });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.how).toBe("stream");
    const loc = f.events.find((e) => e.ev.kind === "located")!.ev as Extract<LookEvent, { kind: "located" }>;
    expect(loc).toMatchObject({ from: "lesson", box: BOX, parts: [] });
    expect(f.events.filter((e) => e.ev.kind === "step")).toHaveLength(4);
  });

  it("the locate call finds nothing: today's way (it may ask which one), no live lesson", async () => {
    const f = fakeDeps({ located: { found: false, box: null, label: "", problemText: "", parts: [] } });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.how).toBe("full");
    expect(f.events.some((e) => e.ev.kind === "located" || e.ev.kind === "step")).toBe(false);
  });

  it("a broken line (no words) is skipped, never spoken", async () => {
    const f = fakeDeps({});
    const stream = f.d.stream;
    f.d.stream = (onHead, onStep) => stream(onHead, (s) => (onStep({ say: "", write: "x" } as PStep), onStep(s)));
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    expect(f.events.filter((e) => e.ev.kind === "step").every((e) => (e.ev as { step: PStep }).step.say.length > 0)).toBe(true);
  });

  it("extra lines from the checks (the calculator note) go out after the lesson's own", async () => {
    const f = fakeDeps({});
    f.d.finish = async () => ({ result: {}, extra: [{ say: "Heads up: check this one.", write: "check" }], agree: true });
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    const steps = f.events.filter((e) => e.ev.kind === "step").map((e) => (e.ev as { step: PStep }).step.say);
    expect(steps[steps.length - 1]).toBe("Heads up: check this one.");
  });
});

describe("reading the streamed lesson", () => {
  it("hands out the head once, then each line once, from cut-off JSON", () => {
    const heads: Head[] = [];
    const steps: PStep[] = [];
    const r = new StepReader((h) => heads.push(h), (s) => steps.push(s));
    for (const piece of jsonPieces(LESSON)) r.feed(piece);
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatchObject({ found: true, label: "37", target: BOX });
    expect(steps).toEqual(STEPS);
  });
  it("says when all the lines are written (the steps array closed), once", () => {
    let ends = 0;
    const r = new StepReader(() => {}, () => {}, () => ends++);
    const pieces = jsonPieces(LESSON);
    for (const piece of pieces) r.feed(piece);
    expect(ends).toBe(1);
    const r2 = new StepReader(() => {}, () => {}, () => ends++);
    r2.feed('{"steps":[{"say":"a ] tricky [ one","write":"x"}');
    expect(ends).toBe(1); // a bracket inside words is not the end
  });
  it("the fast look passes it on after the last held line", async () => {
    vi.useFakeTimers();
    const f = fakeDeps({});
    const stream = f.d.stream;
    f.d.stream = (onHead, onStep, onEnd) => stream(onHead, onStep).then((x) => (onEnd?.(), x));
    const p = runFastLook(f.d);
    await vi.runAllTimersAsync();
    await p;
    vi.useRealTimers();
    const kinds = f.events.map((e) => e.ev.kind);
    expect(kinds.lastIndexOf("step")).toBeLessThan(kinds.indexOf("steps_done"));
    expect(kinds.filter((k) => k === "steps_done")).toHaveLength(1);
  });
  it("a line is handed out only when its closing brace has arrived", () => {
    const steps: PStep[] = [];
    const r = new StepReader(() => {}, (s) => steps.push(s));
    r.feed('{"found":true,"target_label":"37","steps":[{"part":"a","say":"Part a. Count the');
    expect(steps).toHaveLength(0);
    r.feed('{"found":true,"target_label":"37","steps":[{"part":"a","say":"Part a. Count the Yes answers.","write":"x"},{"say":"Part');
    expect(steps).toHaveLength(1);
  });
  it("malformed or odd text never throws and never hands out a half line", () => {
    const steps: PStep[] = [];
    const r = new StepReader(() => {}, (s) => steps.push(s));
    for (const bad of ["", "{", '{"steps":[{"say":"a\\"', '{"steps":[{"say": 1 2 3}', '{"steps":"oops"}', "not json at all", undefined as unknown as string]) expect(() => r.feed(bad)).not.toThrow();
    expect(steps).toHaveLength(0);
  });
  it("braces and quotes inside a line's words don't break it", () => {
    const steps: PStep[] = [];
    const r = new StepReader(() => {}, (s) => steps.push(s));
    const tricky = { found: true, target_label: "4", steps: [{ say: 'Use the "plus or minus" {rule}.', write: "$\\{x\\}$" }] };
    for (const p of jsonPieces(tricky, 5)) r.feed(p);
    expect(steps).toEqual(tricky.steps);
  });
});

describe("reusing a lesson (same problem, same screen, 10 minutes)", () => {
  it("the same problem on an unchanged screen is reused; a moved page or 10 minutes drop it", () => {
    let now = 0;
    const c = new LessonCache<string>(() => now);
    const print = new Uint8Array([1, 2, 3]);
    c.put(problemKey("teach", "look at problem 37"), BOX, print, "lesson37");
    expect(c.get(problemKey("teach", "teach me problem 37"), () => true)).toBe("lesson37");
    now = CACHE_MS - 1;
    expect(c.get(problemKey("teach", "problem 37"), () => true)).toBe("lesson37");
    now = CACHE_MS + 1;
    expect(c.get(problemKey("teach", "problem 37"), () => true)).toBeNull();
  });
  it("the page moved: not reused, and gone for good", () => {
    const c = new LessonCache<string>(() => 0);
    c.put(problemKey("teach", "problem 37"), BOX, new Uint8Array([1]), "lesson37");
    expect(c.get(problemKey("teach", "problem 37"), () => false)).toBeNull();
    expect(c.get(problemKey("teach", "problem 37"), () => true)).toBeNull();
  });
  it("another problem, another mode, or no fingerprint: not reused", () => {
    const c = new LessonCache<string>(() => 0);
    c.put(problemKey("teach", "problem 37"), BOX, new Uint8Array([1]), "lesson37");
    c.put(problemKey("teach", "problem 12"), BOX, null, "lesson12");
    expect(c.get(problemKey("do", "problem 37"), () => true)).toBeNull();
    expect(c.get(problemKey("teach", "problem 38"), () => true)).toBeNull();
    expect(c.get(problemKey("teach", "problem 12"), () => true)).toBeNull();
    expect(problemKey("teach", "problem 37 part b")).not.toBe(problemKey("teach", "problem 37"));
  });
  it("labels compare the way they are printed", () => {
    expect(normLabel("#37")).toBe("37");
    expect(normLabel("Problem 37")).toBe("37");
    expect(normLabel("Q5")).toBe("5");
    expect(normLabel("37")).not.toBe(normLabel("38"));
  });
});

describe("a lesson still being written", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("parts come from the locate call, only when printed in the problem", () => {
    const plan = livePlan(TEXT, BOX, PARTS, "37");
    expect(plan.parts.map((p) => p.label)).toEqual(["A", "B", "C"]);
    expect(plan.total).toBe(3);
    expect(locateLine(plan)).toBe("Problem 37."); // (parts are promised only once the lesson's own lines confirm them)
    expect(locateLine(plan, true)).toBe("Problem 37, three parts.");
    // claimed parts that aren't printed in the problem: one problem, quietly
    const one = livePlan("37. Find the 95% interval for the proportion.", BOX, PARTS, "37");
    expect(one.parts).toHaveLength(1);
    expect(one.parts[0].label).toBe("");
    expect(locateLine(one)).toBe("Problem 37.");
    expect(locateLine(livePlan("", BOX, [], ""))).toBe("Found it.");
  });

  it("Milo speaks part A as soon as its line is written, while B and C are still being written; the box moves only when he speaks a part", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"));
    const director = new BoxDirector(live.plan, BOX);
    const said: { at: number; text: string }[] = [];
    const boxes: { at: number; label: string }[] = [];
    const t0 = Date.now();
    // the lesson arrives: A at 2.5 s, B at 6 s and 9 s, C at 12 s, the end at 15 s
    const arrivals: [number, PStep | null][] = [[2500, STEPS[0]], [6000, STEPS[1]], [9000, STEPS[2]], [12000, STEPS[3]], [15000, null]];
    for (const [at, s] of arrivals) setTimeout(() => (s ? live.add(s) : live.finish()), at);
    setTimeout(() => live.endLines(), 12100); // the steps array closed (the rest of the lesson is still being written)
    const run = runParts(live.plan, live.steps, director, { mode: "do", fromPart: 0 }, {
      more: (p, k) => live.waitFor(p, k),
      say: async (text, onChunk) => {
        said.push({ at: Date.now() - t0, text });
        onChunk(0);
        await sleep(1000);
      },
      sleep: (ms) => sleep(ms),
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: (_p, b) => boxes.push({ at: Date.now() - t0, label: live.plan.parts.find((q) => q.box === b)?.label ?? "" }),
    });
    await vi.runAllTimersAsync();
    const end = await run;
    expect(end.end).toBe("done");
    expect(said.map((s) => s.text)).toEqual(STEPS.map((s) => s.say));
    expect(said[0].at).toBe(2500); // first audio right after the first step, not after the whole lesson (15 s)
    // the box moved to A, B, C exactly when he started each one, never before
    // (part A stays open until the lesson has clearly moved on: two later lines, so a stray B line never cuts A short)
    expect(boxes).toEqual([
      { at: 2500, label: "A" },
      { at: 9000, label: "B" },
      { at: 12100, label: "C" }, // (not the lesson's end at 15 s: all its lines were in)
    ]);
  });

  it("teach mode still asks 'Ready for part B?' after part A, and waits", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"));
    live.add(STEPS[0]);
    setTimeout(() => live.add(STEPS[1]), 500);
    setTimeout(() => live.finish(), 1000);
    const said: string[] = [];
    const run = runParts(live.plan, live.steps, new BoxDirector(live.plan, BOX), { mode: "teach", fromPart: 0 }, {
      more: (p, k) => live.waitFor(p, k),
      say: async (t) => void said.push(t),
      sleep: (ms) => sleep(ms),
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    await vi.runAllTimersAsync();
    expect(await run).toEqual({ end: "waiting", next: 1 });
    expect(said).toEqual([STEPS[0].say, "Ready for part B?"]);
  });

  it("a part that gets no lines is skipped (no 'Ready for…' about nothing); a lesson that ends stops the wait", async () => {
    const live = new LiveLesson(livePlan(TEXT, BOX, PARTS, "37"));
    setTimeout(() => live.add({ part: "b", say: "Just part b.", write: "" }), 100);
    setTimeout(() => live.finish(), 200);
    const said: string[] = [];
    const run = runParts(live.plan, live.steps, new BoxDirector(live.plan, BOX), { mode: "teach", fromPart: 0, only: false }, {
      more: (p, k) => live.waitFor(p, k),
      say: async (t) => void said.push(t),
      sleep: (ms) => sleep(ms),
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    await vi.runAllTimersAsync();
    await run;
    expect(said[0]).toBe("Just part b.");
    expect(said).not.toContain("Ready for part A?");
  });

  it("the old way (no more-hook) still speaks a finished lesson exactly as before", async () => {
    const plan = livePlan(TEXT, BOX, PARTS, "37");
    const live = new LiveLesson(plan);
    STEPS.forEach((s) => live.add(s));
    live.finish();
    const said: string[] = [];
    const run = runParts(plan, live.steps, new BoxDirector(plan, BOX), { mode: "do", fromPart: 0 }, {
      say: async (t) => void said.push(t),
      sleep: (ms) => sleep(ms),
      alive: () => true,
      interrupted: () => false,
      onStep: () => {},
      onPart: () => {},
    });
    await vi.runAllTimersAsync();
    await run;
    expect(said).toEqual(STEPS.map((s) => s.say));
  });
});
