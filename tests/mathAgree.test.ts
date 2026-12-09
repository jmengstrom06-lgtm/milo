// Dec 8 overnight review, BLOCKER: the Dec 7 "agree" rule let a WRONG answer pass as checked.
// A stated result was not counted as a result when it happened to equal a number printed in the problem, or a
// printed number times or divided by 100. With one other stated number right, the wrong one slipped through.
// The rule now: extra calculator numbers still can't make a right answer wrong, but
//   - a number is "printed in the problem" only when it is that number (never x100 or /100), and
//   - the calculator's final result (its last number) must be in the answer.
import { describe, expect, it } from "vitest";
import { agrees, mathNote } from "../src/main/mathcheck";

describe("the math checker's agree rule: a wrong answer never passes", () => {
  it("a wrong result that looks like a printed number /100 is caught (SE 0.12 against a printed 12)", () => {
    const given = "In a sample of 50 students, 12 own a car. Find p-hat and the standard error.";
    expect(agrees([0.24, 0.0604], "p-hat = 0.24, SE = 0.12", given)).toBe(false);
    expect(agrees([0.24, 0.0604], "p-hat = 0.24, SE = 0.0604", given)).toBe(true);
  });
  it("a wrong end of an interval that looks like the printed confidence level is caught (0.95 against 95%)", () => {
    const given = "n = 144, p-hat = 0.5704. Build a 95% confidence interval and give the margin of error.";
    expect(agrees([0.0814, 0.489, 0.652], "margin 0.0814, interval 0.489 to 0.95", given)).toBe(false);
    expect(agrees([0.0814, 0.489, 0.652], "margin 0.0814, 95% interval 0.489 to 0.652", given)).toBe(true);
  });
  it("a wrong final answer that equals a printed number is caught when the calculator's final result is missing", () => {
    const given = "Find the mean of 4, 8, 15 and multiply it by 3.";
    expect(agrees([9, 27], "The mean is 9, so the answer is 8", given)).toBe(false);
    expect(agrees([9, 27], "The mean is 9, so the answer is 27", given)).toBe(true);
    expect(agrees([12, 37], "x = 12, y = 50", "A box holds 50 pens...")).toBe(false);
  });
  it("after a redo that is still wrong he still says so (never a silent pass)", () => {
    const given = "In a sample of 50 students, 12 own a car. Find p-hat and the standard error.";
    expect(mathNote({ status: "mismatch", computed: [0.24, 0.0604], given }, "p-hat = 0.24, SE = 0.12")).not.toBeNull();
    expect(mathNote({ status: "mismatch", computed: [0.24, 0.0604], given }, "p-hat = 0.24, SE = 0.0604")).toBeNull();
  });
  it("Dec 7's false alarm stays fixed: another part's number and a middle step do not make a right answer wrong", () => {
    const given = "38. In the sample of 142 casual dining restaurants, 81 earned a profit of less than $50,000 last year. a. point estimate b. margin of error and a 95% confidence interval c. sample size for a margin of error of .03";
    const computed = [0.5704225352112676, 0.04154080520068493, 0.08141997819334246, 0.48900255701792517, 0.6518425134046101];
    expect(agrees(computed, "Margin of error 0.0814, so the 95% interval is 0.489 to 0.652", given)).toBe(true);
  });
  it("seeded: an answer whose stated final result is wrong never agrees, whatever is printed in the problem", () => {
    let seed = 7;
    const r = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let n = 0;
    for (let i = 0; i < 4000; i++) {
      const printed = [Math.round(r() * 200) + 2, Math.round(r() * 90) + 3, Math.round(r() * 30) + 2];
      const mid = +(printed[0] / printed[1]).toFixed(4);
      const final = +(mid * printed[2] + 0.37).toFixed(4);
      // the wrong final: a printed number, or one of them x100 or /100
      const wrong = [printed[0], printed[1], printed[2], printed[0] / 100, printed[1] * 100][Math.floor(r() * 5)];
      if (Math.abs(wrong - final) <= 0.006 * Math.max(wrong, final) || Math.abs(wrong - mid) <= 0.006 * Math.max(wrong, mid)) continue;
      const given = `A lab has ${printed[0]} samples in ${printed[1]} trays and ${printed[2]} shelves. Find the rate and the total.`;
      expect(agrees([mid, final], `The rate is ${mid}, so the total is ${wrong}`, given), `${given} -> ${wrong}`).toBe(false);
      expect(agrees([mid, final], `The rate is ${mid}, so the total is ${final}`, given)).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(3000);
  });
});
