// Math checker: lessons carry an explicit structured result (investigator's cause 1 to 7). Round 2 (PR #187):
// `result` = the part's FINAL answer, on the step that states it; used ONLY in do mode (opts.mode "do"); teach and
// hint lessons run main's path; a part with no final result falls back to main's prose path; a result that its own
// step's prose contradicts never matches. Behavior tests only:
// the real checkMath / mathNote / lesson parser run; the AI that writes calculator code is stubbed (its code runs
// for real). Made-up problems only. A to G are written to FAIL on main bc4ace3; H is a guard that must pass.
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ai = vi.hoisted(() => ({ code: "return 0;", parts: undefined as unknown, units: undefined as unknown, answer_part: undefined as unknown }));
vi.mock("../src/main/brain", async () => {
  const real = await vi.importActual<Record<string, unknown>>("../src/main/brain");
  return {
    ...real,
    persona: () => "",
    callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
    callTool: async () => ({
      ok: true,
      data: {
        code: ai.code,
        checkable: true,
        ...(ai.parts !== undefined ? { parts: ai.parts } : {}),
        ...(ai.units !== undefined ? { units: ai.units } : {}),
        ...(ai.answer_part !== undefined ? { answer_part: ai.answer_part } : {}),
      },
    }),
  };
});
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

import { checkMath, mathNote, type MathVerdict } from "../src/main/mathcheck";

type Mode = "teach" | "help" | "do";
type Step = { part?: string; say: string; write: string; result?: string };
const check = checkMath as unknown as (problem: string, answer: string, jpeg?: string, run?: unknown, given?: string, opts?: { steps?: Step[]; mode?: Mode }) => Promise<MathVerdict>;
const note = mathNote as unknown as (v: MathVerdict, finalAnswer: string, lesson?: string, steps?: Step[]) => { say: string; write: string } | null;

