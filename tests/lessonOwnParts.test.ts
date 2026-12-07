import { describe, expect, it } from "vitest";
import { adoptLessonParts, livePlan, LiveLesson } from "../src/main/lessonParts";
import { runFastLook, StepReader, type LookEvent } from "../src/main/lookFast";
import { STREAM_DO_TOOL, STREAM_TEACH_TOOL } from "../src/main/brain";
import fs from "node:fs";

// Dec 7, Jake's real run (session 06-17-42): the quick locate call found problem 37 but returned NO parts, so the
// streamed lesson was taught as one box ("look_live parts: 1"), though the finished lesson had all 5 parts with
// good boxes. The box never moved to a letter. Now the lesson writes its parts before its lines, and those give
// each letter its box when the locate call's can't be used. $0: recorded text, no AI.
const whole = { x: 100, y: 100, width: 600, height: 500 };
const part = (l: string, i: number) => ({ label: l, starts: `Find the ${l} value`, box: { x: 120, y: 180 + i * 80, width: 500, height: 60 } });
const five = ["a", "b", "c", "d", "e"].map(part);
const TEXT = "37. Right direction. (a) Find the a value (b) Find the b value (c) Find the c value (d) Find the d value (e) Find the e value";

describe("the lesson's own parts give each letter its box", () => {
  it("the Dec 7 case: locate found no parts, the lesson has five", () => {
    const plan = livePlan(TEXT, whole, [], "37");
    expect(plan.parts).toHaveLength(1);
    expect(adoptLessonParts(plan, whole, TEXT, five)).toBe(true);
    expect(plan.parts.map((p) => p.label)).toEqual(["A", "B", "C", "D", "E"]);
    expect(plan.parts[2].box).toEqual(five[2].box);
    expect(plan.total).toBe(5);
    // and the lines then land on their own letter
    const lv = new LiveLesson(plan, whole);
    lv.add({ part: "a", say: "Part a.", write: "" });
    lv.add({ part: "b", say: "Part b.", write: "" });
    expect(plan.parts[0].steps).toEqual([0]);
    expect(plan.parts[1].steps).toEqual([1]);
  });
  it("the locate call's text had no markers (the other real miss, Dec 6): the parts' own labels and first words stand in", () => {
    const plan = livePlan("Right direction survey of voters", whole, five, "37");
    expect(plan.parts).toHaveLength(1);
    expect(adoptLessonParts(plan, whole, "Right direction survey of voters", five)).toBe(true);
    expect(plan.parts).toHaveLength(5);
  });
  it("the locate call's parts were good: they stay (nothing is swapped)", () => {
    const plan = livePlan(TEXT, whole, five, "37");
    const before = plan.parts;
    expect(adoptLessonParts(plan, whole, TEXT, five.slice(0, 2))).toBe(false);
    expect(plan.parts).toBe(before);
  });
  it("never after a line has been added (he may already be speaking it)", () => {
    const plan = livePlan(TEXT, whole, [], "37");
    expect(adoptLessonParts(plan, whole, TEXT, five, 1)).toBe(false);
    expect(plan.parts).toHaveLength(1);
  });
  it("invented parts still fail the checks: boxes outside the problem, or all in one place", () => {
    const outside = five.map((p) => ({ ...p, box: { ...p.box!, x: 2000 } }));
    const same = five.map((p) => ({ ...p, box: five[0].box }));
    for (const bad of [outside, same, [five[0]]]) {
      const plan = livePlan(TEXT, whole, [], "37");
      expect(adoptLessonParts(plan, whole, TEXT, bad)).toBe(false);
      expect(plan.parts).toHaveLength(1);
    }
  });
});

const lessonJson = (partsFirst: boolean) => {
  const parts = `"parts":[${five.map((p) => `{"label":"${p.label}","starts":"${p.starts}","x":${p.box.x},"y":${p.box.y},"width":${p.box.width},"height":${p.box.height}}`).join(",")}]`;
  const steps = `"steps":[{"part":"a","say":"Part a.","write":"x"},{"part":"b","say":"Part b.","write":"y"}]`;
  return `{"found":true,"target":{"x":100,"y":100,"width":600,"height":500},"target_label":"37","topic":"t","intro":"i",${partsFirst ? `${parts},${steps}` : `${steps},${parts}`},"answer":""}`;
};

describe("the stream: parts are read before the first line", () => {
  it("parts written before the lines come out with the head", () => {
    const heads: { parts?: unknown[] }[] = [];
    const r = new StepReader((h) => heads.push(h), () => {});
    const json = lessonJson(true);
    for (let i = 10; i <= json.length; i += 7) r.feed(json.slice(0, i));
    r.feed(json);
    const withParts = heads.filter((h) => h.parts);
    expect(withParts).toHaveLength(1);
    expect(withParts[0].parts).toHaveLength(5);
    expect(withParts[0].parts![1]).toEqual({ label: "b", starts: "Find the b value", box: five[1].box });
  });
  it("an old-order lesson (lines first) still works: no parts in the head, nothing breaks", () => {
    const heads: { parts?: unknown[] }[] = [];
    const steps: unknown[] = [];
    const r = new StepReader((h) => heads.push(h), (s) => steps.push(s));
    const json = lessonJson(false);
    for (let i = 10; i <= json.length; i += 7) r.feed(json.slice(0, i));
    r.feed(json);
    expect(heads.some((h) => h.parts)).toBe(false);
    expect(steps).toHaveLength(2);
  });
  it("the fast look sends the parts once, after the box and before the first line", async () => {
    const evs: LookEvent[] = [];
    const json = lessonJson(true);
    await runFastLook<{ ok: true }>({
      emit: (e) => evs.push(e),
      locate: async () => ({ found: true, box: whole, label: "37", problemText: TEXT, parts: [] }),
      stream: async (onHead, onStep, onEnd) => {
        const r = new StepReader(onHead, onStep, onEnd);
        r.feed(json);
        return JSON.parse(json);
      },
      full: async () => ({ ok: true }),
      finish: async () => ({ result: { ok: true }, extra: [], agree: true }),
    });
    const kinds = evs.map((e) => e.kind);
    expect(kinds.filter((k) => k === "parts")).toHaveLength(1);
    expect(kinds.indexOf("located")).toBeLessThan(kinds.indexOf("parts"));
    expect(kinds.indexOf("parts")).toBeLessThan(kinds.indexOf("step"));
  });
});

describe("the streamed lesson really writes its parts before its lines", () => {
  it("the stream's own tool lists parts before steps, and the head fields before both", () => {
    const keys = Object.keys(STREAM_TEACH_TOOL.input_schema.properties);
    expect(keys.indexOf("parts")).toBeGreaterThan(keys.indexOf("target"));
    expect(keys.indexOf("parts")).toBeLessThan(keys.indexOf("steps"));
  });
  it("and its prompt asks for that order (no line telling it steps come first)", () => {
    const src = fs.readFileSync("src/main/brain.ts", "utf8");
    expect(src).toMatch(/found, target_label, target, topic, then "parts" \(every printed part with its box/);
  });
  it("do mode keeps the lines first (a part's answer is never written before the work)", () => {
    const keys = Object.keys(STREAM_DO_TOOL.input_schema.properties);
    expect(keys.indexOf("steps")).toBeLessThan(keys.indexOf("parts"));
    expect(keys.sort()).toEqual(Object.keys(STREAM_TEACH_TOOL.input_schema.properties).sort());
  });
});
