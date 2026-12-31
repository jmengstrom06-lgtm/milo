import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-costplan" } }));
import { SAVINGS, saves, whatOf } from "../src/main/costPlan";
import { paced } from "../src/main/gateway";

afterEach(() => vi.unstubAllEnvs());
it("each saving has its own switch, and one for all", () => {
  expect(SAVINGS.every(saves)).toBe(true);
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
