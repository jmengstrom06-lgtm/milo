// Snap and Solve's speed (Jake, Dec 27: "pretty slow": 17 s from the box to his first line), each cause as a test.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/account", () => ({ backend: async () => null, userId: () => null }));
import { STREAM_SNAP_TOOL, streamLesson } from "../src/main/brain";
import { paced } from "../src/main/gateway";
import { runFastLook, StepReader, type Located, type LookEvent } from "../src/main/lookFast";
import { agrees, mathNote } from "../src/main/mathcheck";
import { snapCrop, snapToPt } from "../src/main/snap";
import { streamTool } from "../src/main/toolStream";

const LESSON = {
  found: true, target_label: "", topic: "Order of operations", others: [] as object[],
  steps: [{ say: "Start inside the parentheses.", write: "$1+2=3$" }, { say: "Now left to right.", write: "$6 \\div 2 \\times 3$" }, { say: "Divide first.", write: "$6 \\div 2 = 3$" }, { say: "Then multiply. Nine.", write: "$3 \\times 3 = 9$" }],
  problem_text: "6 ÷ 2(1+2)", answer: "$9$", check_question: "What is 6 divided by 2?", summary: "Parentheses, then left to right.",
};
const AREA = { x: 470, y: 682, width: 267, height: 154 };
const located: Located = { found: true, sure: true, box: AREA, label: "", problemText: "", parts: [] };

/** The lesson written at a steady pace, as the AI does (4 characters a token). */
const run = async (lesson: object, msPerToken = 12, firstMs = 1500) => {
  vi.useFakeTimers();
  const t0 = Date.now(), at: { ev: LookEvent; ms: number }[] = [];
  const json = JSON.stringify(lesson);
  const p = runFastLook<string>({
    emit: (ev) => void at.push({ ev, ms: Date.now() - t0 }),
    locate: async () => located,
    stream: async (onHead, onStep, onEnd) => {
      const r = new StepReader(onHead, onStep, onEnd);
      await new Promise((res) => setTimeout(res, firstMs));
      for (let i = 40; i < json.length + 40; i += 40) (await new Promise((res) => setTimeout(res, 10 * msPerToken)), r.feed(json.slice(0, i)));
      return lesson;
    },
    full: async () => "full",
    finish: async () => (await new Promise((res) => setTimeout(res, 6000)), { result: "streamed", extra: [], agree: true }), // (the calculator)
  });
  await vi.runAllTimersAsync();
  const r = await p;
  return { r, at, ms: (k: string) => at.find((x) => x.ev.kind === k)?.ms, whole: firstMs + Math.ceil(json.length / 40) * 10 * msPerToken };
};
afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));

describe("the lines come while he writes", () => {
  it("the box is up at once, the first line long before the last, and the calculator holds nothing back", async () => {
    const { r, at, ms, whole } = await run(LESSON);
    expect(r).toEqual({ result: "streamed", how: "stream", live: true });
    expect(ms("located")).toBe(0);
    expect(ms("step")! - 1500).toBeLessThan((whole - 1500) / 2); // (1.5 s: the AI starting)
    expect(ms("steps_done")!).toBeLessThan(whole);
    expect(at.filter((x) => x.ev.kind === "step")).toHaveLength(4);
    expect(ms("done")! - ms("steps_done")!).toBeGreaterThan(5000);
  });
  it("several questions in the box: not one line of the first, he asks how to go through them", async () => {
    const { r, at } = await run({ ...LESSON, others: [{ label: "5", x: 1, y: 90, width: 200, height: 40 }] });
    expect(r.live).toBe(false);
    expect(at.some((x) => x.ev.kind === "step")).toBe(false);
    expect(at.find((x) => x.ev.kind === "restart")!.ev).toMatchObject({ why: "several" });
  });
  it("nothing to solve in it: no line either", async () => {
    const { r, at } = await run({ ...LESSON, found: false, steps: [] });
    expect(r.live).toBe(false);
    expect(at.some((x) => x.ev.kind === "step")).toBe(false);
  });
  it("the tool asks for the other questions before the lines and for no place at all", () => {
    const keys = Object.keys(STREAM_SNAP_TOOL.input_schema.properties);
    expect(keys.indexOf("others")).toBeLessThan(keys.indexOf("steps"));
    expect(keys.indexOf("steps")).toBeLessThan(keys.indexOf("answer")); // (the work before the answer)
    expect(keys).not.toContain("target");
  });
});

