// The nightly's "full or sample" decision (tools/suite-plan.cjs) and what the report shows about it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
type S = { suite: string; ok: boolean; mode?: string; hash?: string; cost_usd?: number; cases?: string };
type Card = { date: string; suites: S[] };
const plan = require("../tools/suite-plan.cjs") as {
  decide: (a: { suite: string; hash: string; history: Card[]; force?: boolean }) => { mode: "full" | "sample"; why: string };
  parseHistory: (t: string) => Card[];
  suiteHash: (suite: string, env?: Record<string, string>) => { hash: string; files: string[] };
  ENTRY: Record<string, string>;
  FULL_EVERY: number;
};
const rep = require("../tools/nightly-report.cjs") as {
  scorecard: (rows: unknown[], meta?: object) => { suites: S[] };
  build: (dir: string, prev: Card | null, expected: string[], history: Card[]) => string;
  costLines: (rows: unknown[], history: Card[]) => string[];
};
const st = require("../tools/nightly-status.cjs") as { status: (suite: string, code: number, secs: number, log: string, cost: string, env?: Record<string, string>) => Record<string, unknown> };

const night = (d: number, s: Partial<S> & { suite?: string } = {}): Card => ({ date: `2026-12-${String(d).padStart(2, "0")}T08:30:00Z`, suites: [{ suite: "classes", ok: true, mode: "full", hash: "H", cost_usd: 0.27, ...s }] });
const decide = (history: Card[], hash = "H", force = false) => plan.decide({ suite: "classes", hash, history, force });

describe("full or sample tonight (tools/suite-plan.cjs)", () => {
  const samples = (n: number, from = 2, extra: Partial<S> = {}) => Array.from({ length: n }, (_, k) => night(from + k, { mode: "sample", ...extra }));
  it("budget rule: a 20% sample every night, full once a week (7 nights after the last green full run)", () => {
    expect(plan.FULL_EVERY).toBe(7);
    expect(decide([night(1)]).mode).toBe("sample");
    expect(decide([night(1), ...samples(5)]).mode).toBe("sample");
    const seventh = decide([night(1), ...samples(6)]);
    expect(seventh.mode).toBe("full");
    expect(seventh.why).toMatch(/full once a week/);
    // and the cycle starts again after that full run
    expect(decide([night(1), ...samples(6), night(8)]).mode).toBe("sample");
  });
  it("never samples a suite that failed last time (full run or sample night)", () => {
    expect(decide([night(1), night(2, { ok: false })])).toMatchObject({ mode: "full", why: "it failed last time" });
    expect(decide([night(1), night(2, { mode: "sample", ok: false })])).toMatchObject({ mode: "full", why: "it failed last time" });
    // and after the failure is fixed, it needs a new green FULL run before sampling again
    expect(decide([night(1), night(2, { ok: false }), night(3, { mode: "sample" })]).mode).toBe("full");
  });
  it("a suite with no result last night (crashed, missing) runs in full", () => {
    const missing: Card = { date: "2026-12-02", suites: [{ suite: "unit", ok: true }] };
    expect(decide([night(1), missing])).toMatchObject({ mode: "full", why: "it had no result last night" });
  });
  it("changed inputs alone no longer force a full night (each change passed in full on its PR); the why says so", () => {
    const d = decide([night(1)], "NEW");
    expect(d.mode).toBe("sample");
    expect(d.why).toMatch(/inputs changed since, and each change passed in full on its PR/);
    expect(decide([night(1, { hash: "OLD" }), night(2, { hash: "H", mode: "sample" })], "H").mode).toBe("sample");
  });
  it("full when there is no history, or a full run is asked for; unknown suites always full", () => {
    expect(decide([]).mode).toBe("full");
    expect(decide([night(1)], "H", true)).toMatchObject({ mode: "full", why: "full run asked for" });
    expect(plan.decide({ suite: "unit", hash: "H", history: [night(1, { suite: "unit" })] }).mode).toBe("full");
    expect(plan.decide({ suite: "mac-smoke", hash: "H", history: [] }).mode).toBe("full");
  });
  it("history from before the sampling change (no mode, no hash) never allows a sample", () => {
    const old: Card = { date: "2026-11-30", suites: [{ suite: "classes", ok: true }] };
    expect(decide([old]).mode).toBe("full");
  });
  it("reads scorecard.jsonl, skipping bad lines", () => {
    const text = `${JSON.stringify(night(1))}\nnot json\n{"no":"suites"}\n${JSON.stringify(night(2))}\n`;
    expect(plan.parseHistory(text)).toHaveLength(2);
  });
  it("the input hash covers the bench, what it imports, the fixtures and the model ids", () => {
    const a = plan.suiteHash("classes", {});
    expect(a.files).toEqual(expect.arrayContaining(["evals/run-classes.ts", "src/main/classesAsk.ts", "src/main/brain.ts", "src/main/gateway.ts", "package-lock.json", "evals/fixtures/geology-study-guide.html"]));
    expect(plan.suiteHash("classes", {}).hash).toBe(a.hash);
    expect(plan.suiteHash("classes", { MILO_MODEL: "claude-other" }).hash).not.toBe(a.hash);
    expect(plan.suiteHash("router", {}).hash).not.toBe(a.hash);
    expect(plan.suiteHash("student", {}).files).toContain("evals/student/judge.ts");
  });
  it("every real-AI nightly suite has a bench to hash", () => {
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const matrix = yml.match(/suite:\s*\[([^\]]+)\]/)![1].split(",").map((x) => x.trim());
    expect([...matrix.filter((s) => s !== "unit")].sort()).toEqual(Object.keys(plan.ENTRY).sort());
    for (const f of Object.values(plan.ENTRY)) expect(fs.existsSync(path.join(__dirname, "..", f))).toBe(true);
  });
  it("the CLI prints full when anything goes wrong", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
    const hist = path.join(dir, "h.jsonl");
    fs.writeFileSync(hist, "garbage\n");
    const out = require("node:child_process").execFileSync("node", [path.join(__dirname, "../tools/suite-plan.cjs"), "classes", hist], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    expect(out).toMatch(/^mode=full$/m);
    expect(out).toMatch(/^hash=[0-9a-f]{16}$/m);
  });
});

