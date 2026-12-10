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
  plan: (a: { workflow: string; event: string; action?: string; label?: string; partial?: boolean; prFiles: string[] | null | undefined; pushFiles?: string[] | null; inputs: Record<string, string[] | null>; greenFull?: string[] }) => Plan;
  gate: (a: { workflow: string; sha: string; eventSha: string; prHead: string | null; evalOut: string; need: string[] | null; checkRuns: Run[]; hasPr?: boolean }) => { ok: boolean; msg: string };
  inputsOf: (suite: string) => string[] | null;
  GLOBAL: string[];
  NIGHTLY_ONLY: string[];
  greenSuites: (a: { workflow: string; sha: string; checkRuns: Run[] }) => string[];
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
  it("files no bench reads (in no path map, no suite's inputs, not global) don't count: no bench, gate passes", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "opened", prFiles: ["README.md", "src/renderer/App.tsx"], inputs });
    expect(p).toMatchObject({ eval: "false", need: [], run: [] });
    expect(p.why).toContain("needs none: no bench code changed");
  });
  it("a file in a suite's import graph counts even when the path map doesn't list it", () => {
    const withVerify = { ...inputs, doc: [...inputs.doc!, "src/main/verify.ts"] };
    expect(pe.inMap(W, "src/main/verify.ts")).toBe(false);
    expect(pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["src/main/verify.ts"], inputs: withVerify })).toMatchObject({ eval: "true", need: ["doc"] });
  });
  it("package.json, the lockfile, vitest.config and tsconfig count, for every suite", () => {
    for (const f of ["package.json", "package-lock.json", "vitest.config.ts", "tsconfig.json"]) {
      expect(pe.GLOBAL).toContain(f);
      expect(pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: [f], inputs })).toMatchObject({ eval: "true", need: ALL });
      expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: [f], inputs: { sweep: ["evals/run-sweep.ts"] } })).toMatchObject({ eval: "true", need: ["sweep"] });
    }
  });
  it("if any suite's inputs are unknown, every changed file counts (fails safe)", () => {
    expect(pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["README.md"], inputs: { ...inputs, area: null } }).eval).toBe("true");
    expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["README.md"], inputs: { sweep: null } }).need).toEqual(["sweep"]);
  });
  it("can't read the PR's files: every suite is needed (fails safe)", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: null, inputs });
    expect(p).toMatchObject({ eval: "true", need: ALL, run: ALL });
  });
  it("a run by hand without a PR runs everything", () => {
    expect(pe.plan({ workflow: W, event: "workflow_dispatch", prFiles: undefined, inputs })).toMatchObject({ eval: "true", need: ALL, run: ALL, mode: "full" });
  });
  it("single-suite workflows run their suite on any bench file", () => {
    const sw = { sweep: ["evals/run-sweep.ts", "evals/fixtures/a.html"] };
    expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["evals/worksheets.ts"], inputs: sw })).toMatchObject({ need: ["sweep"], run: ["sweep"] });
    expect(pe.plan({ workflow: "sweep-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["README.md"], inputs: sw })).toMatchObject({ eval: "false", run: [] });
    expect(pe.inMap("sweep-eval", "evals/fixtures/new-sheet.html")).toBe(true);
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
  it("push files unknown (force push, compare failed): no slice; the gate still needs the full run", () => {
    const p = pe.plan({ workflow: W, event: "pull_request", action: "synchronize", prFiles: ["src/main/classesAsk.ts"], pushFiles: null, inputs });
    expect(p.run).toEqual([]);
    expect(p.need).toEqual(["classes"]);
    expect(p.why.join(" ")).toMatch(/no slice. The gate still needs a full run/);
  });
  it("a PR just opened: a slice of what it changes", () => {
    expect(pe.plan({ workflow: W, event: "pull_request", action: "opened", prFiles: ["src/main/classesAsk.ts"], inputs }).run).toEqual(["classes"]);
  });
  it("some other label added: nothing runs", () => {
    expect(pe.plan({ workflow: W, event: "pull_request", action: "labeled", label: "bug", prFiles: ["src/main/gateway.ts"], inputs }).run).toEqual([]);
  });
});

describe("the merge gate (tied to the PR's current head sha)", () => {
  const g = (o: Partial<Parameters<typeof pe.gate>[0]>) => pe.gate({ workflow: W, sha: SHA, eventSha: o.sha ?? SHA, prHead: SHA, evalOut: "true", need: ["classes"], checkRuns: [], ...o });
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
    expect(g({ sha: "abc", eventSha: "abc" }).ok).toBe(false);
    expect(g({ workflow: "nope" }).ok).toBe(false);
  });
  it("passes when no bench code changed, or nothing is needed", () => {
    expect(g({ evalOut: "false" }).ok).toBe(true);
    expect(g({ need: [] }).ok).toBe(true);
  });
  it("sweep's gate looks for 'sweep (full)'; a run by hand without a PR skips the head check", () => {
    expect(pe.gate({ workflow: "sweep-eval", sha: SHA, eventSha: SHA, prHead: SHA, evalOut: "true", need: ["sweep"], checkRuns: [run("sweep (full)")] }).ok).toBe(true);
    expect(pe.gate({ workflow: "sweep-eval", sha: SHA, eventSha: SHA, prHead: null, evalOut: "true", need: ["sweep"], checkRuns: [run("sweep (full)")], hasPr: false }).ok).toBe(true);
  });
  it("the plan must be for the commit the event is about, before anything else is looked at", () => {
    const r = g({ sha: SHA, eventSha: NEW, prHead: SHA, checkRuns: [run("bench (classes, full)")] });
    expect(r.ok).toBe(false);
    expect(r.msg).toMatch(/plan is for aaaaaaa but this run is for bbbbbbb/);
    // even "nothing to gate" needs the right commit
    expect(g({ sha: SHA, eventSha: NEW, evalOut: "false" }).ok).toBe(false);
    expect(g({ sha: "", eventSha: "", evalOut: "false" }).ok).toBe(false);
  });
});

