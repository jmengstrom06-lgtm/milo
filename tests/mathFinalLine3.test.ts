// Round 3 of the math final line (PR #188): a rejected bare "x)" must keep blocking the "(y)" that follows it.
//
// Main bc4ace3 let every earlier candidate (accepted or rejected) block a label sitting right after it. Rounds 1
// and 2 made only accepted labels (and rejected "(x)" ones) block. That left a hole: the rejected bare "1)" in
// "(2 + 1)(4)" no longer blocks the "(4)" after it, so "(4)" opens a phantom part d. Every case in group A is a
// RIGHT answer that main reads as a clean match, so each must come out a clean match (FAILS until fixed).
// Group B is the wrong-pass case: a real wrong final line must stay flagged (FAILS until fixed).
// Group C: guards that pass today and must keep passing. Group D: the space case "(2 + 1) (4)": clean match on main
// bc4ace3 but unchecked on 828e16c today, so it is a bug test (FAILS until fixed).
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

const G2 = "6. A rectangle is 3 by 4. (a) Find the area. (b) Find the perimeter.";
const G3 = "6. A rectangle is 3 by 4. (a) Find the area. (b) Find the perimeter. (c) Find the square root of 25.";
const CLEAN2: Out = { status: "match", parts: "a:true b:true", note: null };
const CLEAN3: Out = { status: "match", parts: "a:true b:true c:true", note: null };
const two = (aWrite: string, bWrite = "P = 2(3) + 2(4) = 14"): Step[] => [
  { part: "a", say: "Area.", write: aWrite },
  fin("a", "12"),
  { part: "b", say: "Perimeter.", write: bWrite },
  fin("b", "14"),
];
const three = (cWrite: string, aFinal = "12"): Step[] => [
  { part: "a", say: "Area.", write: "A = 3 × 4 = 12" },
  fin("a", aFinal),
  { part: "b", say: "Perimeter.", write: "P = 2(3) + 2(4) = 14" },
  fin("b", "14"),
  { part: "c", say: "Square root.", write: cWrite },
  fin("c", "5"),
];