describe("the report shows what ran and what it cost", () => {
  const rows = [
    st.status("classes", 0, 60, "SLICE sample 8/40 (seed 2026-12-02; grades 4/17)\nClasses bench: 8/8 (100%)", '{"usd":0.04,"in":100,"read":900,"write":0}\n', { SUITE_MODE: "sample", SUITE_HASH: "H", SUITE_WHY: "unchanged since its green full run on 2026-12-01" }),
    st.status("doc", 0, 60, "SLICE full 35/35\nDoc agent: 100/105", '{"usd":0.5,"in":1000,"read":0,"write":500}\n{"usd":0.1,"stream":true}\n', { SUITE_MODE: "full", SUITE_HASH: "D" }),
  ];
  it("status files carry the run mode, cases, hash, streamed cost and cache tokens; the SLICE line is never the score", () => {
    expect(rows[0]).toMatchObject({ mode: "sample", cases: "8/40", hash: "H", cost_usd: 0.04, score: "Classes bench: 8/8 (100%)" });
    expect(rows[1]).toMatchObject({ mode: "full", cost_usd: 0.5, ai_calls: 1, stream_usd: 0.1, stream_calls: 1 });
    expect(st.status("x", 1, 1, "SLICE pr 5/14 (fixed PR slice; a 1/1)\ncrashed", "").score).toBe("");
  });
  it("the scorecard line stores mode, hash and cache share (what the next night's plan reads)", () => {
    const card = rep.scorecard(rows);
    expect(card.suites.find((x) => x.suite === "classes")).toMatchObject({ mode: "sample", hash: "H", cases: "8/40", cache: 0.9 });
    expect(card.suites.find((x) => x.suite === "doc")).toMatchObject({ mode: "full", hash: "D", stream_usd: 0.1 });
    // and the plan reads it back: a sample night that passed keeps the cycle going
    expect(plan.decide({ suite: "classes", hash: "H", history: [night(1), { date: "2026-12-02", ...card } as Card] }).mode).toBe("sample");
  });
  it("lists sampled suites with what sampling saved vs their last full run", () => {
    const md = rep.costLines(rows, [night(1, { cost_usd: 0.27 })]).join("\n");
    expect(md).toMatch(/classes: 8\/40 cases, \$0\.04 \(full run \$0\.27\)/);
    expect(md).toMatch(/Saved by sampling tonight: about \$0\.23/);
    expect(md).toMatch(/\| classes \| sample 8\/40 \| \$0\.04 \| \$0\.27 \|  \| 90% \|/);
    expect(md).toMatch(/plus \$0\.10 of streamed calls/);
  });
  it("says so when every suite ran in full", () => {
    expect(rep.costLines([rows[1]], []).join("\n")).toContain("Every suite ran in full tonight.");
  });
  it("the full report has the run column and the cost section", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rep-"));
    fs.mkdirSync(path.join(dir, "status"));
    for (const r of rows) fs.writeFileSync(path.join(dir, "status", `${r.suite}.json`), JSON.stringify(r));
    const md = rep.build(dir, night(1), ["classes", "doc"], [night(1)]);
    expect(md).toContain("| classes | pass | Classes bench: 8/8 (100%) | sample 8/40 |");
    expect(md).toContain("## AI cost");
    expect(md).not.toContain("undefined");
  });
});