type Case = { mode?: Mode; given: string; code: string; labels?: string[]; units?: string[]; ap?: string; steps: Step[]; answer: string; topic?: string };
/** Run the real check and the real spoken note for one lesson. */
async function run(c: Case, via: typeof check = check) {
  ai.code = c.code;
  ai.parts = c.labels;
  ai.units = c.units;
  ai.answer_part = c.ap;
  const lt = `${c.topic ?? "Homework"}. ${c.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  const v = await via(lt, c.answer, undefined, undefined, c.given, { steps: c.steps, mode: c.mode ?? "do" });
  const n = note(v, c.answer, lt, c.steps);
  return { v, n, heard: n ? `${n.say} ${n.write}` : "", part: (l: string) => v.parts?.find((p) => p.label === l) };
}
beforeEach(() => {
  ai.code = "return 0;";
  ai.parts = ai.units = ai.answer_part = undefined;
});

const ADJ = "14. Year-end adjusting entries. A made-up print shop paid $7,200 on September 1 for a 12-month insurance policy and bought a press for $54,000 (8-year life, $6,000 salvage). a. What amount of insurance expense should be recorded at December 31? b. What is depreciation expense on the press for the year?";
const ADJC = { code: "return [2400,4500];", labels: ["a", "b"], units: ["$", "$"] };
const B: Step = { say: "Part B: nine months of depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500", part: "b", result: "4500" };
const ONE = "What is the insurance expense for 4 months at $600 a month?";

// ------------------------------------------------------------------ A. structured result
describe("A. a step's own result is what is compared", () => {
  it("right: result 2400 for part a is a match with no note (prose numbers ignored)", async () => {
    const r = await run({ given: ADJ, ...ADJC, steps: [{ part: "a", say: "$600 a month for 4 months", write: "600 × 4 = 2,400", result: "2400" }, B], answer: "a) $2,400 b) $4,500" });
    expect(r.v.status).toBe("match");
    expect(r.n).toBeNull();
  });
  it("right: one-part problem, same step", async () => {
    const r = await run({ given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [{ part: "a", say: "$600 a month for 4 months", write: "600 × 4 = 2,400", result: "2400" }], answer: "$2,400" });
    expect(r.v.status).toBe("match");
    expect(r.n).toBeNull();
  });
  // round 1 expected: mismatch on a (result 600, prose "= $2,400", answer $2,400). Round 2: the result contradicts its own
  // step's prose, so it never matches; the answer equals the calculator, so it is not called wrong: unchecked.
  it("round 2: result 600 beside prose that concludes = $2,400, answer $2,400: not a match, not wrong (unchecked)", async () => {
    const r = await run({ given: ADJ, ...ADJC, steps: [{ part: "a", say: "$600 is the expense, since 7,200/12×4 = $2,400", write: "", result: "600" }, B], answer: "a) $2,400 b) $4,500" });
    expect(r.v.status).toBe("unchecked");
    expect(r.part("a")?.ok).not.toBe(false);
    expect(r.heard).not.toMatch(/doesn't match/i);
  });
  it("a final result of 2400 with a wrong answer is a mismatch on that part", async () => {
    const r = await run({ given: ADJ, ...ADJC, steps: [{ part: "a", say: "Insurance first.", write: "600 × 4 = 2,400", result: "2400" }, B], answer: "a) $2,300 b) $4,500" });
    expect(r.v.status).toBe("mismatch");
    expect(r.part("a")?.ok).toBe(false);
    expect(r.heard).toMatch(/part a/i);
    expect(r.part("b")?.ok).not.toBe(false);
  });
  const RIGHT = [
    "$600 a month for 4 months = $2,400",
    "$600 is the monthly cost, so 600 × 4 = $2,400",
    "$600 a month is the cost, so 600 × 4 = $2,400",
    "4 is the number of months, so 600 × 4 = $2,400",
    "4 months are used, so 600 × 4 = $2,400",
    "$7,200 was paid for 12 months, so 7,200 / 12 × 4 = $2,400",
    "$2,400 is the expense, since 7,200 / 12 × 4 = $2,400",
    "$2,400",
  ];
  for (const w of RIGHT)
    for (const where of ["write", "say"] as const)
      for (const ans of ["b) $4,500", "a) $2,400 b) $4,500"])
        it(`right variant with result 2400 (${where}): ${w} | ${ans}`, async () => {
          const s: Step = where === "write" ? { part: "a", say: "Insurance first.", write: w, result: "2400" } : { part: "a", say: w, write: "", result: "2400" };
          const r = await run({ given: ADJ, ...ADJC, steps: [s, B], answer: ans });
          expect(r.v.status).toBe("match");
          expect(r.n).toBeNull();
        });
  it("a result with its unit ('$2,400', '2,400 dollars') is read as the number", async () => {
    for (const result of ["$2,400", "2,400 dollars", "2400.00"]) {
      const r = await run({ given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [{ part: "a", say: "Multiply.", write: "600 × 4 = 2,400", result }], answer: "$2,400" });
      expect(r.v.status, result).toBe("match");
    }
  });
});

describe("A. with NO step result, main's verdicts stay exactly as they are (guard)", () => {
  const A1: Step = { part: "a", say: "Insurance first.", write: "$600 a month for 4 months = $2,400" };
  const B0: Step = { part: "b", say: B.say, write: B.write };
  const cases: { name: string; c: Case; status: string; note: boolean }[] = [
    { name: "right two-part list", c: { given: ADJ, ...ADJC, steps: [A1, B0], answer: "a) $2,400 b) $4,500" }, status: "match", note: false },
    { name: "wrong part b", c: { given: ADJ, ...ADJC, steps: [A1, B0], answer: "a) $2,400 b) $4,100" }, status: "mismatch", note: true },
    { name: "one part right", c: { given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [{ say: "Multiply.", write: "600 × 4 = 2,400" }], answer: "$2,400" }, status: "match", note: false },
    { name: "one part wrong", c: { given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [{ say: "Multiply.", write: "600 × 4 = 2,400" }], answer: "$2,300" }, status: "mismatch", note: true },
    { name: "wrong prose in a step, no result: main still reads the later = $2,400 (the cause-1 false pass, pinned as today)", c: { given: ADJ, ...ADJC, steps: [{ part: "a", say: "Insurance first.", write: "$2,300 is the expense, since 7,200 / 12 × 4 = $2,400" }, B0], answer: "b) $4,500" }, status: "match", note: false },
  ];
  for (const k of cases)
    it(`main's verdict: ${k.name}`, async () => {
      const r = await run(k.c);
      expect(r.v.status).toBe(k.status);
      expect(!!r.n).toBe(k.note);
    });
});


