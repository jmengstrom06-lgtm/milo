// Math checker: lessons carry an explicit structured result (investigator's cause 1 to 7). Behavior tests only:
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

type Step = { part?: string; say: string; write: string; result?: string };
const check = checkMath as unknown as (problem: string, answer: string, jpeg?: string, run?: unknown, given?: string, opts?: { steps?: Step[] }) => Promise<MathVerdict>;
const note = mathNote as unknown as (v: MathVerdict, finalAnswer: string, lesson?: string, steps?: Step[]) => { say: string; write: string } | null;

type Case = { given: string; code: string; labels?: string[]; units?: string[]; ap?: string; steps: Step[]; answer: string; topic?: string };
/** Run the real check and the real spoken note for one lesson. */
async function run(c: Case, via: typeof check = check) {
  ai.code = c.code;
  ai.parts = c.labels;
  ai.units = c.units;
  ai.answer_part = c.ap;
  const lt = `${c.topic ?? "Homework"}. ${c.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  const v = await via(lt, c.answer, undefined, undefined, c.given, { steps: c.steps });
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
  it("wrong: result 600 for part a is a mismatch on a, even though the prose ends in = $2,400", async () => {
    const r = await run({ given: ADJ, ...ADJC, steps: [{ part: "a", say: "$600 is the expense, since 7,200/12×4 = $2,400", write: "", result: "600" }, B], answer: "a) $2,400 b) $4,500" });
    expect(r.v.status).toBe("mismatch");
    expect(r.part("a")?.ok).toBe(false);
    expect(r.n).not.toBeNull();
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

// ------------------------------------------------------------------ C. bullets (cause 4)
describe("C. a bullet list answer", () => {
  const steps: Step[] = [{ part: "a", say: "Insurance first.", write: "600 × 4 = $2,400" }, { part: "b", say: B.say, write: B.write }];
  const c = (answer: string): Case => ({ given: ADJ, ...ADJC, steps, answer });
  it('"- $2,400\\n- $4,500" is a match on the right keys', async () => {
    const r = await run(c("- $2,400\n- $4,500"));
    expect(r.v.status).toBe("match");
    expect(r.n).toBeNull();
  });
  it('"• $2,400\\n• $4,500" is a match', async () => {
    expect((await run(c("• $2,400\n• $4,500"))).v.status).toBe("match");
  });
  it('wrong bullets "- $2,300\\n- $4,500" are a mismatch', async () => {
    const r = await run(c("- $2,300\n- $4,500"));
    expect(r.v.status).toBe("mismatch");
    expect(r.part("a")?.ok).toBe(false);
  });
  it("a single bullet line stays as main reads it (guard)", async () => {
    const r = await run(c("- $2,400"));
    expect(r.v.status).toBe("mismatch") // main today: the lone "- $2,400" reads as a negative, so part b fails;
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

// ------------------------------------------------------------------ G. coarse value note (cause 3)
describe("G. a coarse right value is not called wrong", () => {
  it('"$1,046" for 1,046.40: stays not checked, and the note says it agrees, never "check" or "doesn\'t match"', async () => {
    const r = await run({ given: "Compute the average cost per order.", code: "return [1046.4];", labels: ["a"], units: ["$"], steps: [{ say: "Divide.", write: "41,856 / 40 = 1,046.40" }], answer: "$1,046" });
    expect(r.v.status).toBe("unchecked");
    expect(r.n).not.toBeNull();
    expect(r.n!.say).toMatch(/agrees/i);
    expect(r.n!.say).not.toMatch(/check/i);
    expect(r.n!.say).not.toMatch(/doesn't match/i);
  });
  it("same for a part of a list", async () => {
    const r = await run({ given: "a. Average cost per order? b. Orders per year?", code: "return [1046.4, 40];", labels: ["a", "b"], units: ["$", ""], steps: [{ part: "a", say: "Divide.", write: "41,856 / 40 = 1,046.40" }, { part: "b", say: "Count.", write: "40" }], answer: "a) $1,046 b) 40" });
    expect(r.v.status).toBe("unchecked");
    expect(r.n!.say).toMatch(/agrees/i);
    expect(r.n!.say).not.toMatch(/check part|doesn't match/i);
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
    return check(`Homework\n${given}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`, answer, undefined, fast, given, { steps: st });
  }
  return check(`Homework. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, answer, undefined, fast, given, { steps });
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
