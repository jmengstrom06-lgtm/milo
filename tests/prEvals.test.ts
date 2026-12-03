// Real-AI benches on a PR (tools/pr-evals.cjs): full runs only when the label is added (or by hand), only the
// suites the PR touches, slices only for what a push changed, a gate tied to the PR's current head sha, and
// a dollar cap per bench job.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
type Plan = { eval: string; need: string[]; run: string[]; mode: string; why: string[] };
type Run = { name: string; conclusion: string | null; head_sha: string; app: { slug: string } };
const pe = require("../tools/pr-evals.cjs") as {
  SUITES: Record<string, string[]>;
  PATHS: Record<string, string[]>;
  inMap: (wf: string, f: string) => boolean;
  suitesFor: (a: { workflow: string; changed: string[]; inputs: Record<string, string[] | null> }) => { run: string[]; why: Record<string, string> };
  modeFor: (a: { event: string; action?: string; label?: string; partial?: boolean }) => string;
  plan: (a: { workflow: string; event: string; action?: string; label?: string; partial?: boolean; prFiles: string[] | null | undefined; pushFiles?: string[] | null; inputs: Record<string, string[] | null> }) => Plan;
  gate: (a: { workflow: string; sha: string; prHead: string | null; evalOut: string; need: string[] | null; checkRuns: Run[]; hasPr?: boolean }) => { ok: boolean; msg: string };
  capFor: (suite: string, mode: string) => number;
};
const cc = require("../tools/cost-cap.cjs") as { total: (t: string) => number; check: (t: string, cap: string | undefined) => { ok: boolean; usd: number; line: string } };

// a small world: classes reads classesAsk.ts, doc reads docWork.ts, every suite reads gateway.ts and the fixtures
const shared = ["src/main/gateway.ts", "src/main/usage.ts", "evals/slice.ts", "evals/fixtures/a.html", "src/main/brain.ts"];
const inputs: Record<string, string[] | null> = {
  writing: [...shared, "evals/run-writing.ts", "src/main/writing.ts"],
  doc: [...shared, "evals/run-docwork.ts", "src/main/docWork.ts"],
  classes: [...shared, "evals/run-classes.ts", "src/main/classesAsk.ts"],
  assignments: [...shared, "evals/run-assignments.ts"],
  area: [...shared, "evals/run-area.ts"],
  guide: [...shared, "evals/run-guide.ts"],
};
const ALL = ["writing", "doc", "classes", "assignments", "area", "guide"];
const W = "writing-eval";
const SHA = "a".repeat(40);
const NEW = "b".repeat(40);
const run = (name: string, extra: Partial<Run> = {}): Run => ({ name, conclusion: "success", head_sha: SHA, app: { slug: "github-actions" }, ...extra });

describe("when the full suites run (modeFor)", () => {
  it("only when the full-evals label is ADDED, or by hand", () => {
    expect(pe.modeFor({ event: "pull_request", action: "labeled", label: "full-evals" })).toBe("full");
    expect(pe.modeFor({ event: "workflow_dispatch" })).toBe("full");
  });
  it("a push never runs them, label or not: it is a PR slice", () => {
    for (const action of ["synchronize", "opened", "reopened"]) expect(pe.modeFor({ event: "pull_request", action })).toBe("pr");
  });
  it("some other label runs nothing; a run by hand with a narrowing input is 'partial', never 'full'", () => {
    expect(pe.modeFor({ event: "pull_request", action: "labeled", label: "bug" })).toBe("none");
    expect(pe.modeFor({ event: "pull_request", action: "edited" })).toBe("none");
    expect(pe.modeFor({ event: "workflow_dispatch", partial: true })).toBe("partial");
  });
});