// ------------------------------------------------------------------ A2. round 2: when a result counts
const G3 = "5. A shop sells widgets.\n(a) What is 600 x 4?\n(b) What is 2400 / 3?\n(c) What is 800 + 50?";
const C3 = { code: "return [2400, 800, 850];", labels: ["a", "b", "c"] };
const OK3 = "a) 2,400 b) 800 c) 850";
const st = (part: string | undefined, write: string, result?: string): Step => ({ ...(part ? { part } : {}), say: "Here we go.", write, ...(result !== undefined ? { result } : {}) });
const LOAN = "7. A loan of $80,000 earns 3% simple interest for one year. How much interest is earned?";

describe("A2. results are used only in do mode (spec 1)", () => {
  // the hidden answer is 4,800; the lesson wrote the 3% line (2,400) and gave it as the result
  for (const mode of ["teach", "help"] as const)
    it(`${mode} lesson: result 2400 on "3% of 80,000 = 2,400", hidden answer 4,800, student "$4,800": main's verdict, never "doesn't match"`, async () => {
      const c = { mode, given: LOAN, code: "return [4800];", steps: [st(undefined, "3% of 80,000 = 2,400", "2400")], answer: "$4,800" };
      const r = await run(c);
      const main = await run({ ...c, steps: [st(undefined, "3% of 80,000 = 2,400")] });
      expect(r.v.status).toBe(main.v.status);
      expect(r.heard).toBe(main.heard);
      expect(r.heard).not.toMatch(/doesn't match/i);
    });
  for (const mode of ["teach", "help"] as const)
    it(`${mode} lesson: a result never turns main's mismatch into a match, nor a match into a mismatch`, async () => {
      const wrong = { mode, given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [st("a", "600 x 4 = 2,400", "2400")], answer: "$2,300" };
      expect((await run(wrong)).v.status).toBe((await run({ ...wrong, steps: [st("a", "600 x 4 = 2,400")] })).v.status);
      const right = { ...wrong, answer: "$2,400" };
      expect((await run(right)).v.status).toBe("match");
    });
  it("do mode, same step: a final result is used (right answer matches, wrong answer is a mismatch)", async () => {
    const steps = [st("a", "600 x 4 = 2,400", "2400")];
    expect((await run({ mode: "do", given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps, answer: "$2,400" })).v.status).toBe("match");
    expect((await run({ mode: "do", given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps, answer: "$2,300" })).v.status).toBe("mismatch");
  });
});

describe("A2. only the LAST result of a part counts (spec 1)", () => {
  const one = (steps: Step[], answer: string) => run({ mode: "do", given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps, answer });
  it("a middle result 4 then a final result 2400: the 4 is working, the 2400 is compared", async () => {
    expect((await one([st("a", "4 months", "4"), st("a", "600 x 4 = 2,400", "2400")], "$2,400")).v.status).toBe("match");
    expect((await one([st("a", "4 months", "4"), st("a", "600 x 4 = 2,400", "2400")], "$2,300")).v.status).toBe("mismatch");
  });
  it("a middle result 600 then a final result 2400: the 600 is not compared", async () => {
    expect((await one([st("a", "$600 a month", "600"), st("a", "600 x 4 = 2,400", "2400")], "$2,400")).v.status).toBe("match");
  });
  it("a middle result 4, and the last step states no result: main's prose path for that part (right and wrong)", async () => {
    const steps = [st("a", "4 months", "4"), st("a", "600 x 4 = 2,400")];
    const right = await one(steps, "$2,400");
    expect(right.v.status).toBe("match");
    expect(right.n).toBeNull();
    const wrong = await one(steps, "$2,300");
    expect(wrong.v.status).toBe("mismatch");
    expect(wrong.part("a")?.ok).toBe(false);
  });
});

describe("A2. a part whose steps carry no result is never dropped (spec 2)", () => {
  it("blocker 1: result on a and c, b = 900 in prose with no result, answer a) 2,400 b) 800 c) 850: mismatch on b, as main", async () => {
    const r = await run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), st("b", "2400 / 3 = 900"), st("c", "800 + 50 = 850", "850")], answer: OK3 });
    expect(r.v.status).toBe("mismatch");
    expect(r.part("b")?.ok).toBe(false);
    expect(r.part("a")?.ok).not.toBe(false);
    expect(r.part("c")?.ok).not.toBe(false);
    expect(r.heard).toMatch(/part b/i);
  });
  it("the same lesson with b right in prose and no result: the result parts and the prose part all match", async () => {
    const r = await run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), st("b", "2400 / 3 = 800"), st("c", "800 + 50 = 850", "850")], answer: OK3 });
    expect(r.v.status).toBe("match");
    expect(r.n).toBeNull();
  });
  it("b with no result and a wrong b in the answer is a mismatch on b", async () => {
    const r = await run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), st("b", "2400 / 3 = 800"), st("c", "800 + 50 = 850", "850")], answer: "a) 2,400 b) 900 c) 850" });
    expect(r.v.status).toBe("mismatch");
    expect(r.part("b")?.ok).toBe(false);
  });
});

