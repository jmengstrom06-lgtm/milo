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