describe("which suites a PR needs (suitesFor / plan)", () => {
  it("only the suites whose inputs the PR changed; the rest count as passed", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["src/main/classesAsk.ts", "README.md"], inputs });
    expect(p).toMatchObject({ eval: "true", need: ["classes"], run: ["classes"], mode: "full" });
    expect(p.why.join("\n")).toMatch(/skip writing: the PR doesn't change its inputs/);
  });
  it("a shared file (gateway, the fixtures, the slice picker) needs every suite", () => {
    for (const f of ["src/main/gateway.ts", "evals/fixtures/a.html", "evals/slice.ts"]) expect(pe.suitesFor({ workflow: W, changed: [f], inputs }).run).toEqual(ALL);
  });
  it("can't decide: a bench file no suite's inputs list (e.g. its own workflow, the planner) runs every suite", () => {
    expect(pe.suitesFor({ workflow: W, changed: [".github/workflows/writing-eval.yml"], inputs }).run).toEqual(ALL);
    expect(pe.suitesFor({ workflow: W, changed: ["tools/pr-evals.cjs"], inputs }).run).toEqual(ALL);
    expect(pe.suitesFor({ workflow: W, changed: ["src/main/assignmentOpen.ts"], inputs }).run).toEqual(ALL);
  });
  it("a suite whose inputs couldn't be listed always runs", () => {
    const r = pe.suitesFor({ workflow: W, changed: ["src/main/classesAsk.ts"], inputs: { ...inputs, guide: null } });
    expect(r.run).toEqual(["classes", "guide"]);
    expect(r.why.guide).toMatch(/couldn't list/);
  });
  it("files outside the path map don't count: no bench, gate passes", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["README.md", "src/renderer/App.tsx"], inputs });
    expect(p).toMatchObject({ eval: "false", need: [], run: [] });
  });
  it("can't read the PR's files: every suite is needed (fails safe)", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: null, inputs });
    expect(p).toMatchObject({ eval: "true", need: ALL, run: ALL });
  });
  it("a run by hand without a PR runs everything", () => {
    expect(pe.plan({ workflow: W, event: "workflow_dispatch", prFiles: undefined, inputs })).toMatchObject({ eval: "true", need: ALL, run: ALL, mode: "full" });
  });
  it("single-suite workflows run their suite on any bench file", () => {
    expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["evals/worksheets.ts"], inputs: {} })).toMatchObject({ need: ["sweep"], run: ["sweep"] });
    expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["README.md"], inputs: {} })).toMatchObject({ eval: "false", run: [] });
  });
  it("every path map lists the gateway's cost code except the report-only student bench", () => {
    expect(pe.inMap(W, "src/main/evalSpendCap.ts")).toBe(true);
    expect(pe.inMap("sweep-eval", "tools/pr-evals.cjs")).toBe(true);
    expect(pe.inMap("student-eval", "evals/student/run.ts")).toBe(true);
    expect(pe.inMap(W, "evals/fixtures/x/y.html")).toBe(true);
    expect(pe.inMap(W, "evals/fixturesX")).toBe(false);
  });
});

describe("the PR slice on a push", () => {
  it("only the suites THIS push changed (and the PR changes)", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["src/main/classesAsk.ts", "src/main/docWork.ts"], pushFiles: ["src/main/docWork.ts"], inputs });
    expect(p).toMatchObject({ mode: "pr", need: ["doc", "classes"], run: ["doc"] });
  });
  it("a push that changes no bench input (docs, a fix elsewhere) runs no AI at all", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["src/main/classesAsk.ts", "docs/x.md"], pushFiles: ["docs/x.md"], inputs });
    expect(p.run).toEqual([]);
    expect(p.eval).toBe("true"); // the gate is still red: a full run is needed on this sha
  });
  it("merging main in: main's own files are not this PR's, so they don't start a slice", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["src/main/classesAsk.ts"], pushFiles: ["src/main/gateway.ts", "src/main/writing.ts"], inputs });
    expect(p.run).toEqual([]);
  });
  it("push files unknown (force push, compare failed): slice of every needed suite", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["src/main/classesAsk.ts"], pushFiles: null, inputs });
    expect(p.run).toEqual(["classes"]);
  });
  it("some other label added: nothing runs", () => {
    expect(pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "bug", prFiles: ["src/main/gateway.ts"], inputs }).run).toEqual([]);
  });
});