describe("a full run can finish over two days (suites already green on this sha aren't re-run)", () => {
  const labeled = { workflow: W, event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["src/main/gateway.ts"], inputs };
  it("only the missing suites run; the gate still needs every one green on the sha", () => {
    // day 1: five benches passed in full, assignments was blocked by the budget
    const day1 = ["writing", "doc", "classes", "area", "guide"].map((b) => run(`bench (${b}, full)`));
    const green = pe.greenSuites({ workflow: W, sha: SHA, checkRuns: day1 });
    expect(green).toEqual(["writing", "doc", "classes", "area", "guide"]);
    const p = pe.plan({ ...labeled, greenFull: green });
    expect(p.need).toEqual(ALL);
    expect(p.run).toEqual(["assignments"]);
    expect(p.why.join("\n")).toMatch(/already passed in full on this commit, not run again: writing, doc, classes, area, guide/);
    // the gate: red until assignments is green too, then green
    expect(pe.gate({ workflow: W, sha: SHA, eventSha: SHA, prHead: SHA, evalOut: "true", need: p.need, checkRuns: day1 }).ok).toBe(false);
    expect(pe.gate({ workflow: W, sha: SHA, eventSha: SHA, prHead: SHA, evalOut: "true", need: p.need, checkRuns: [...day1, run("bench (assignments, full)")] }).ok).toBe(true);
  });
  it("only green full runs by GitHub Actions on THIS sha count; slices, failures, other commits and other apps don't", () => {
    const bad = [run("bench (classes, PR slice)"), run("bench (doc, full)", { conclusion: "failure" }), run("bench (area, full)", { head_sha: NEW }), run("bench (guide, full)", { app: { slug: "some-bot" } }), run("bench (writing, partial)")];
    expect(pe.greenSuites({ workflow: W, sha: SHA, checkRuns: bad })).toEqual([]);
    expect(pe.greenSuites({ workflow: "sweep-eval", sha: SHA, checkRuns: [run("sweep (full)")] })).toEqual(["sweep"]);
    expect(pe.greenSuites({ workflow: W, sha: "", checkRuns: [run("bench (doc, full)")] })).toEqual([]);
  });
  it("a slice or a partial run by hand never skips anything", () => {
    expect(pe.plan({ ...labeled, action: "opened", label: "", greenFull: ALL }).run).toEqual(ALL);
    expect(pe.plan({ ...labeled, event: "workflow_dispatch", partial: true, greenFull: ALL }).run).toEqual(ALL);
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

describe("the spend guards: $5 a day, $90 a month (tools/daily-spend.cjs)", () => {
  type Cap = { ok: boolean; msg: string };
  const ds = require("../tools/daily-spend.cjs") as {
    expectedCost: (mode: string, suites: string[]) => number;
    artifactName: (usd: number, run: string | number, attempt: string | number, key: string) => string;
    costFromName: (n: string) => number | null;
    todayTotal: (a: { name: string; created_at: string }[], now?: number) => number;
    monthTotal: (a: { name: string; created_at: string }[], now?: number) => number;
    totals: (list: { items: { name: string; created_at: string }[]; from: number } | null, now?: number) => { day: number | null; month: number | null };
    dailyCap: (env: Record<string, string | undefined>, now?: number) => number;
    DAY_RAISES: Record<string, number>;
    monthCap: (env: Record<string, string | undefined>) => number;
    decide: (a: { total: number | null; mode: string; expected: number; cap: number; period?: string }) => Cap;
    decideBoth: (a: { day: number | null; month: number | null; mode: string; expected: number; dayCap: number; monthCap: number }) => Cap;
    nightlyPlan: (a: { day: number | null; month: number | null; plan: Record<string, { mode: string; kind?: string; lastFull?: string; why: string }>; dayCap: number; monthCap: number }) => { modes: Record<string, string>; whys: Record<string, string>; msg: string };
    chicagoDay: (t: number | string) => string;
    logTotal: (t: string) => number;
  };
  // 8pm Dec 2 in Chicago is 02:00 UTC on Dec 3
  const now = Date.parse("2026-12-03T02:00:00Z");
  const caps = { dayCap: 5, monthCap: 90 };
  it("a job's measured cost rides in its artifact name and reads back exactly", () => {
    const n = ds.artifactName(ds.logTotal('{"usd":0.27}\n{"usd":0.0315,"stream":true}\n'), 123, 1, "writing-classes");
    expect(n).toBe("ai-cost-301500u-123-1-writing-classes");
    expect(ds.costFromName(n)).toBeCloseTo(0.3015, 6);
    expect(ds.costFromName("router-eval")).toBeNull();
    expect(ds.artifactName(1, "1", "1", "a/b:c")).toBe("ai-cost-1000000u-1-1-a_b_c");
  });
  const list = [
    { name: "ai-cost-2000000u-1-1-a", created_at: "2026-12-02T15:00:00Z" }, // Dec 2, 9am CT: today
    { name: "ai-cost-500000u-2-1-b", created_at: "2026-12-03T01:00:00Z" }, // Dec 2, 7pm CT: today
    { name: "ai-cost-9000000u-3-1-c", created_at: "2026-12-02T05:00:00Z" }, // Dec 1, 11pm CT: this month
    { name: "ai-cost-7000000u-4-1-d", created_at: "2026-12-01T03:00:00Z" }, // Nov 30, 9pm CT: last month
    { name: "router-eval", created_at: "2026-12-02T15:00:00Z" },
  ];
  it("adds up today's and this month's cost artifacts by the Chicago calendar", () => {
    expect(ds.todayTotal(list, now)).toBeCloseTo(2.5, 6);
    expect(ds.monthTotal(list, now)).toBeCloseTo(11.5, 6);
  });
  it("a listing that stopped short (API error, too many pages) can't vouch for the month, or the day", () => {
    expect(ds.totals({ items: list, from: -Infinity }, now)).toEqual({ day: expect.closeTo(2.5, 6), month: expect.closeTo(11.5, 6) });
    // got back to Dec 2 morning: today is known (with its margin? no: the margin needs Dec 1), the month isn't
    const partial = ds.totals({ items: list, from: Date.parse("2026-12-01T00:00:00Z") }, now);
    expect(partial.month).toBeNull();
    expect(partial.day).toBeCloseTo(2.5, 6);
    expect(ds.totals({ items: list, from: Date.parse("2026-12-02T20:00:00Z") }, now)).toEqual({ day: null, month: null });
    expect(ds.totals(null, now)).toEqual({ day: null, month: null });
  });
  it("a one-day raise Jake approved holds for that Chicago day only, then the cap is back by itself", () => {
    expect(ds.DAY_RAISES).toEqual({ "2026-12-10": 30 });
    const env = { MILO_DAILY_MAX_USD: "8" };
    expect(ds.dailyCap(env, Date.parse("2026-12-10T06:00:00Z"))).toBe(30); // 00:00 Dec 10 Chicago
    expect(ds.dailyCap(env, Date.parse("2026-12-11T05:59:00Z"))).toBe(30); // 23:59 Dec 10 Chicago
    expect(ds.dailyCap(env, Date.parse("2026-12-11T06:00:00Z"))).toBe(8); // midnight: back to $8
    expect(ds.dailyCap(env, Date.parse("2026-12-10T05:59:00Z"))).toBe(8); // (Dec 9 Chicago)
    expect(ds.dailyCap({ MILO_DAILY_MAX_USD: "50" }, Date.parse("2026-12-10T18:00:00Z"))).toBe(50); // never lowers a higher cap
  });
  it("the caps are MILO_DAILY_MAX_USD ($5) and MILO_MONTH_MAX_USD ($90); a bad value never means no cap", () => {
    const plain = Date.parse("2026-01-15T18:00:00Z"); // (a day with no one-day raise)
    expect(ds.dailyCap({ MILO_DAILY_MAX_USD: "5" }, plain)).toBe(5);
    expect(ds.monthCap({ MILO_MONTH_MAX_USD: "90" })).toBe(90);
    for (const v of [undefined, "", "0", "-2", "lots"]) {
      expect(ds.dailyCap({ MILO_DAILY_MAX_USD: v }, plain)).toBe(5);
      expect(ds.monthCap({ MILO_MONTH_MAX_USD: v })).toBe(90);
    }
  });
  it("blocks every new real-AI run once today's total reaches $5, with a clear message", () => {
    for (const mode of ["full", "pr", "sample"]) {
      const d = ds.decideBoth({ day: 5.01, month: 10, mode, expected: 0.02, ...caps });
      expect(d.ok).toBe(false);
      expect(d.msg).toMatch(/Today's real-AI spend is \$5\.01, at or over the \$5\.00 daily cap \(MILO_DAILY_MAX_USD\)/);
    }
  });
  it("blocks every new real-AI run once this month's total reaches $90, with a clear message", () => {
    for (const mode of ["full", "pr", "sample"]) {
      const d = ds.decideBoth({ day: 0, month: 90, mode, expected: 0.02, ...caps });
      expect(d.ok).toBe(false);
      expect(d.msg).toMatch(/This month's real-AI spend is \$90\.00, at or over the \$90\.00 monthly cap \(MILO_MONTH_MAX_USD\)/);
    }
  });
  it("blocks a run whose expected cost would pass either cap; lets it go when it fits both", () => {
    expect(ds.decideBoth({ day: 2.5, month: 10, mode: "full", expected: 2.99, ...caps }).ok).toBe(false);
    expect(ds.decideBoth({ day: 0, month: 88, mode: "full", expected: 2.99, ...caps }).msg).toMatch(/would pass the \$90\.00 monthly cap/);
    expect(ds.decideBoth({ day: 1, month: 50, mode: "full", expected: 2.99, ...caps }).ok).toBe(true);
  });
  it("fails closed when either total can't be read: small runs only, never full", () => {
    for (const t of [{ day: null, month: 1 }, { day: 1, month: null }, { day: null, month: null }]) {
      expect(ds.decideBoth({ ...t, mode: "pr", expected: 0.5, ...caps }).ok).toBe(true);
      expect(ds.decideBoth({ ...t, mode: "sample", expected: 0.5, ...caps }).ok).toBe(true);
      expect(ds.decideBoth({ ...t, mode: "full", expected: 0.1, ...caps }).ok).toBe(false);
      expect(ds.decideBoth({ ...t, mode: "partial", expected: 0.1, ...caps }).ok).toBe(false);
    }
    // but a known total over a cap still blocks the small run
    expect(ds.decideBoth({ day: null, month: 95, mode: "pr", expected: 0.5, ...caps }).ok).toBe(false);
  });
  it("expected costs: one full PR round of writing-eval about $3, a sample night about $2, a full night about $5.64", () => {
    const writing = ["writing", "doc", "classes", "assignments", "area", "guide"];
    expect(ds.expectedCost("full", writing)).toBeCloseTo(2.99, 2);
    const nightly = ["router", "preflight", "sweep", "writing", "doc", "classes", "assignments", "area", "guide", "student", "crowd"];
    expect(ds.expectedCost("full", nightly)).toBeCloseTo(5.64, 2);
    expect(ds.expectedCost("sample", nightly)).toBeCloseTo(1.97, 2);
    // student-eval's job: the fixed scenarios and the crowd
    expect(ds.expectedCost("full", ["student", "crowd"])).toBeCloseTo(1.75, 2);
    expect(ds.expectedCost("full", ["unknown"])).toBe(1);
  });
  const ALLN = ["router", "preflight", "sweep", "writing", "doc", "classes", "assignments", "area", "guide", "student", "crowd"];
  const planOf = (mode: string, extra: Record<string, Partial<{ mode: string; kind: string; lastFull: string }>> = {}) =>
    Object.fromEntries(ALLN.map((s) => [s, { mode, kind: mode === "full" ? "weekly" : undefined, lastFull: "2026-12-01", why: `${mode} by the schedule`, ...extra[s] }]));
  it("Sunday: as many suites full as fit under $5, the oldest full run first; the rest are samples and say so", () => {
    const n = ds.nightlyPlan({ day: 0, month: 0, plan: planOf("full", { sweep: { lastFull: "2026-11-01" }, student: { lastFull: "" } }), ...caps });
    // never run before / oldest first: student and sweep get their full runs
    expect(n.modes.student).toBe("full");
    expect(n.modes.sweep).toBe("full");
    const full = ALLN.filter((s) => n.modes[s] === "full");
    const cost = ds.expectedCost("full", full) + ds.expectedCost("sample", ALLN.filter((s) => n.modes[s] === "sample"));
    expect(cost).toBeLessThanOrEqual(5);
    expect(full.length).toBeGreaterThanOrEqual(8);
    const down = ALLN.filter((s) => n.modes[s] === "sample");
    expect(down.length).toBeGreaterThan(0);
    for (const s of down) expect(n.whys[s]).toMatch(/DOWNGRADED to a sample: a full run doesn't fit the budget tonight/);
    expect(n.msg).toMatch(/DOWNGRADED to samples \(budget\)/);
  });
  it("a suite left out this Sunday is first in line next Sunday (rotation)", () => {
    const first = ds.nightlyPlan({ day: 0, month: 0, plan: planOf("full"), ...caps });
    const left = ALLN.filter((s) => first.modes[s] === "sample");
    const next = planOf("full", Object.fromEntries(ALLN.map((s) => [s, { lastFull: left.includes(s) ? "2026-12-01" : "2026-12-06" }])));
    const second = ds.nightlyPlan({ day: 0, month: 0, plan: next, ...caps });
    for (const s of left) expect(second.modes[s]).toBe("full");
  });
  it("after a failure, that suite's full run comes first", () => {
    const plan = planOf("sample", { assignments: { mode: "full", kind: "failure" } });
    expect(ds.nightlyPlan({ day: 0, month: 0, plan, ...caps }).modes.assignments).toBe("full");
    // but never past the cap: with $2.50 already spent today, samples fit ($4.47) and the full run doesn't
    const n = ds.nightlyPlan({ day: 2.5, month: 0, plan, ...caps });
    expect(n.modes.assignments).toBe("sample");
  });
  it("a forced full run says clearly what was downgraded", () => {
    const n = ds.nightlyPlan({ day: 0, month: 0, plan: planOf("full", Object.fromEntries(ALLN.map((s) => [s, { kind: "forced" }]))), ...caps });
    expect(n.msg).toMatch(/A full run of everything was asked for, but DOWNGRADED to samples \(budget\): /);
  });
  it("off nights pay nothing; no room even for samples: every paid suite is blocked; unknown totals: samples only", () => {
    const off = ds.nightlyPlan({ day: 5, month: 90, plan: planOf("off"), ...caps });
    expect(Object.values(off.modes).every((m) => m === "off")).toBe(true);
    const blocked = ds.nightlyPlan({ day: 4.5, month: 0, plan: planOf("sample"), ...caps });
    expect(Object.values(blocked.modes).every((m) => m === "blocked")).toBe(true);
    expect(blocked.whys.router).toMatch(/blocked by the budget/);
    const unknown = ds.nightlyPlan({ day: null, month: 0, plan: planOf("full"), ...caps });
    expect(Object.values(unknown.modes).every((m) => m === "sample")).toBe(true);
  });
  type J = { name: string; status: string };
  type R = { id: number; name: string; event: string; labels?: string[] | null; jobs: J[] };
  const dsx = ds as unknown as {
    jobCost: (wf: string, name: string) => number;
    runReserve: (run: R, now?: number) => number;
    worstCase: (run: R, now?: number) => number;
    inflightCost: (runs: R[], current?: string | number, now?: number) => number;
    withReserve: (t: { day: number | null; month: number | null }, r: number | null) => { day: number | null; month: number | null };
    FREE_JOBS: Record<string, string[]>;
  };
  const plan = (status: string): J => ({ name: "eval paths changed", status });
  it("a queued or running job is priced from its name; only the listed free jobs cost $0, unknown names at least $1", () => {
    expect(dsx.jobCost("writing-eval", "bench (assignments, PR slice)")).toBeCloseTo(1.13, 6);
    expect(dsx.jobCost("writing-eval", "bench (assignments, full)")).toBeCloseTo(1.62, 6);
    expect(dsx.jobCost("sweep-eval", "sweep (full)")).toBeCloseTo(0.78, 6);
    expect(dsx.jobCost("student-eval", "student (PR slice)")).toBeCloseTo(1.0, 6);
    expect(dsx.jobCost("nightly", "assignments")).toBeCloseTo(1.62, 6); // mode not in the name: priced full
    expect(dsx.jobCost("checks", "checks")).toBeCloseTo(0.02, 6);
    // the free list
    for (const [wf, names] of [["writing-eval", ["eval paths changed", "full evals passed", "full-evals label off after a push"]], ["sweep-eval", ["eval paths changed", "sweep passed in full"]], ["nightly", ["gate", "unit", "mac-build", "report", "on-device / universal-build"]], ["checks", ["workflows", "build-mac"]]] as const)
      for (const n of names) expect(dsx.jobCost(wf, n), `${wf} ${n}`).toBe(0);
    // renamed or new jobs are never free
    for (const [wf, n] of [["sweep-eval", "sweep (whatever)"], ["nightly", "newsuite"], ["checks", "x"], ["writing-eval", "bench (newbench, PR slice)"], ["student-eval", "student-v2 (full)"], ["preflight-eval", "preflight-v2"], ["writing-eval", "bench (${{ matrix.bench }}, ${{ x }})"]] as const)
      expect(dsx.jobCost(wf, n), `${wf} ${n}`).toBeGreaterThanOrEqual(1);
  });
  it("a run whose paid jobs don't exist yet reserves its workflow's worst case", () => {
    const sun = Date.parse("2026-12-06T08:13:00Z"), tue = Date.parse("2026-12-08T08:13:00Z");
    // still queued (no jobs), or planning: a push = the slice price, a labeled PR or a run by hand = the full price
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: [], jobs: [] })).toBeCloseTo(1.74, 6);
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("in_progress")] })).toBeCloseTo(1.74, 6);
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: ["full-evals"], jobs: [plan("in_progress")] })).toBeCloseTo(2.99, 6);
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: null, jobs: [] })).toBeCloseTo(2.99, 6); // labels unknown: full
    expect(dsx.runReserve({ id: 1, name: "sweep-eval", event: "workflow_dispatch", jobs: [] })).toBeCloseTo(0.78, 6);
    expect(dsx.runReserve({ id: 1, name: "student-eval", event: "pull_request", labels: [], jobs: [] })).toBeCloseTo(1.0, 6);
    // planned, but its paid jobs aren't listed yet: still the worst case
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("completed"), { name: "full evals passed", status: "queued" }] })).toBeCloseTo(1.74, 6);
    // planned and running: what its jobs say
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("completed"), { name: "bench (doc, PR slice)", status: "in_progress" }, { name: "bench (classes, PR slice)", status: "completed" }] })).toBeCloseTo(0.2, 6);
    // planned nothing: its bench job was skipped under the unfilled name
    expect(dsx.runReserve({ id: 1, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("completed"), { name: "bench (${{ matrix.bench }}, ${{ x }})", status: "completed" }, { name: "full evals passed", status: "in_progress" }] })).toBe(0);
    // the nightly: before its gate is done, the most tonight can ask for; nothing on a scheduled off night
    const nightly = (event: string, jobs: J[] = []): R => ({ id: 9, name: "nightly", event, jobs });
    expect(dsx.runReserve(nightly("schedule", [{ name: "gate", status: "in_progress" }]), sun)).toBeCloseTo(5.64, 2);
    expect(dsx.runReserve(nightly("schedule"), tue)).toBe(0);
    expect(dsx.runReserve(nightly("workflow_dispatch"), tue)).toBeCloseTo(5.64, 2); // by hand: may be "full"
    expect(dsx.runReserve(nightly("schedule", [{ name: "gate", status: "completed" }, { name: "assignments", status: "in_progress" }, { name: "unit", status: "in_progress" }]), sun)).toBeCloseTo(1.62, 6);
  });
  it("two pushes a minute apart: the second sees the first's runs and can't spend the same headroom", () => {
    // push 1 (one minute ago): its writing-eval run is still planning, its sweep slice is running, $1.30 recorded today
    const push1 = [
      { id: 11, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("in_progress")] },
      { id: 12, name: "sweep-eval", event: "pull_request", labels: [], jobs: [plan("completed"), { name: "sweep (PR slice)", status: "in_progress" }] },
      { id: 13, name: "security", event: "pull_request", jobs: [{ name: "codeql", status: "in_progress" }] },
    ];
    // push 2's writing-eval plan job asks (its own run, 21, is left out)
    const mine = { id: 21, name: "writing-eval", event: "pull_request", labels: [], jobs: [plan("in_progress")] };
    const reserve = dsx.inflightCost([...push1, mine], 21);
    expect(reserve).toBeCloseTo(1.74 + 0.39, 6);
    const totals = dsx.withReserve({ day: 1.3, month: 1.3 }, reserve);
    // push 2's slices (about $1.74): they fit without the reserve, not with it
    expect(ds.decideBoth({ day: 1.3, month: 1.3, mode: "pr", expected: 1.74, ...caps }).ok).toBe(true);
    expect(ds.decideBoth({ ...totals, mode: "pr", expected: 1.74, ...caps })).toMatchObject({ ok: false, msg: expect.stringMatching(/would pass the \$5\.00 daily cap/) });
  });
  it("if the runs still going can't be listed, the totals are unreadable (no full run)", () => {
    const dsx = ds as unknown as { withReserve: (t: { day: number | null; month: number | null }, r: number | null) => { day: number | null; month: number | null } };
    expect(dsx.withReserve({ day: 1, month: 2 }, null)).toEqual({ day: null, month: null });
    expect(ds.decideBoth({ ...dsx.withReserve({ day: 1, month: 2 }, null), mode: "full", expected: 0.1, ...caps }).ok).toBe(false);
    expect(dsx.withReserve({ day: 1, month: 2 }, 0)).toEqual({ day: 1, month: 2 });
  });
  it("a date that doesn't come out as YYYY-MM-DD makes the totals unreadable (no full run)", () => {
    expect(ds.chicagoDay(Date.parse("2026-12-03T02:00:00Z"))).toBe("2026-12-02");
    expect(() => ds.chicagoDay("not a date")).toThrow(/unexpected Chicago date/);
    expect(ds.totals({ items: [{ name: "ai-cost-1u-1-1-a", created_at: "garbage" }], from: -Infinity }, now)).toEqual({ day: null, month: null });
  });
});

