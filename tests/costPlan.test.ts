import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-costplan" } }));
import { SAVINGS, saves, thinksLess, whatOf } from "../src/main/costPlan";
import { paced } from "../src/main/gateway";

afterEach(() => vi.unstubAllEnvs());
it("each saving has its own switch, and one for all", () => {
  // round 2 waits for the paid test day: off here, and "1" switches one on
  const waits = SAVINGS.filter((s) => /^THINK_|^PDF_WORDS$|_SMALL$/.test(s));
  expect(waits.length).toBe(11);
  expect(SAVINGS.filter((s) => !saves(s))).toEqual(waits);
  vi.stubEnv("MILO_SAVE_PDF_WORDS", "1");
  expect([saves("PDF_WORDS"), saves("MATH_SMALL")]).toEqual([true, false]);
  vi.stubEnv("MILO_SAVE_ROUTE", "0");
  expect([saves("ROUTE"), saves("CACHE")]).toEqual([false, true]);
  vi.stubEnv("MILO_SAVE", "0");
  expect(SAVINGS.some(saves)).toBe(false);
});
it("a label nobody knows is 'other'", () => {
  expect([whatOf("paper"), whatOf("x\",\"model\":\"y"), whatOf(undefined), whatOf(["chat"])]).toEqual(["paper", "other", "other", "other"]);
});
it("effort is the model's own setting, off with its switch, and never sent as is", () => {
  const b = { model: "claude-sonnet-5-5", effort: "medium", max_tokens: 5 };
  expect(paced(b)).toEqual({ model: "claude-sonnet-5-5", max_tokens: 5, output_config: { effort: "medium" } });
  expect(paced({ ...b, pace: "quick" })).toMatchObject({ output_config: { effort: "low" } });
  expect(paced({ ...b, effort: "max" })).toEqual({ model: "claude-sonnet-5-5", max_tokens: 5 });
  expect(paced({ ...b, model: "other-model" })).toEqual({ model: "other-model", max_tokens: 5 });
  vi.stubEnv("MILO_SAVE_EFFORT", "0");
  expect(paced(b)).toEqual({ model: "claude-sonnet-5-5", max_tokens: 5 });
  expect(paced({ ...b, pace: "quick" })).toMatchObject({ output_config: { effort: "low" } });
});
it("less thinking is switched on for one kind of work at a time, and only where the call says nothing", () => {
  const b = { model: "claude-sonnet-5-5", max_tokens: 5 };
  expect(paced(b, "homework")).toEqual(b);
  vi.stubEnv("MILO_SAVE_THINK_HOMEWORK", "1");
  expect([thinksLess("homework"), thinksLess("paper"), thinksLess("chat"), thinksLess("other")]).toEqual([true, false, false, false]);
  expect(paced(b, "homework")).toEqual({ ...b, output_config: { effort: "medium" } });
  expect(paced(b, "paper")).toEqual(b);
  expect(paced({ ...b, pace: "quick" }, "homework")).toMatchObject({ output_config: { effort: "low" } });
  expect(paced({ ...b, model: "claude-haiku-5-5" }, "homework")).toEqual({ ...b, model: "claude-haiku-5-5" });
  expect(paced({ ...b, output_config: { effort: "high" } }, "homework")).toMatchObject({ output_config: { effort: "high" } });
});