describe("A2. a result its own step's prose contradicts never matches (spec 3, 8)", () => {
  const withB = (b: Step, answer: string) => run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), b, st("c", "800 + 50 = 850", "850")], answer });
  it("blocker 2: b writes 2400 / 3 = 900 but result 800, answer right: not a match, not called wrong (unchecked)", async () => {
    const r = await withB(st("b", "2400 / 3 = 900", "800"), OK3);
    expect(r.v.status).toBe("unchecked");
    expect(r.part("b")?.ok).not.toBe(false);
    expect(r.heard).not.toMatch(/doesn't match/i);
    expect(r.n).not.toBeNull();
  });
  it("same, but the answer says 900 (what the work says): mismatch on b", async () => {
    const r = await withB(st("b", "2400 / 3 = 900", "800"), "a) 2,400 b) 900 c) 850");
    expect(r.v.status).toBe("mismatch");
    expect(r.part("b")?.ok).toBe(false);
  });
  it("item 8: a wrong result 900 on a right lesson (prose = 800, answer right): unchecked, never mismatch", async () => {
    const r = await withB(st("b", "2400 / 3 = 800", "900"), OK3);
    expect(r.v.status).toBe("unchecked");
    expect(r.part("b")?.ok).not.toBe(false);
    expect(r.heard).not.toMatch(/doesn't match/i);
  });
  for (const [how, write] of [["=", "2400 / 3 = 900"], [":", "Answer: 900"], ["→", "2400 / 3 → 900"]] as const)
    it(`the prose conclusion is read after "${how}": prose 900 vs result 800 is never a match`, async () => {
      const r = await withB(st("b", write, "800"), OK3);
      expect(r.v.status).not.toBe("match");
      expect(r.part("b")?.ok).not.toBe(false);
    });
  it("single part: result 2400, prose ends = 2,300, answer $2,400: not a match, not wrong", async () => {
    const r = await run({ given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [st("a", "600 x 4 = 2,300", "2400")], answer: "$2,400" });
    expect(r.v.status).toBe("unchecked");
    expect(r.part("a")?.ok).not.toBe(false);
  });
  it("single part: result 2300 and prose = 2,300 and answer $2,300 against calculator 2400: mismatch", async () => {
    const r = await run({ given: ONE, code: "return [2400];", labels: ["a"], units: ["$"], steps: [st("a", "600 x 4 = 2,300", "2300")], answer: "$2,300" });
    expect(r.v.status).toBe("mismatch");
  });
});