describe("round 3: a rejected bare x) keeps blocking the (y) after it", () => {
  describe("A. right answers must be clean matches (FAILS until fixed)", () => {
    beforeEach(() => calc("return [12,14];", ["a", "b"], ["", ""]));

    it("1. A = (2 + 1)(4) = 12 in a 2-part lesson: clean match", async () => {
      expect(await lessonRoad(G2, two("A = (2 + 1)(4) = 12"), "a) 12 b) 14")).toEqual(CLEAN2);
    });
    it("2. P = (3 + 4)(1) × 2 = 14 in part b: clean match", async () => {
      expect(await lessonRoad(G2, two("A = 3 × 4 = 12", "P = (3 + 4)(1) × 2 = 14"), "a) 12 b) 14")).toEqual(CLEAN2);
    });
    it("3. 3 parts, part c writes (3 + 2)(1) = 5: clean match", async () => {
      calc("return [12,14,5];", ["a", "b", "c"], ["", "", ""]);
      expect(await lessonRoad(G3, three("(3 + 2)(1) = 5"), "a) 12 b) 14 c) 5")).toEqual(CLEAN3);
    });
    it("4. 3 parts, part c writes (3 - 1)(2) + 1 = 5: clean match", async () => {
      calc("return [12,14,5];", ["a", "b", "c"], ["", "", ""]);
      expect(await lessonRoad(G3, three("(3 - 1)(2) + 1 = 5"), "a) 12 b) 14 c) 5")).toEqual(CLEAN3);
    });
    it("5. no printed parts: A = (x + 3)(4) with x = 0, so 12 against answer 12: clean match", async () => {
      calc("return 12;");
      const given = "6. A rectangle is 3 by 4. Find the area.";
      const steps: Step[] = [{ say: "Area.", write: "A = (x + 3)(4) with x = 0, so 12" }];
      const o = await lessonRoad(given, steps, "12");
      expect(o.status).toBe("match");
      expect(o.note).toBeNull();
      expect(o.parts).not.toMatch(/false/);
    });
    it("6. the answer text itself holds (2 + 1)(4): a) (2 + 1)(4) = 12 b) 14 is a clean match", async () => {
      expect(await lessonRoad(G2, two("A = 3 × 4 = 12"), "a) (2 + 1)(4) = 12 b) 14")).toEqual(CLEAN2);
      const bare = await checkMath("Homework. Area and perimeter.", "a) (2 + 1)(4) = 12 b) 14", undefined, undefined, G2);
      expect(bare.status).toBe("match");
      expect(partsOf(bare)).toBe("a:true b:true");
    });

    describe.each([
      "(5 - 2)(4)",
      "(6 / 2)(4)",
      "(1.5 × 2)(4)",
      "(10 - 7)(4)",
      "(8 − 5)(4)",
      "(9 ÷ 3)(4)",
      "(x + 3)(4)",
    ])("7. factor shape %s", (shape) => {
      it("A = <shape> = 12 in part a: clean match", async () => {
        expect(await lessonRoad(G2, two(`A = ${shape} = 12`), "a) 12 b) 14")).toEqual(CLEAN2);
      });
    });
  });

  describe("B. a wrong final line must stay flagged (FAILS until fixed, reviewer blocker 2)", () => {
    it("8. Part a = 21 against 12, with (2 + 1)(1) × 4 = 12 written in part c: part a is flagged", async () => {
      calc("return [12,14,5];", ["a", "b", "c"], ["", "", ""]);
      const o = await lessonRoad(G3, three("√25 = 5. Check with the area: (2 + 1)(1) × 4 = 12", "21"), "a) 12 b) 14 c) 5");
      expect(o.status).toBe("mismatch");
      expect(o.parts).toMatch(/\ba:false\b/);
      expect(o.note).toMatch(/part a/i);
    });
  });

  describe("C. guards (pass today, must keep passing)", () => {
    const G4 = "14. (a) What is the insurance expense for the year? (b) What is depreciation?";
    const DEP: Step[] = [{ part: "b", say: "Depreciation.", write: "(54,000 - 6,000) / 8 × 9/12" }, fin("b", "$4,500")];
    const dollars = (a: string): Step[] => [{ part: "a", say: "Insurance.", write: "600 × 4" }, fin("a", a), ...DEP];

    it("(600 x 4) b) still reads b as a label", async () => {
      calc("return [2400,4500];", ["a", "b"], ["$", "$"]);
      const ans = "a) $2,400 (600 x 4) b) $4,500";
      expect(await lessonRoad(G4, dollars("$2,400"), ans)).toEqual(CLEAN2);
      const bare = await checkMath("Homework. Insurance and depreciation.", ans, undefined, undefined, G4);
      expect(bare.status).toBe("match");
      expect(partsOf(bare)).toBe("a:true b:true");
    });
    it("(Sept 1) b) still reads b as a label", async () => {
      calc("return [2400,4500];", ["a", "b"], ["$", "$"]);
      const ans = "a) $2,400 (Sept 1) b) $4,500";
      expect(await lessonRoad(G4, dollars("$2,400"), ans)).toEqual(CLEAN2);
      const bare = await checkMath("Homework. Insurance and depreciation.", ans, undefined, undefined, G4);
      expect(bare.status).toBe("match");
      expect(partsOf(bare)).toBe("a:true b:true");
    });
    it("a wrong b after (a) $2,400 (600 x 4) (b) is still caught", async () => {
      calc("return [2400,4500];", ["a", "b"], ["$", "$"]);
      const o = await lessonRoad(G4, dollars("$2,400"), "(a) $2,400 (600 x 4) (b) $4,300");
      expect(o.status).toBe("mismatch");
      expect(o.parts).toBe("a:true b:false");
      expect(o.note).toMatch(/part b/i);
    });
    it("(a) $2,400 (600 x 4) (b) $4,500 is a clean match", async () => {
      calc("return [2400,4500];", ["a", "b"], ["$", "$"]);
      expect(await lessonRoad(G4, dollars("$2,400"), "(a) $2,400 (600 x 4) (b) $4,500")).toEqual(CLEAN2);
    });
    describe.each(["A = (3)(4) = 12", "A = (b)(h) = (3)(4) = 12", "A = (x)(y) = (3)(4) = 12"])("lesson write %s", (w) => {
      it("stays a clean match", async () => {
        calc("return [12,14];", ["a", "b"], ["", ""]);
        expect(await lessonRoad(G2, two(w), "a) 12 b) 14")).toEqual(CLEAN2);
      });
    });
    it("a wrong final line Part a = 13 in a (3)(4) lesson is still caught", async () => {
      calc("return [12,14];", ["a", "b"], ["", ""]);
      const steps: Step[] = [{ part: "a", say: "Area.", write: "A = (3)(4) = 12" }, fin("a", "13"), ...two("", "P = 2(3) + 2(4) = 14").slice(2)];
      const o = await lessonRoad(G2, steps, "a) 12 b) 14");
      expect(o.status).toBe("mismatch");
      expect(o.parts).toMatch(/^a:false\b/);
      expect(o.note).toMatch(/part a/i);
    });
  });

  describe("D. the space case: (2 + 1) (4) must read as on main (clean match) (FAILS until fixed)", () => {
    it("A = (2 + 1) (4) = 12 in part a: clean match", async () => {
      calc("return [12,14];", ["a", "b"], ["", ""]);
      expect(await lessonRoad(G2, two("A = (2 + 1) (4) = 12"), "a) 12 b) 14")).toEqual(CLEAN2);
    });
  });
});