describe("the planner covers every file each bench reads (real import graphs)", () => {
  // computed once: esbuild walks each bench's imports, exactly as the PR plan job does
  const real: Record<string, string[] | null> = {};
  for (const wf of Object.keys(pe.SUITES)) for (const suite of pe.SUITES[wf]) real[suite] = pe.inputsOf(suite);
  for (const wf of Object.keys(pe.SUITES)) {
    it(`${wf}: changing any file in a suite's inputs needs that suite`, () => {
      const inputs = Object.fromEntries(pe.SUITES[wf].map((s) => [s, real[s]]));
      for (const suite of pe.SUITES[wf]) {
        expect(real[suite]?.length).toBeGreaterThan(5);
        for (const f of real[suite]!) expect(pe.suitesFor({ workflow: wf, changed: [f], inputs }).run, `${wf} ${f}`).toContain(suite);
      }
    });
  }
  it("nightly-only files are not PR inputs: editing nightly.yml needs no PR eval", () => {
    expect(pe.NIGHTLY_ONLY).toContain(".github/workflows/nightly.yml");
    for (const s of Object.keys(real)) expect(real[s]).not.toContain(".github/workflows/nightly.yml");
    // but real source and the extension's page code stay in
    expect(real.student).toContain("extension/background.js");
    for (const wf of Object.keys(pe.SUITES)) {
      const inputs = Object.fromEntries(pe.SUITES[wf].map((s) => [s, real[s]]));
      expect(pe.plan({ workflow: wf, event: "pull_request", action: "labeled", label: "full-evals", prFiles: [".github/workflows/nightly.yml"], inputs }).eval).toBe("false");
    }
  });
  it("the review's example: src/main/verify.ts and the lockfile need the writing benches", () => {
    const inputs = Object.fromEntries(pe.SUITES["writing-eval"].map((s) => [s, real[s]]));
    const p = pe.plan({ workflow: "writing-eval", event: "pull_request", action: "labeled", label: "full-evals", prFiles: ["src/main/verify.ts", "package-lock.json"], inputs });
    expect(p.eval).toBe("true");
    expect(p.need.length).toBeGreaterThan(0);
  });
});
