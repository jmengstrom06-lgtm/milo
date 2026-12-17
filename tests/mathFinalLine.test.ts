// NOTE: the checker label tweak (rounds 1 to 3) was dropped on purpose. src/main/mathcheck.ts stays exactly as main
// (bc4ace3). Tests that pinned that tweak were removed; everything left passes on main's checker.
// Math final line (Jake's decision): the checker's logic does NOT change. The lesson generator ends every part
// with ONE fixed final line, and the checker reads it. This file pins that contract.
//
// THE SHAPE (found by running main's checker, see the report): `Part a = $2,400`, as the part's LAST step, in a
// step of its own: the step's `write` is only that line and its `say` carries no number or "=" / arrow
// ("Final answer for part a."). `Part a: $2,400`, `(a) = ...` and `Part a -> ...` read the same; `Answer = ...`
// is not read at all by a lesson without printed part labels. Written as the last line INSIDE a longer write
// (or after a say that holds a number) it is NOT read right, because the checker takes the first marked value of
// a step ("12 months -> $7,200 ... Part a = $2,400" reads 7,200): so the final line is a step, never a tail.
//
// Groups: 1 the checker with final lines (passes on main: the contract); 2 the label bug group was removed with the
//         label tweak; 3 the generator tells the model (the prompt text; the new printed-parts scoping test fails
//         until the builder rewords the do bullet); 4 no final line: main's verdicts unchanged.
// Accepted trade-off (not tested against): a wrong in-between number in prose beside a right final line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The AI that writes the calculator code is stubbed (its code runs for real in the sandbox). Only mathcheck's
// callTool is replaced: brain's own prompts and tools stay real, for group 3.
const ai = vi.hoisted(() => ({ code: "return 0;", parts: undefined as unknown, units: undefined as unknown, answer_part: undefined as unknown }));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<typeof import("../src/main/brain")>()),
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
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));

import { doPartFromText, DO_PART_TOOL, MODE_RULES, streamLesson, teachFromScreen } from "../src/main/brain";
import { checkMath, mathNote, type MathVerdict } from "../src/main/mathcheck";

type Step = { part?: string; say: string; write: string };
const calc = (code: string, parts?: unknown, units?: unknown, answer_part?: unknown) => {
  ai.code = code;
  ai.parts = parts;
  ai.units = units;
  ai.answer_part = answer_part;
};
beforeEach(() => calc("return 0;"));

type Out = { status: MathVerdict["status"]; parts: string; note: string | null };
const partsOf = (v: MathVerdict) => (v.parts ?? []).map((p) => `${p.label}:${p.ok}`).join(" ");
const said = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : null);

