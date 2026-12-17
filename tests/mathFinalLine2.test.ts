// Round 2 of the math final line (PR #188): rejected "(x)" labels keep blocking.
//
// Round 1 judged label candidates in position order against ACCEPTED labels only. That fixed a rejected "4)" inside
// "(600 x 4)" blocking a real "b)". But a rejected candidate written as "(x)" (a variable, a unit, a factor) no
// longer blocks, so a following "(y)" is taken as a part label and the lesson reads a phantom part ("Part d",
// "Parts d and h"). Every answer below is RIGHT, so each must come out a clean match, as on main bc4ace3.
//
// Groups: A the "(x)" false alarm (FAILS until fixed); B guards (pass today, must keep passing).
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { checkMath, mathNote, type MathVerdict } from "../src/main/mathcheck";

type Step = { part?: string; say: string; write: string };
const calc = (code: string, parts?: unknown, units?: unknown) => {
  ai.code = code;
  ai.parts = parts;
  ai.units = units;
  ai.answer_part = undefined;
};
beforeEach(() => calc("return 0;"));

type Out = { status: MathVerdict["status"]; parts: string; note: string | null };
const partsOf = (v: MathVerdict) => (v.parts ?? []).map((p) => `${p.label}:${p.ok}`).join(" ");
const said = (n: { say: string; write: string } | null) => (n ? `${n.say} ${n.write}` : null);
/** The lesson road as main.ts runs it: checkMath on the whole lesson, then mathNote. */
async function lessonRoad(given: string, steps: Step[], answer: string): Promise<Out> {
  const text = `Homework. ${steps.map((s) => `${s.say} ${s.write}`).join(" ")}`;
  const v = await checkMath(text, answer, undefined, undefined, given, { steps });
  return { status: v.status, parts: partsOf(v), note: said(mathNote(v, answer, text, steps)) };
}
const fin = (label: string, value: string): Step => ({ part: label, say: `Final answer for part ${label}.`, write: `Part ${label} = ${value}` });

describe("round 2: rejected (x) labels keep blocking", () => {
  const G = "6. A rectangle is 3 by 4. (a) Find the area. (b) Find the perimeter.";
  const ANS = "a) 12 b) 14";
  const CLEAN: Out = { status: "match", parts: "a:true b:true", note: null };
  const lesson = (aWrite: string, aFinal = "12"): Step[] => [
    { part: "a", say: "Area.", write: aWrite },
    fin("a", aFinal),
    { part: "b", say: "Perimeter.", write: "P = 2(3) + 2(4) = 14" },
    fin("b", "14"),
  ];
  beforeEach(() => calc("return [12,14];", ["a", "b"], ["", ""]));

  describe("A. a rejected (x) must not let a following (y) open a part (FAILS until fixed)", () => {
    it("A = (3)(4) = 12: clean match", async () => {
      expect(await lessonRoad(G, lesson("A = (3)(4) = 12"), ANS)).toEqual(CLEAN);
    });
    it("Area = l × w = (3)(4) = 12: clean match", async () => {
      expect(await lessonRoad(G, lesson("Area = l × w = (3)(4) = 12"), ANS)).toEqual(CLEAN);
    });
    it("A = (b)(h) = (3)(4) = 12: clean match", async () => {
      expect(await lessonRoad(G, lesson("A = (b)(h) = (3)(4) = 12"), ANS)).toEqual(CLEAN);
    });
  });

  describe("B. guards (pass today; the round 1 improvement must survive the fix)", () => {
    const G2 = "14. (a) What is the insurance expense for the year? (b) What is depreciation?";
    const DEP: Step[] = [{ part: "b", say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12" }, fin("b", "$4,500")];
    const steps = (a: string): Step[] => [{ part: "a", say: "Insurance.", write: "600 × 4" }, fin("a", a), ...DEP];
    beforeEach(() => calc("return [2400,4500];", ["a", "b"], ["$", "$"]));

    it("(600 x 4) b): a rejected bare 4) inside the parenthesis, then a real b), still reads b", async () => {
      const ans = "a) $2,400 (600 x 4) b) $4,500";
      expect(await lessonRoad(G2, steps("$2,400"), ans)).toEqual({ status: "match", parts: "a:true b:true", note: null });
      const bare = await checkMath("Homework. Insurance and depreciation.", ans, undefined, undefined, G2);
      expect(bare.status).toBe("match");
      expect(partsOf(bare)).toBe("a:true b:true");
    });
    it("(Sept 1) b): a rejected 1) inside the parenthesis, then a real b), still reads b", async () => {
      const ans = "a) $2,400 (Sept 1) b) $4,500";
      expect(await lessonRoad(G2, steps("$2,400"), ans)).toEqual({ status: "match", parts: "a:true b:true", note: null });
      const bare = await checkMath("Homework. Insurance and depreciation.", ans, undefined, undefined, G2);
      expect(bare.status).toBe("match");
      expect(partsOf(bare)).toBe("a:true b:true");
    });
    it("a wrong final line in a (3)(4) lesson is still caught: Part a = 13 against 12 flags part a", async () => {
      // loose on purpose: today the phantom (4) part also shows up in the list, so only part a is pinned here
      const o = await lessonRoad(G, lesson("A = (3)(4) = 12", "13"), ANS);
      expect(o.status).toBe("mismatch");
      expect(o.parts).toMatch(/^a:false\b/);
      expect(o.note).toMatch(/part a/);
    });
  });
});