describe("what is asked of the AI", () => {
  const sent = async (call: () => Promise<unknown>) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    const f = vi.fn(async () => new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", f);
    await call();
    vi.unstubAllEnvs();
    return JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body);
  };
  it("a streamed lesson is sent on as it is written (without the flag the API held all the lines until the last)", async () => {
    const b = await sent(() => streamTool({ tools: [{ name: "a", input_schema: {} }, { name: "b", input_schema: {} }], messages: [] }, "b", () => {}, undefined, { eager: true }));
    expect(b.tools.map((t: { eager_input_streaming?: boolean }) => !!t.eager_input_streaming)).toEqual([false, true]);
    const doc = await sent(() => streamTool({ tools: [{ name: "b", input_schema: {} }], messages: [] }, "b", () => {}));
    expect(doc.tools[0]).not.toHaveProperty("eager_input_streaming"); // (edits to a document go in as they always did)
  });
  it("a snap thinks briefly; a lesson he looks for himself is as before", async () => {
    const snap = await sent(() => streamLesson("x", { width: 9, height: 9 }, "do", "solve", { snap: true }, () => {}));
    expect(snap.tools[0].eager_input_streaming).toBe(true);
    expect(snap.output_config).toEqual({ effort: "low" });
    expect(snap).not.toHaveProperty("pace");
    expect(JSON.stringify(snap.system)).toContain("drew a box around");
    const other = await sent(() => streamLesson("x", { width: 9, height: 9 }, "do", "solve", {}, () => {}));
    expect(other).not.toHaveProperty("output_config");
    expect(JSON.stringify(other.system)).toContain("screenshot of the student's screen");
  });
  it("a model it isn't known to work with gets no new setting", () => {
    expect(paced({ model: "claude-other", pace: "quick" })).toEqual({ model: "claude-other" });
    expect(paced({ model: "claude-haiku-5-5", pace: "quick" })).toEqual({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
    expect(paced({ model: "claude-sonnet-5-5" })).toEqual({ model: "claude-sonnet-5-5" });
  });
});

describe("the false alarm: a right answer with a division sign", () => {
  const right = "$9$ (using standard left-to-right order of operations: $6 \\div 2 \\times 3 = 3 \\times 3 = 9$)";
  it("his own answer from that night passes, a wrong one does not", () => {
    expect(agrees([9], right, "6 ÷ 2(1+2) =")).toBe(true);
    for (const wrong of ["$1$", "$8$ (since $6 \\div 2 \\times 3 = 8$)", "$6 \\div 2 = 3$"]) expect(agrees([9], wrong, "6 ÷ 2(1+2) ="), wrong).toBe(false);
  });
  it("and no \"Heads up\" is said over it", () => {
    const v = { status: "mismatch" as const, computed: [9], given: "6 ÷ 2(1+2) =" };
    expect(mathNote(v, right, undefined, LESSON.steps)).toBeNull();
  });
});

describe("the piece of the screen that is sent", () => {
  const bounds = { x: 0, y: 0, width: 1728, height: 1117 }, wa = { x: 0, y: 38, width: 1728, height: 1040 };
  it("is their box and a little around it, never off the picture", () => {
    expect(snapCrop({ x: 470, y: 720, width: 267, height: 154 }, bounds, 2, { width: 3456, height: 2234 })).toEqual({ x: 920, y: 1420, width: 574, height: 348 });
    expect(snapCrop({ x: 0, y: 0, width: 50, height: 50 }, bounds, 2, { width: 3456, height: 2234 })).toEqual({ x: 0, y: 0, width: 120, height: 120 });
    expect(snapCrop({ x: 1727, y: 1116, width: 1, height: 1 }, { ...bounds, x: -9000 }, 2, { width: 3456, height: 2234 })).toBeNull();
  });
  it("a place in it is put back on the right spot of the screen, shrunk or not", () => {
    const crop = { x: 920, y: 1420, width: 574, height: 348 };
    expect(snapToPt({ x: 20, y: 20, width: 534, height: 308 }, crop, 1, 2, bounds, wa)).toEqual({ x: 470, y: 682, width: 267, height: 154 });
    expect(snapToPt({ x: 10, y: 10, width: 267, height: 154 }, crop, 0.5, 2, bounds, wa)).toEqual({ x: 470, y: 682, width: 267, height: 154 });
  });
});

it("the button is wired to it: do it for me, their box, no search", () => {
  const app = readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
  expect(app).toContain('if (solve) return void look("do", SNAP_ASK, null, false, { snap: true });');
  expect(app).toContain(".run !== id) return; // another look's"); // two boxes picked quickly: the first one's lines never land under the second
  expect(readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8")).toMatch(/const snap = opts\?\.snap === true && !focus && !again \? snapPrep\([^\n]*\n\s*if \(snap\) return lookStreamed\(snap,/);
});