/** The lesson road as main.ts runs it (milo:look, full and streamed): checkMath on the whole lesson, then mathNote. */
async function lessonRoad(given: string, steps: Step[], answer: string): Promise<Out> {
  const text = `Homework. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  const v = await checkMath(text, answer, undefined, undefined, given, { steps });
  return { status: v.status, parts: partsOf(v), note: said(mathNote(v, answer, text, steps)) };
}
/** The "do part X" road (main.ts part_do): one part's steps, each carrying that part. */
async function partRoad(given: string, part: string, steps: { say: string; write: string }[], answer: string): Promise<Out> {
  const text = `Homework\n${given}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`;
  const tagged = steps.map((s) => ({ ...s, part }));
  const v = await checkMath(text, answer, undefined, undefined, given, { steps: tagged });
  return { status: v.status, parts: partsOf(v), note: said(mathNote(v, answer, text, tagged)) };
}
/** The redo road (main.ts, after a mismatch): the first verdict, then mathNote on the redo's own steps and answer. */
async function redoRoad(given: string, first: Step[], redo: Step[], redoAnswer: string): Promise<{ firstStatus: string; note: string | null }> {
  const t1 = `Homework. ${first.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  const v = await checkMath(t1, "a) $2,400 b) $4,500", undefined, undefined, given, { steps: first });
  const t2 = `Homework. ${redo.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  return { firstStatus: v.status, note: said(mathNote(v, redoAnswer, t2, redo)) };
}
const fin = (label: string, value: string): Step => ({ part: label, say: `Final answer for part ${label}.`, write: `Part ${label} = ${value}` });

const G2 = "14. (a) What is the insurance expense for the year? (b) What is depreciation?";
const DEP: Step[] = [{ part: "b", say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12" }, fin("b", "$4,500")];

// the nine right lesson variants for part a that main flags without a final line (investigator's c8 set)
const NINE: [string, string, string][] = [
  ["$7,200 / 12 = $600 per month, then 4 months = $2,400", "", "per month then"],
  ["Monthly cost: $600, so 4 months: $2,400", "", "monthly cost"],
  ["Monthly = $600. Total = $2,400", "", "monthly total"],
  ["$600 a month for 4 months = $2,400", "", "600 a month"],
  ["", "Monthly: $600. Months used: 4. Expense: $2,400", "months used"],
  ["", "$7,200 for 12 months is $600 a month. 4 months is $2,400.", "is a month"],
  ["", "$7,200 for 12 months is $600 a month. 4 months x $600 = $2,400.", "x 600"],
  ["", "12 months → $7,200, so 1 month → $600, so 4 months → $2,400", "arrows"],
  ["Months used: 4 (Sept to Dec)", "7,200 × 4/12 = $2,400", "sept to dec"],
];
const variantSteps = (say: string, write: string, a: string): Step[] => [{ part: "a", say: say || "Insurance.", write }, fin("a", a), ...DEP];

describe("1. the checker reads the fixed final line (contract; passes on main)", () => {
  describe.each(NINE)("lesson variant %#", (say, write) => {
    beforeEach(() => calc("return [2400,4500];", ["a", "b"], ["$", "$"]));
    it("right final line: match, no note", async () => {
      expect(await lessonRoad(G2, variantSteps(say, write, "$2,400"), "a) $2,400 b) $4,500")).toEqual({ status: "match", parts: "a:true b:true", note: null });
    });
    it("wrong final line value: mismatch on a, note names part a", async () => {
      const o = await lessonRoad(G2, variantSteps(say, write, "$2,300"), "a) $2,400 b) $4,500");
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe("a:false b:true");
      expect(o.note).toMatch(/part a/);
      expect(o.note).not.toMatch(/part b/);
    });
    it("right final line but wrong hidden answer: mismatch on a", async () => {
      const o = await lessonRoad(G2, variantSteps(say, write, "$2,400"), "a) $2,300 b) $4,500");
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe("a:false b:true");
    });
  });

  it("the redo road: a redo with the right final lines clears the note, a redo still wrong keeps it", async () => {
    calc("return [2400,4500];", ["a", "b"], ["$", "$"]);
    const wrong = variantSteps("", "12 months → $7,200, so 1 month → $600, so 4 months → $2,400", "$2,300");
    const right = variantSteps("", "12 months → $7,200, so 1 month → $600, so 4 months → $2,400", "$2,400");
    const fixed = await redoRoad(G2, wrong, right, "a) $2,400 b) $4,500");
    expect(fixed.firstStatus).toBe("mismatch");
    expect(fixed.note).toBeNull();
    const still = await redoRoad(G2, wrong, wrong, "a) $2,400 b) $4,500");
    expect(still.note).toMatch(/part a/);
  });

  describe("five parts, adjusting entries (a to e)", () => {
    const G5 = "14. Year-end adjusting entries. a. Insurance expense? b. Depreciation? c. Advance earned? d. Wages accrued? e. Change in net income? Give a negative number for a decrease.";
    const VALS = ["$2,400", "$4,500", "$3,200", "$2,850", "-$6,550"];
    const L = ["a", "b", "c", "d", "e"];
    const stepsFor = (vals: string[]): Step[] => L.flatMap((l, i) => [{ part: l, say: `Part ${l}.`, write: `working for ${l}: 12 months → $7,200, so 1 month → $600` }, fin(l, vals[i])]);
    const ans = (vals: string[]) => L.map((l, i) => `${l}) ${vals[i]}`).join(" ");
    beforeEach(() => calc("return [2400,4500,3200,2850,-6550];", L, ["$", "$", "$", "$", "$"]));
    it("the full right list matches, no note", async () => {
      expect(await lessonRoad(G5, stepsFor(VALS), ans(VALS))).toEqual({ status: "match", parts: "a:true b:true c:true d:true e:true", note: null });
    });
    it.each([0, 1, 2, 3, 4])("one wrong final line (part %#) is the one flagged", async (i) => {
      const wrong = [...VALS];
      wrong[i] = ["$2,300", "$4,400", "$3,100", "$2,860", "-$6,555"][i];
      const o = await lessonRoad(G5, stepsFor(wrong), ans(VALS));
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe(L.map((l, k) => `${l}:${k !== i}`).join(" "));
      expect(o.note).toContain(`part ${L[i]}`);
    });
    it("the right final lines with one wrong hidden answer part: that part is flagged", async () => {
      const wrongAns = [...VALS];
      wrongAns[3] = "$2,860";
      const o = await lessonRoad(G5, stepsFor(VALS), ans(wrongAns));
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe("a:true b:true c:true d:false e:true");
    });
  });

  // one value per case: negative, percent, decimal, unit, big number with commas. Road: a lesson with a filler part b,
  // and the "do part a" road.
  const KINDS: { k: string; code: number; unit: string; right: string; wrong: string }[] = [
    { k: "negative", code: -6550, unit: "$", right: "-$6,550", wrong: "-$6,555" },
    { k: "percent", code: 56.03, unit: "%", right: "56.03%", wrong: "55.03%" },
    { k: "decimal", code: 12.35, unit: "", right: "12.35", wrong: "12.53" },
    { k: "unit", code: 4.08, unit: "s", right: "4.08 s", wrong: "4.8 s" },
    { k: "big number", code: 1234567.89, unit: "$", right: "$1,234,567.89", wrong: "$1,234,576.89" },
    { k: "plain dollars", code: 2400, unit: "$", right: "$2,400", wrong: "$2,300" },
  ];
  describe.each(KINDS)("$k", ({ code, unit, right, wrong }) => {
    const prose = "600 × 4 months, so 12 months → $7,200, so 1 month → $600";
    const lesson = (a: string): Step[] => [{ part: "a", say: "Work it.", write: prose }, fin("a", a), ...DEP];
    it("lesson road: right matches, wrong is flagged", async () => {
      calc(`return [${code},4500];`, ["a", "b"], [unit, "$"]);
      expect(await lessonRoad(G2, lesson(right), `a) ${right} b) $4,500`)).toEqual({ status: "match", parts: "a:true b:true", note: null });
      const o = await lessonRoad(G2, lesson(wrong), `a) ${right} b) $4,500`);
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe("a:false b:true");
    });
    it("do-part road: right matches, wrong is flagged, wrong hidden answer is flagged", async () => {
      calc(`return [${code}];`, ["a"], [unit]);
      const steps = (a: string) => [{ say: "Work it.", write: prose }, { say: `Final answer for part a.`, write: `Part a = ${a}` }];
      expect(await partRoad("14. (a) Find the value.", "a", steps(right), right)).toEqual({ status: "match", parts: "a:true", note: null });
      expect((await partRoad("14. (a) Find the value.", "a", steps(wrong), right)).status).toBe("mismatch");
      expect((await partRoad("14. (a) Find the value.", "a", steps(right), wrong)).status).toBe("mismatch");
    });
  });
});

describe("3. the generator is told to end each part with the final line", () => {
  type B = { system?: unknown; tools?: unknown };
  const sysText = (b: B) => (typeof b.system === "string" ? b.system : Array.isArray(b.system) ? (b.system as { text?: string }[]).map((x) => x.text ?? "").join("\n") : "");
  const bodyText = (b: B) => `${sysText(b)}\n${JSON.stringify(b.tools ?? [])}`;
  const SHAPE = /Part [a-z] = \S/;
  let sent: B[] = [];
  beforeEach(() => {
    sent = [];
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      const b = JSON.parse(init.body) as B & { tools: { name: string }[] };
      sent.push(b);
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: b.tools[0].name, input: { found: false, ok: false, topic: "", intro: "", steps: [], answer: "", check_question: "", summary: "" } }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_API_KEY;
  });
  const size = { width: 1280, height: 800 };
  const full = async (mode: "teach" | "help" | "do") => {
    await teachFromScreen("aGk=", size, mode, "help");
    return bodyText(sent[sent.length - 1]);
  };
  const streamed = async (mode: "teach" | "help" | "do") => {
    let body: B = {};
    await streamLesson("aGk=", size, mode, "help", {}, () => {}, undefined, (async (b: B) => ((body = b), { ok: false as const, text: "stop" })) as never);
    return bodyText(body);
  };
  const part = async (mode: "teach" | "help" | "do") => {
    await doPartFromText({ problem: "14. (a) Insurance? (b) Depreciation?", topic: "Adjusting entries", part: "b", taught: "", mode });
    return bodyText(sent[sent.length - 1]);
  };
  const roads = { "full lesson (teachFromScreen)": full, "streamed lesson (streamLesson)": streamed, "one part (doPartFromText)": part };

  describe.each(Object.entries(roads))("%s", (_name, get) => {
    it("do mode: names the exact final line shape, as the last thing of a part, in a step of its own", async () => {
      const t = await get("do");
      expect(t).toMatch(SHAPE);
      expect(t).toMatch(/\b(last|final)\b/i);
      expect(t).toMatch(/\b(own step|separate step|step of its own|its own line|on its own|by itself|alone)\b/i);
    });
    // Scope: the instruction lives where the lesson finishes the part (do mode). Teach and hint lessons stop
    // before the final answer by design (the last move is the student's), so their request must not carry it.
    it.each(["teach", "help"] as const)("%s mode is NOT told to write a final line", async (mode) => {
      expect(await get(mode)).not.toMatch(SHAPE);
    });
  });

  it("the exported do-mode rules and do-part tool carry the shape; teach and help rules do not", () => {
    expect(MODE_RULES.do + JSON.stringify(DO_PART_TOOL)).toMatch(SHAPE);
    expect(MODE_RULES.teach).not.toMatch(SHAPE);
    expect(MODE_RULES.help).not.toMatch(SHAPE);
  });

  // The final-step bullet must be scoped: problems with printed parts get one final step per part, but a problem
  // with NO printed parts must not get a "Part a = ..." step (it would be one stated part against several
  // calculator numbers, and the checker would flag a right answer, e.g. "mean 17, sd 12").
  describe("do-mode final-step bullet is conditional on printed parts", () => {
    const bullet = () => {
      const line = MODE_RULES.do.split("\n").find((l) => /final step/i.test(l));
      expect(line, "MODE_RULES.do has a bullet about each part's final step").toBeTruthy();
      return line as string;
    };
    it("keeps its required pieces (own step, the Part a = $2,400 line, say has no number, =, or arrow)", () => {
      const b = bullet();
      expect(b).toMatch(/Part a = \$2,400/);
      expect(b).toMatch(/\b(own step|separate step|step of its own|its own line|on its own|by itself|alone)\b/i);
      expect(b).toMatch(/no number/i);
      expect(b).toMatch(/"="|=/);
      expect(b).toMatch(/arrow/i);
    });
    it("applies only when the problem has printed parts", () => {
      expect(bullet()).toMatch(/printed parts?/i);
    });
    it("with no printed parts, adds no such final step and never invents a part letter", () => {
      const b = bullet();
      const NONE = "(?:no|without) printed parts?|has no parts?|have no parts?";
      const NO_ADD = "(?:add|write) no\\b|do not (?:add|write)|don't (?:add|write)|never invent|not invent|no such (?:final )?step|skip";
      expect(b).toMatch(new RegExp(NONE, "i"));
      expect(b).toMatch(new RegExp(`(?:${NONE})[^]{0,200}?(?:${NO_ADD})|(?:${NO_ADD})[^]{0,200}?(?:${NONE})`, "i"));
    });
  });

  it("DO_PART_TOOL steps description still carries the Part b = $2,400 example (always a lettered part; unchanged)", () => {
    const desc = (DO_PART_TOOL as unknown as { input_schema: { properties: { steps: { description: string } } } }).input_schema.properties.steps.description;
    expect(desc).toContain("Part b = $2,400");
    expect(desc).toMatch(/step of its own/i);
    expect(desc).toMatch(/no number/i);
  });
});

describe("4. no final line: main's verdicts are unchanged (pins)", () => {
  type Case = { id: string; given: string; code: string; labels?: string[]; units?: string[]; road: "lesson" | "part"; part?: string; steps: { say: string; write: string; part?: string }[]; answer: string; want: Out };
  const G1 = "What is the insurance expense for 4 months at $600 a month?";
  const G5 = "14. Year-end adjusting entries. a. Insurance expense? b. Depreciation? c. Advance earned? d. Wages accrued? e. Change in net income? Give a negative number for a decrease.";
  const CASES: Case[] = [
    { id: "plain right, one value", given: G1, code: "return [2400];", road: "lesson", steps: [{ say: "Multiply.", write: "600 × 4 = 2,400" }], answer: "$2,400", want: { status: "match", parts: "", note: null } },
    { id: "plain wrong, one value", given: G1, code: "return [2400];", road: "lesson", steps: [{ say: "Multiply.", write: "600 × 4 = 2,400" }], answer: "$2,300", want: { status: "mismatch", parts: "", note: "?" } },
    { id: "two parts right", given: G2, code: "return [2400,4500];", labels: ["a", "b"], units: ["$", "$"], road: "lesson", steps: [{ part: "a", say: "Insurance.", write: "600 × 4 = $2,400" }, { part: "b", say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500" }], answer: "a) $2,400 b) $4,500", want: { status: "match", parts: "a:true b:true", note: null } },
    { id: "two parts, b wrong", given: G2, code: "return [2400,4500];", labels: ["a", "b"], units: ["$", "$"], road: "lesson", steps: [{ part: "a", say: "Insurance.", write: "600 × 4 = $2,400" }, { part: "b", say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500" }], answer: "a) $2,400 b) $4,000", want: { status: "mismatch", parts: "a:true b:false", note: "?" } },
    { id: "negative answer", given: "What is the change in net income?", code: "return [-6550];", road: "lesson", steps: [{ say: "Subtract.", write: "4,500 - 11,050 = -6,550" }], answer: "-$6,550", want: { status: "match", parts: "", note: null } },
    { id: "percent answer", given: "Find the contribution margin ratio.", code: "return [56.03];", units: ["%"], road: "lesson", steps: [{ say: "Divide.", write: "0.5603" }], answer: "56.03%", want: { status: "match", parts: "", note: null } },
    { id: "unit answer", given: "How long is the ball in the air?", code: "return [40/9.8];", units: ["s"], road: "lesson", steps: [{ say: "Time up and down.", write: "2 × 20 / 9.8 = 4.08 s" }], answer: "4.08 s", want: { status: "match", parts: "", note: null } },
    { id: "rounded answer is not checkable", given: "Compute the average cost per order.", code: "return [1046.4];", units: ["$"], road: "lesson", steps: [{ say: "Divide.", write: "41,856 / 40 = 1,046.40" }], answer: "$1,050", want: { status: "unchecked", parts: "", note: "?" } },
    { id: "do-part road right", given: "14. (a) Insurance? (b) Depreciation?", code: "return [4500];", labels: ["b"], units: ["$"], road: "part", part: "b", steps: [{ say: "Nine months of depreciation.", write: "(54,000 - 6,000) / 8 × 9/12 = $4,500" }], answer: "$4,500", want: { status: "match", parts: "b:true", note: null } },
    { id: "five parts, d wrong in the answer", given: G5, code: "return [2400,4500,3200,2850,-6550];", labels: ["a", "b", "c", "d", "e"], units: ["$", "$", "$", "$", "$"], road: "lesson", steps: [], answer: "$2,400; $4,500; $3,200; $2,860; -$6,550", want: { status: "mismatch", parts: "a:true b:true c:true d:false e:true", note: "?" } },
  ];
  it("has ten cases", () => expect(CASES).toHaveLength(10));
  it.each(CASES)("$id", async (c) => {
    calc(c.code, c.labels, c.units);
    const o = c.road === "part" ? await partRoad(c.given, c.part!, c.steps, c.answer) : await lessonRoad(c.given, c.steps, c.answer);
    expect({ status: o.status, parts: o.parts, hasNote: o.note !== null }).toEqual({ status: c.want.status, parts: c.want.parts, hasNote: c.want.note !== null });
    if (process.env.DUMP) console.log("DUMP " + JSON.stringify({ id: c.id, ...o }));
  });
});