describe("A2. a result on one part never condemns another (spec 4)", () => {
  it("result only on a, right answer 850 (part c): no false mismatch on a", async () => {
    const r = await run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), st("b", "2400 / 3 = 800"), st("c", "800 + 50 = 850")], answer: "850" });
    expect(r.part("a")?.ok).not.toBe(false);
    expect(r.v.status).not.toBe("mismatch");
    expect(r.heard).not.toMatch(/part a/i);
  });
  it("same, with c written wrong in prose (= 950): part c is caught as main does, a is not blamed", async () => {
    const r = await run({ given: G3, ...C3, steps: [st("a", "600 x 4 = 2400", "2400"), st("b", "2400 / 3 = 800"), st("c", "800 + 50 = 950")], answer: "850" });
    expect(r.v.status).toBe("mismatch");
    expect(r.part("a")?.ok).not.toBe(false);
  });
});

// ------------------------------------------------------------------ A. the step type and the lesson parser
describe("A. the lesson generator accepts and passes through result", () => {
  it("every lesson tool schema lets a step carry result (a string) beside say, write, part", async () => {
    const brain = await vi.importActual<any>("../src/main/brain");
    const stepProps = (tool: any) => tool.input_schema.properties.steps.items.properties;
    for (const tool of [brain.TEACH_TOOL, brain.STREAM_TEACH_TOOL, brain.STREAM_DO_TOOL, brain.DO_PART_TOOL]) {
      const p = stepProps(tool);
      expect(p.result, tool.name).toBeTruthy();
      expect(p.result.type).toBe("string");
      expect(p.part, tool.name).toBeTruthy();
      expect(String(p.result.description), tool.name).toMatch(/final/i); // round 2: the part's FINAL answer, on the step that states it
    }
    expect(brain.partToolFor("teach").input_schema.properties.steps.items.properties.result).toBeTruthy();
  });
  it("streamLesson hands back the model's steps with result and part intact", async () => {
    const brain = await vi.importActual<any>("../src/main/brain");
    const reply = {
      found: true,
      target: { x: 1, y: 1, width: 10, height: 10 },
      target_label: "14",
      topic: "Adjusting entries",
      intro: "",
      steps: [
        { part: "a", say: "Part a. Four months of insurance.", write: "600 × 4 = 2,400", result: "2400" },
        { part: "b", say: "Part b.", write: "(54,000 - 6,000) / 8 × 9/12", result: "$4,500" },
      ],
      answer: "a) $2,400 b) $4,500",
      check_question: "ok?",
      summary: "s",
    };
    const stream = async () => ({ ok: true, data: reply });
    const r = await brain.streamLesson("AAAA", { width: 100, height: 100 }, "teach", "teach me 14", {}, () => {}, undefined, stream);
    expect(r.ok).toBe(true);
    expect(r.data.steps.map((s: Step) => [s.part, s.result])).toEqual([["a", "2400"], ["b", "$4,500"]]);
  });
  it("a lesson step the model wrote with a result as a number is still carried (not dropped)", async () => {
    const brain = await vi.importActual<any>("../src/main/brain");
    const reply = { found: true, target: null, topic: "t", intro: "", steps: [{ part: "a", say: "Multiply.", write: "600 × 4", result: 2400 }], answer: "2400", check_question: "", summary: "" };
    const r = await brain.streamLesson("AAAA", { width: 100, height: 100 }, "teach", "x", {}, () => {}, undefined, async () => ({ ok: true, data: reply }));
    expect(String(r.data.steps[0].result)).toBe("2400");
  });
});

