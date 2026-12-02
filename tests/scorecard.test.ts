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
  withMissing: (rows: unknown[], expected?: string[]) => { suite: string; ok: boolean }[];
};
const st = require("../tools/nightly-status.cjs") as { status: (suite: string, code: number | string, secs: number | string, log: string, cost: string) => Record<string, unknown> };

const row = (suite: string, ok: boolean, score: string, cost?: number) => ({ suite, ok, seconds: 60, score, cost_usd: cost, ai_calls: 3, fails: [], tail: "" });

describe("scorecard", () => {
  it("reads pass/total from the last x/y on a score line, and nothing from lines without one", () => {
    expect(r.passTotal("Router: 124/124 = 100.0%  (bar 95%)")).toEqual({ pass: 124, total: 124 });
    expect(r.passTotal("Spec: 3/3 ... End to end: 6/7")).toEqual({ pass: 6, total: 7 });
    expect(r.passTotal("Tests 1100 passed")).toBeNull();
    expect(r.passTotal("11 of 11 study guide cases passed")).toEqual({ pass: 11, total: 11 });
    expect(r.passTotal("SCORE 3 12 (and a stray 5/5)")).toEqual({ pass: 3, total: 12 });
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
    expect(lines[0].usd).toBeCloseTo(0.007, 6); // 1000 in x $2/M + 500 out x $10/M
    expect(lines[0].usd).toBeCloseTo(costOf("claude-sonnet-5-5", u), 6);
    expect(lines[1]).toMatchObject({ model: "claude-haiku-5-5", in: 1000, out: 500 });
  });
  it("does nothing without a file, and never throws on a bad path", () => {
    expect(() => costLog("claude-sonnet-5-5", { input_tokens: 1 }, "")).not.toThrow();
    expect(() => costLog("claude-sonnet-5-5", { input_tokens: 1 }, "/nonexistent/dir/x.jsonl")).not.toThrow();
    expect(fs.existsSync("/nonexistent/dir/x.jsonl")).toBe(false);
  });
});

describe("never a silent or false green", () => {
  it("no status files at all = NO RESULTS, not all green", () => {
    const md = r.build(fs.mkdtempSync(path.join(os.tmpdir(), "empty-")), null, []);
    expect(md).toContain("NO RESULTS");
    expect(md).not.toContain("all green");
  });
  it("an expected suite with no status file is a failure", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miss-"));
    fs.mkdirSync(path.join(dir, "nightly-router", "status"), { recursive: true });
    fs.writeFileSync(path.join(dir, "nightly-router", "status", "router.json"), JSON.stringify(row("router", true, "124/124")));
    const md = r.build(dir, null, ["router", "student"]);
    expect(md).toContain("# Milo nightly: 1 failing");
    expect(md).toContain("| student | **FAIL** | NO RESULT");
  });
  it("a malformed history line never breaks the report", () => {
    const cur = r.scorecard([row("router", true, "124/124")]);
    expect(r.compare({ not: "a card" } as unknown as Card, cur)[0]).toMatch(/First night/);
  });
});

describe("suite status file (tools/nightly-status.cjs)", () => {
  it("reads the score, fails, and cost; strips colors", () => {
    const log = "PASS a\nFAIL b: wrong\n  MISS c\n\u001b[32mTests 12 passed\u001b[39m\nRouter: 9/10 = 90%";
    const cost = '{"usd":0.5}\n{"usd":0.25}\nnot json\n';
    const s = st.status("router", "1", "42", log, cost);
    expect(s).toMatchObject({ suite: "router", ok: false, seconds: 42, score: "Router: 9/10 = 90%", cost_usd: 0.75, ai_calls: 2 });
    expect(s.fails).toEqual(["FAIL b: wrong", "  MISS c"]);
    expect(st.status("unit", 0, 5, "\u001b[32mTests 12 passed\u001b[39m", "").score).toBe("Tests 12 passed");
  });
  it("an explicit SCORE line wins over per-case lines", () => {
    expect(st.status("x", 0, 1, "SCORE 7 9\ncase 5/5", "").score).toBe("SCORE 7 9");
  });
});

describe("nightly.yml stays in sync with the report", () => {
  const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
  it("NIGHTLY_EXPECTED lists exactly the matrix suites plus the two Mac suites and on-device", () => {
    const matrix = yml.match(/suite:\s*\[([^\]]+)\]/)![1].split(",").map((x) => x.trim());
    const expected = yml.match(/NIGHTLY_EXPECTED:\s*(\S+)/)![1].split(",");
    expect([...expected].sort()).toEqual([...matrix, "mac-build", "mac-smoke", "on-device"].sort());
  });
  it("the on-device suite is called by the nightly, waited for by the report, and writes its status", () => {
    expect(yml).toMatch(/on-device:\s*\n\s*needs: gate[\s\S]{0,120}uses: \.\/\.github\/workflows\/on-device\.yml/);
    expect(yml).toMatch(/report:\s*\n\s*needs: \[[^\]]*on-device/);
    const od = fs.readFileSync(path.join(__dirname, "../.github/workflows/on-device.yml"), "utf8");
    expect(od).toContain("workflow_call:");
    expect(od).toContain("node tools/nightly-status.cjs on-device");
    expect(od).toContain("name: nightly-on-device");
    expect(od).not.toMatch(/ANTHROPIC|secrets\./); // $0: never touches the paid AI account
  });
  it("no suite status is written by an inline node -e script (a quote once broke every suite)", () => {
    expect(yml).not.toMatch(/node -e '[\s\S]{0,400}status\/\$\{\{ matrix\.suite/);
    expect(yml).toContain('node tools/nightly-status.cjs "${{ matrix.suite }}"');
    expect(yml).toContain("node tools/nightly-status.cjs mac-build");
  });
  it("fail markers include ✗ and × lines", () => {
    expect(st.status("x", 1, 1, "✗ wrong answer\n× also wrong\nFAILED-ish word", "").fails).toEqual(["✗ wrong answer", "× also wrong"]);
  });
  it("a stray non-status JSON in an artifact is ignored", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stray-"));
    fs.mkdirSync(path.join(dir, "nightly-router"), { recursive: true });
    fs.writeFileSync(path.join(dir, "nightly-router", "router-last.json"), JSON.stringify({ cases: [1, 2] }));
    fs.writeFileSync(path.join(dir, "nightly-router", "router.json"), JSON.stringify(row("router", true, "124/124")));
    const md = r.build(dir, null, ["router"]);
    expect(md).toContain("1 of 1 passed");
    expect(md).not.toContain("undefined");
  });
});
