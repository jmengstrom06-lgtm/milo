// The fake student's harness models (never Milo's): the env flags, and the judge calibration math.
import { describe, expect, it } from "vitest";
import { judgeModel, studentModel } from "../evals/student/ai";
import { agreement, gradable } from "../evals/student/calibrate";
import { models } from "../src/main/gateway";

describe("harness model flags", () => {
  it("unset = exactly as before: STUDENT_MODEL, else Milo's fast tier, for both student and judge", () => {
    expect(studentModel({})).toBe(models.fast());
    expect(judgeModel({})).toBe(models.fast());
    expect(studentModel({ STUDENT_MODEL: "s" })).toBe("s");
    expect(judgeModel({ STUDENT_MODEL: "s" })).toBe("s");
  });
  it("HARNESS_MODEL moves both; HARNESS_JUDGE_MODEL moves only the judge", () => {
    expect(studentModel({ HARNESS_MODEL: "h", STUDENT_MODEL: "s" })).toBe("h");
    expect(judgeModel({ HARNESS_MODEL: "h" })).toBe("h");
    expect(judgeModel({ HARNESS_MODEL: "h", HARNESS_JUDGE_MODEL: "j" })).toBe("j");
    expect(studentModel({ HARNESS_JUDGE_MODEL: "j" })).toBe(models.fast());
  });
  it("never touches Milo's own model tiers", () => {
    const before = [models.smart(), models.fast()];
    process.env.HARNESS_MODEL = "claude-test-harness";
    try {
      expect([models.smart(), models.fast()]).toEqual(before);
    } finally {
      delete process.env.HARNESS_MODEL;
    }
  });
});

describe("judge calibration (evals/student/calibrate.ts)", () => {
  const pairs = (n: number, diff: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, current: 8, candidate: i < diff ? 3 : 9 }));
  it("agreement = same pass/fail verdict at the judge's bar; 90% over 10+ chats to switch", () => {
    expect(agreement(pairs(20, 2))).toMatchObject({ chats: 20, agree: 18, rate: 0.9, ok: true });
    expect(agreement(pairs(20, 3))).toMatchObject({ agree: 17, ok: false });
    expect(agreement(pairs(9, 0))).toMatchObject({ ok: false, why: "only 9 graded chats (need 10)" });
    expect(agreement([])).toMatchObject({ chats: 0, rate: 0, ok: false });
  });
  it("counts distinct chats, not repeat gradings", () => {
    const twice = [...pairs(5, 0), ...pairs(5, 0)];
    expect(agreement(twice)).toMatchObject({ chats: 5, grades: 10, ok: false, why: "only 5 graded chats (need 10)" });
  });
  it("never switches to a judge that passes a chat the current judge failed", () => {
    const soft = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, current: i === 0 ? 3 : 8, candidate: 9 }));
    expect(agreement(soft)).toMatchObject({ rate: 0.95, lenient: 1, ok: false });
  });
  it("a different score on the same side of the bar still agrees", () => {
    expect(agreement(Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, current: 7, candidate: 10 }))).rate).toBe(1);
    expect(agreement([{ id: "a", current: 7, candidate: 6 }], 7, 0.9, 1).rate).toBe(0);
  });
  it("only grades saved chats that reached Milo and whose scenario still exists", () => {
    const t = (milo: boolean) => [{ student: "hi", milo: milo ? { said: "hey", shown: [], artifacts: [] } : null }];
    const res = [
      { id: "due-this-week", turns: t(true) },
      { id: "due-this-week", turns: t(false) },
      { id: "no-such-scenario", turns: t(true) },
      { id: "psych-grade", turns: [] },
    ] as never[];
    expect(gradable(res).map((r: { id: string }) => r.id)).toEqual(["due-this-week"]);
  });
});
