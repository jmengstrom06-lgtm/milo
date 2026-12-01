import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { costLog, costOf } from "../src/main/usage";

const require = createRequire(import.meta.url);
type Card = { suites: { suite: string; ok: boolean; pass?: number; total?: number }[]; suites_passed: number; suites_total: number; cost_usd: number };
const r = require("../tools/nightly-report.cjs") as {
  build: (dir: string, prev?: Card | null) => string;
  scorecard: (rows: unknown[], meta?: object) => Card;
  compare: (prev: Card | null, cur: Card) => string[];
  passTotal: (s: string) => { pass: number; total: number } | null;
};

const row = (suite: string, ok: boolean, score: string, cost?: number) => ({ suite, ok, seconds: 60, score, cost_usd: cost, ai_calls: 3, fails: [], tail: "" });

describe("scorecard", () => {
  it("reads pass/total from the last x/y on a score line, and nothing from lines without one", () => {
    expect(r.passTotal("Router: 124/124 = 100.0%  (bar 95%)")).toEqual({ pass: 124, total: 124 });
    expect(r.passTotal("Spec: 3/3 ... End to end: 6/7")).toEqual({ pass: 6, total: 7 });
    expect(r.passTotal("Tests 1100 passed")).toBeNull();
    expect(r.passTotal("7/0")).toBeNull();
  });

  it("totals suites and measured cost", () => {
    const c = r.scorecard([row("router", true, "124/124", 0.21), row("assignments", false, "End to end: 6/7", 1.4), row("unit", true, "1100 passed")]);
    expect(c.suites_passed).toBe(2);
    expect(c.suites_total).toBe(3);
    expect(c.cost_usd).toBeCloseTo(1.61, 4);
    expect(c.suites.find((x) => x.suite === "assignments")).toMatchObject({ ok: false, pass: 6, total: 7 });
  });

  it("says what got better, worse, and what went missing", () => {
    const prev = r.scorecard([row("router", true, "124/124"), row("student", false, "4/12"), row("guide", true, "11/11"), row("mac-smoke", true, "11/11")]);
    const cur = r.scorecard([row("router", false, "110/124"), row("student", false, "7/12"), row("guide", true, "11/11"), row("doc", true, "5/5")]);
    const out = r.compare(prev, cur).join("\n");
    expect(out).toContain("router: WORSE (was passing)");
    expect(out).toContain("student: better 4/12 -> 7/12");
    expect(out).toContain("doc: new");
    expect(out).toContain("mac-smoke: MISSING tonight");
    expect(out).not.toContain("guide");
    expect(r.compare(null, cur)[0]).toMatch(/First night/);
    expect(r.compare(cur, cur)).toEqual(["No change in any suite."]);
  });

  it("the report shows cost and the comparison", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "card-"));
    fs.mkdirSync(path.join(dir, "nightly-router", "status"), { recursive: true });
    fs.writeFileSync(path.join(dir, "nightly-router", "status", "router.json"), JSON.stringify(row("router", true, "124/124", 0.2)));
    const md = r.build(dir, null);
    expect(md).toContain("| AI cost |");
    expect(md).toContain("$0.20");
    expect(md).toContain("## vs last night");
  });
});

describe("cost log (MILO_COST_LOG)", () => {
  it("appends one line per call with the measured dollars", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cost-")), "cost.jsonl");
    const u = { input_tokens: 1000, output_tokens: 500 };
    costLog("claude-sonnet-5-5", u, f);
    costLog("claude-haiku-5-5", u, f);
    const lines = fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].usd).toBeCloseTo(costOf("claude-sonnet-5-5", u), 6);
    expect(lines[1]).toMatchObject({ model: "claude-haiku-5-5", in: 1000, out: 500 });
  });
  it("does nothing without a file, and never throws on a bad path", () => {
    expect(() => costLog("claude-sonnet-5-5", { input_tokens: 1 }, "")).not.toThrow();
    expect(() => costLog("claude-sonnet-5-5", { input_tokens: 1 }, "/nonexistent/dir/x.jsonl")).not.toThrow();
  });
});