// ------------------------------------------------------------------ B. part attribution (cause 2)
describe("B. an unknown part is never guessed as part a", () => {
  const NOPART: Step[] = [{ say: "Insurance first.", write: "600 × 4 = $2,400" }, { say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500" }];
  for (const answer of ["$2,400", "$2,300"])
    it(`parts known, lesson part unknown, answer "${answer}": not checked, no "check part a"`, async () => {
      const r = await run({ given: ADJ, ...ADJC, steps: NOPART, answer });
      expect(r.v.status).toBe("unchecked");
      expect(r.heard).not.toMatch(/part a/i);
    });
  for (const answer of ["$4,500", "$4,400"])
    it(`answer_part b but no step is labeled b ("${answer}"): not checked, never a mismatch`, async () => {
      const r = await run({ given: ADJ, ...ADJC, ap: "b", steps: [{ part: "a", say: "Insurance first.", write: "600 × 4 = $2,400" }], answer });
      expect(r.v.status).toBe("unchecked");
      expect(r.n).not.toBeNull();
    });
});

// ------------------------------------------------------------------ C. bullets (round 2: no bullet guessing)
// Round 1 stripped bullets. Round 2 drops that: a leading "- " is read exactly as main reads it, so a bullet list never
// becomes a match by guessing. Main's verdicts are pinned here (a leading dash can be a minus sign).
describe("C. bullet list answers keep main's verdicts (no stripping)", () => {
  const TWO = "Compute the two changes. a. What is the first change? b. What is the second change?";
  const rows: { name: string; given: string; calc: string; units: string[]; vals: number[]; answer: string; status: MathVerdict["status"] }[] = [
    { name: '"- $2,400 / - $4,500" (truth +)', given: ADJ, calc: "return [2400,4500];", units: ["$", "$"], vals: [2400, 4500], answer: "- $2,400\n- $4,500", status: "mismatch" },
    { name: '"- -4 / - -7" (truth -4, -7)', given: TWO, calc: "return [-4,-7];", units: ["", ""], vals: [-4, -7], answer: "- -4\n- -7", status: "match" },
    { name: '"- $4,000 / - $7,000" (truth +)', given: TWO, calc: "return [4000,7000];", units: ["$", "$"], vals: [4000, 7000], answer: "- $4,000\n- $7,000", status: "mismatch" },
    { name: '"- $4,000 / - $7,000" (truth -)', given: TWO, calc: "return [-4000,-7000];", units: ["$", "$"], vals: [-4000, -7000], answer: "- $4,000\n- $7,000", status: "mismatch" },
  ];
  for (const k of rows)
    it(`main's verdict: ${k.name} is ${k.status}`, async () => {
      const answer = k.answer;
      const r = await run({ given: k.given, code: k.calc, labels: ["a", "b"], units: k.units, steps: k.vals.map((v, i) => ({ part: "ab"[i], say: "Work it out.", write: `result = ${v}` })), answer });
      expect(r.v.status).toBe(k.status);
    });
  it("a bullet list whose sign is wrong for the truth is never a match", async () => {
    const r = await run({ given: "Compute the two changes. a. What is the first change? b. What is the second change?", code: "return [-4000,-7000];", labels: ["a", "b"], units: ["$", "$"], steps: [{ part: "a", say: "Work it out.", write: "result = -4000" }, { part: "b", say: "Work it out.", write: "result = -7000" }], answer: "- $4,000\n- $7,000" });
    expect(r.v.status).not.toBe("match");
  });
});

// ------------------------------------------------------------------ D. blocked label (cause 5)
describe("D. a part's label followed by a parenthetical", () => {
  const steps: Step[] = [{ part: "a", say: "Insurance first.", write: "600 × 4 = $2,400" }, { part: "b", say: B.say, write: B.write }];
  const c = (answer: string): Case => ({ given: ADJ, ...ADJC, steps, answer });
  for (const a of ["a) $2,400 (600 x 4) b) $4,500", "a) $2,400 (Sept 1) b) $4,500"])
    it(`right: ${a}`, async () => {
      const r = await run(c(a));
      expect(r.v.status).toBe("match");
      expect(r.n).toBeNull();
    });
  it("wrong a: a) $2,300 (600 x 4) b) $4,500", async () => {
    const r = await run(c("a) $2,300 (600 x 4) b) $4,500"));
    expect(r.v.status).toBe("mismatch");
    expect(r.part("a")?.ok).toBe(false);
  });
});

// ------------------------------------------------------------------ E. exponent (cause 6)
describe("E. an exponent written in plain text", () => {
  const AREA = "Find the area of a circle with radius 5 cm.";
  const c = (answer: string): Case => ({ given: AREA, code: "return [Math.PI*25];", units: ["cm²"], steps: [{ say: "Pi r squared.", write: "π × 5² = 78.54 cm²" }], answer });
  for (const a of ["78.54 cm^2", "A = 78.54 cm^2", "78.54 cm**2"])
    it(`right: ${a}`, async () => {
      const r = await run(c(a));
      expect(r.v.status).toBe("match");
      expect(r.n).toBeNull();
    });
  it("wrong: 70 cm^2", async () => {
    expect((await run(c("70 cm^2"))).v.status).toBe("mismatch");
  });
});

// ------------------------------------------------------------------ F. units (cause 7)
describe("F. a percent result", () => {
  const G = "Find the contribution margin ratio.";
  const c = (answer: string): Case => ({ given: G, code: "return [56.03];", units: ["%"], steps: [{ say: "Divide.", write: "0.5603" }], answer });
  for (const a of ["0.5603", "56.03%"])
    it(`with unit % for 56.03, ${a} matches`, async () => {
      expect((await run(c(a))).v.status).toBe("match");
    });
  it("the wrong share 0.65 is caught", async () => {
    expect((await run(c("0.65"))).v.status).toBe("mismatch");
  });
  // The calculator tool's own output ("units" from the AI) has no interface here that is not the live AI call,
  // so whether it returns "%" for a percent result is not tested (F's calculator part is left out).
});

// ------------------------------------------------------------------ G. coarse value note (round 2: keep "check it")
// Round 1 expected "agrees"; round 2 keeps main's wording: a coarse value is "rounded more than my calculator can
// confirm, so check it before you use it". A coarse value that is wrong ($5,000 for 4,800) must never sound like agreement.
const CHECK_IT = /rounded more than my calculator can confirm, so check (it|them) before you use it/i;
describe("G. a coarse value keeps the check-it note, never an agreement", () => {
  it('"$1,046" for 1,046.40: unchecked; note says rounded, check it; never "agrees" or "doesn\'t match"', async () => {
    const r = await run({ given: "Compute the average cost per order.", code: "return [1046.4];", labels: ["a"], units: ["$"], steps: [{ say: "Divide.", write: "41,856 / 40 = 1,046.40" }], answer: "$1,046" });
    expect(r.v.status).toBe("unchecked");
    expect(r.n).not.toBeNull();
    expect(r.n!.say).toMatch(CHECK_IT);
    expect(r.heard).not.toMatch(/agree/i);
    expect(r.heard).not.toMatch(/doesn't match/i);
  });
  it("same for a part of a list", async () => {
    const r = await run({ given: "a. Average cost per order? b. Orders per year?", code: "return [1046.4, 40];", labels: ["a", "b"], units: ["$", ""], steps: [{ part: "a", say: "Divide.", write: "41,856 / 40 = 1,046.40" }, { part: "b", say: "Count.", write: "40" }], answer: "a) $1,046 b) 40" });
    expect(r.v.status).toBe("unchecked");
    expect(r.n!.say).toMatch(CHECK_IT);
    expect(r.heard).not.toMatch(/agree/i);
    expect(r.heard).not.toMatch(/check part|doesn't match/i);
  });
  for (const mode of ["do", "teach"] as const)
    it(`${mode}: "$5,000" for 4,800 (even as the step's own result) is never a match and never sounds like agreement`, async () => {
      const r = await run({ mode, given: LOAN.replace("3%", "6%"), code: "return [4800];", labels: ["a"], units: ["$"], steps: [{ part: "a", say: "Multiply.", write: "80,000 x 0.06 = 5,000", result: "5000" }], answer: "$5,000" });
      expect(r.v.status).not.toBe("match");
      expect(r.heard).not.toMatch(/agree/i);
    });
  it('"3" for 2.55 (a z-score) is never a match and never sounds like agreement', async () => {
    const r = await run({ given: "4. Scores have mean 70 and sd 10.\n(a) What is the z-score of 95.5?\n(b) What is the z-score of 60?", code: "return [2.55,-1];", labels: ["a", "b"], steps: [{ part: "a", say: "Standardize.", write: "(95.5 - 70) / 10", result: "3" }], answer: "a) 3 b) -1" });
    expect(r.v.status).not.toBe("match");
    expect(r.heard).not.toMatch(/agree/i);
  });
});

// ------------------------------------------------------------------ H. wrong-answer guard set
// tests/fixtures/mathWrong.json: made-up lessons whose answer is wrong, each as [given, calc, answer_part, steps, answer,
// road, part, mainPasses]. mainPasses = 1 marks the cause-1 class that main's prose parser wrongly passes (a wrong
// lead value, then the right value after "=" or "->"); they cannot be told from right ones by parsing, so H2 gives
// the wrong step its explicit `result` instead.
type Fx = { givens: string[]; calcs: [string, string[] | undefined, string[] | undefined][]; cases: [number, number, string | null, Step[], string, string, string | null, number][] };
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "mathWrong.json"), "utf8")) as Fx;
const fast = async (code: string) => ({ ok: true as const, value: new Function(code)() as number | number[] });
async function verdictOf(k: Fx["cases"][number], steps: Step[]): Promise<MathVerdict> {
  const [gi, ci, ap, , answer, road, part] = k;
  const [code, labels, units] = fx.calcs[ci];
  ai.code = code;
  ai.parts = labels;
  ai.units = units;
  ai.answer_part = ap ?? undefined;
  const given = fx.givens[gi];
  if (road === "part") {
    const st = steps.map((x) => ({ ...x, part: part ?? undefined }));
    return check(`Homework\n${given}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`, answer, undefined, fast, given, { steps: st, mode: "do" });
  }
  return check(`Homework. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, answer, undefined, fast, given, { steps, mode: "do" });
}
const firstNumber = (t: string) => {
  const m = t.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/);
  return m ? m[0] : "";
};
describe("H. no known-wrong lesson is ever a match", () => {
  it("H1 (guard, passes on main): wrong lessons main already catches stay caught", async () => {
    const bad: string[] = [];
    let n = 0;
    for (const k of fx.cases) {
      if (k[7]) continue;
      n++;
      if ((await verdictOf(k, k[3])).status === "match") bad.push(`${k[3].map((s) => s.write || s.say).join(" / ")} | ${k[4]}`);
    }
    expect(n).toBeGreaterThan(1000);
    expect(bad.slice(0, 10)).toEqual([]);
  }, 120000);
  it("H2: the wrong lessons main false-passes are caught once the wrong step carries its result", async () => {
    const bad: string[] = [];
    let n = 0;
    for (const k of fx.cases) {
      if (!k[7]) continue;
      n++;
      const steps = k[3].map((s, i) => (i === 0 ? { ...s, result: firstNumber(s.write || s.say) } : s));
      if ((await verdictOf(k, steps)).status === "match") bad.push(`${k[3].map((s) => s.write || s.say).join(" / ")} | ${k[4]}`);
    }
    expect(n).toBeGreaterThan(500);
    expect(bad.slice(0, 10)).toEqual([]);
  }, 120000);
});