describe("the merge gate (tied to the PR's current head sha)", () => {
  const g = (o: Partial<Parameters<typeof pe.gate>[0]>) => pe.gate({ workflow: W, sha: SHA, prHead: SHA, evalOut: "true", need: ["classes"], checkRuns: [], ...o });
  it("green when every needed suite passed in full on this exact sha; untouched suites count as passed", () => {
    expect(g({ checkRuns: [run("bench (classes, full)")] }).ok).toBe(true);
  });
  it("a push after the full run: the new head has no full run, so it fails with a clear message", () => {
    const r = g({ sha: NEW, prHead: NEW, checkRuns: [] });
    expect(r.ok).toBe(false);
    expect(r.msg).toMatch(/Full evals not run for this sha \(bbbbbbb\).*add the 'full-evals' label/);
  });
  it("a run for an older sha can't pass the gate: the PR's head moved on", () => {
    const r = g({ prHead: NEW, checkRuns: [run("bench (classes, full)")] });
    expect(r.ok).toBe(false);
    expect(r.msg).toMatch(/PR's head is now bbbbbbb/);
  });
  it("only a green full run counts: not a slice, a partial run, a failure, another sha, or a check run another app made", () => {
    for (const bad of [run("bench (classes, PR slice)"), run("bench (classes, partial)"), run("bench (classes, full)", { conclusion: "failure" }), run("bench (classes, full)", { conclusion: null }), run("bench (classes, full)", { head_sha: NEW }), run("bench (classes, full)", { app: { slug: "some-bot" } })])
      expect(g({ checkRuns: [bad] }).ok).toBe(false);
  });
  it("fails safe when unsure: unknown changes, unreadable needs, no PR head, a bad sha", () => {
    expect(g({ evalOut: "" }).ok).toBe(false);
    expect(g({ need: null }).ok).toBe(false);
    expect(g({ prHead: null }).ok).toBe(false);
    expect(g({ sha: "abc" }).ok).toBe(false);
    expect(g({ workflow: "nope" }).ok).toBe(false);
  });
  it("passes when no bench code changed, or nothing is needed", () => {
    expect(g({ evalOut: "false" }).ok).toBe(true);
    expect(g({ need: [] }).ok).toBe(true);
  });
  it("sweep's gate looks for 'sweep (full)'; a run by hand without a PR skips the head check", () => {
    expect(pe.gate({ workflow: "sweep-eval", sha: SHA, prHead: SHA, evalOut: "true", need: ["sweep"], checkRuns: [run("sweep (full)")] }).ok).toBe(true);
    expect(pe.gate({ workflow: "sweep-eval", sha: SHA, prHead: null, evalOut: "true", need: ["sweep"], checkRuns: [run("sweep (full)")], hasPr: false }).ok).toBe(true);
  });
});

describe("dollar caps per bench job", () => {
  it("about $3 a full run, $0.50 a slice, more where the measured cost needs it", () => {
    expect(pe.capFor("classes", "full")).toBe(3);
    expect(pe.capFor("classes", "pr")).toBe(0.5);
    expect(pe.capFor("assignments", "pr")).toBe(1.5);
    expect(pe.capFor("student", "full")).toBe(4);
    expect(pe.capFor("anything", "unknown-mode")).toBe(3);
  });
  it("the end-of-job check adds every call (streamed too) and fails over the cap or with no cap", () => {
    const log = ['{"usd":0.2}', '{"usd":0.15,"stream":true}', "not json", '{"usd":"x"}', ""].join("\n");
    expect(cc.total(log)).toBeCloseTo(0.35, 6);
    expect(cc.check(log, "0.5").ok).toBe(true);
    expect(cc.check(log, "0.3")).toMatchObject({ ok: false });
    expect(cc.check(log, "0.3").line).toMatch(/OVER its \$0\.30 cap/);
    expect(cc.check(log, "").ok).toBe(false);
    expect(cc.check(log, "abc").ok).toBe(false);
    expect(cc.check("", "0.5").ok).toBe(true);
  });
});

describe("the daily spend guard (tools/daily-spend.cjs)", () => {
  const ds = require("../tools/daily-spend.cjs") as {
    expectedCost: (mode: string, suites: string[]) => number;
    artifactName: (usd: number, run: string | number, attempt: string | number, key: string) => string;
    costFromName: (n: string) => number | null;
    todayTotal: (a: { name: string; created_at: string }[], now?: number) => number;
    dailyCap: (env: Record<string, string | undefined>) => number;
    decide: (a: { total: number | null; mode: string; expected: number; cap: number }) => { ok: boolean; msg: string };
    nightlyBudget: (a: { total: number | null; suites: string[]; cap: number }) => { budget: string; msg: string };
    logTotal: (t: string) => number;
  };
  // 8pm Dec 2 in Chicago is 02:00 UTC on Dec 3
  const now = Date.parse("2026-12-03T02:00:00Z");
  it("a job's measured cost rides in its artifact name and reads back exactly", () => {
    const n = ds.artifactName(ds.logTotal('{"usd":0.27}\n{"usd":0.0315,"stream":true}\n'), 123, 1, "writing-classes");
    expect(n).toBe("ai-cost-301500u-123-1-writing-classes");
    expect(ds.costFromName(n)).toBeCloseTo(0.3015, 6);
    expect(ds.costFromName("router-eval")).toBeNull();
    expect(ds.artifactName(1, "1", "1", "a/b:c")).toBe("ai-cost-1000000u-1-1-a_b_c");
  });
  it("adds up only today's cost artifacts, by the Chicago calendar day", () => {
    const list = [
      { name: "ai-cost-2000000u-1-1-a", created_at: "2026-12-02T15:00:00Z" }, // Dec 2, 9am CT: today
      { name: "ai-cost-500000u-2-1-b", created_at: "2026-12-03T01:00:00Z" }, // Dec 2, 7pm CT: today
      { name: "ai-cost-9000000u-3-1-c", created_at: "2026-12-02T05:00:00Z" }, // Dec 1, 11pm CT: yesterday
      { name: "router-eval", created_at: "2026-12-02T15:00:00Z" },
    ];
    expect(ds.todayTotal(list, now)).toBeCloseTo(2.5, 6);
  });
  it("the cap is MILO_DAILY_MAX_USD, $10 by default; a bad value never means no cap", () => {
    expect(ds.dailyCap({ MILO_DAILY_MAX_USD: "10" })).toBe(10);
    expect(ds.dailyCap({ MILO_DAILY_MAX_USD: "4.5" })).toBe(4.5);
    for (const v of [undefined, "", "0", "-2", "lots"]) expect(ds.dailyCap({ MILO_DAILY_MAX_USD: v })).toBe(10);
  });
  it("blocks every new real-AI run once today's total reaches the cap, with a clear message", () => {
    for (const mode of ["full", "pr", "sample"]) {
      const d = ds.decide({ total: 10.01, mode, expected: 0.02, cap: 10 });
      expect(d.ok).toBe(false);
      expect(d.msg).toMatch(/Today's real-AI spend is \$10\.01, at or over the \$10\.00 daily cap \(MILO_DAILY_MAX_USD\)/);
    }
  });
  it("blocks a run whose expected cost would take today past the cap; lets it go when it fits", () => {
    expect(ds.decide({ total: 8, mode: "full", expected: 2.96, cap: 10 }).ok).toBe(false);
    expect(ds.decide({ total: 6, mode: "full", expected: 2.96, cap: 10 }).ok).toBe(true);
  });
  it("fails closed when today's spend can't be read: small runs only, never full", () => {
    expect(ds.decide({ total: null, mode: "pr", expected: 0.5, cap: 10 }).ok).toBe(true);
    expect(ds.decide({ total: null, mode: "sample", expected: 0.5, cap: 10 }).ok).toBe(true);
    expect(ds.decide({ total: null, mode: "full", expected: 0.1, cap: 10 })).toMatchObject({ ok: false });
    expect(ds.decide({ total: null, mode: "partial", expected: 0.1, cap: 10 }).ok).toBe(false);
  });
  it("expected costs: one full PR round of writing-eval about $3, a nightly of samples about $2", () => {
    const writing = ["writing", "doc", "classes", "assignments", "area", "guide"];
    expect(ds.expectedCost("full", writing)).toBeCloseTo(2.99, 2);
    const nightly = ["router", "preflight", "sweep", "writing", "doc", "classes", "assignments", "area", "guide", "student", "crowd"];
    expect(ds.expectedCost("sample", nightly)).toBeLessThan(2.5);
    expect(ds.expectedCost("full", ["unknown"])).toBe(1);
  });
  it("the nightly: full if it fits, samples if only they fit, else nothing; unreadable = samples", () => {
    const suites = ["sweep", "assignments", "student"];
    expect(ds.nightlyBudget({ total: 0, suites, cap: 10 }).budget).toBe("full");
    expect(ds.nightlyBudget({ total: 8, suites, cap: 10 }).budget).toBe("sample");
    expect(ds.nightlyBudget({ total: 9.9, suites, cap: 10 }).budget).toBe("blocked");
    expect(ds.nightlyBudget({ total: null, suites, cap: 10 }).budget).toBe("sample");
  });
});
