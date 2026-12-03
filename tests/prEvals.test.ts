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

describe("the spend guards: $5 a day, $90 a month (tools/daily-spend.cjs)", () => {
  type Cap = { ok: boolean; msg: string };
  const ds = require("../tools/daily-spend.cjs") as {
    expectedCost: (mode: string, suites: string[]) => number;
    artifactName: (usd: number, run: string | number, attempt: string | number, key: string) => string;
    costFromName: (n: string) => number | null;
    todayTotal: (a: { name: string; created_at: string }[], now?: number) => number;
    monthTotal: (a: { name: string; created_at: string }[], now?: number) => number;
    totals: (list: { items: { name: string; created_at: string }[]; from: number } | null, now?: number) => { day: number | null; month: number | null };
    dailyCap: (env: Record<string, string | undefined>) => number;
    monthCap: (env: Record<string, string | undefined>) => number;
    decide: (a: { total: number | null; mode: string; expected: number; cap: number; period?: string }) => Cap;
    decideBoth: (a: { day: number | null; month: number | null; mode: string; expected: number; dayCap: number; monthCap: number }) => Cap;
    nightlyBudget: (a: { day: number | null; month: number | null; suites: string[]; dayCap: number; monthCap: number }) => { budget: string; msg: string };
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
  it("the caps are MILO_DAILY_MAX_USD ($5) and MILO_MONTH_MAX_USD ($90); a bad value never means no cap", () => {
    expect(ds.dailyCap({ MILO_DAILY_MAX_USD: "5" })).toBe(5);
    expect(ds.monthCap({ MILO_MONTH_MAX_USD: "90" })).toBe(90);
    for (const v of [undefined, "", "0", "-2", "lots"]) {
      expect(ds.dailyCap({ MILO_DAILY_MAX_USD: v })).toBe(5);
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
  it("the nightly prices tonight's actual plan: a Monday with one suite full after a failure fits under $5", () => {
    const monday = { router: "sample", preflight: "sample", sweep: "sample", writing: "sample", doc: "sample", classes: "sample", assignments: "full", area: "sample", guide: "sample", student: "sample", crowd: "sample" };
    const n = ds.nightlyBudget({ day: 0, month: 0, modes: monday, ...caps } as never);
    expect(n.budget).toBe("full");
    const sunday = Object.fromEntries(Object.keys(monday).map((s) => [s, "full"]));
    // a full Sunday ($5.64) doesn't fit under $5: samples instead
    expect(ds.nightlyBudget({ day: 0, month: 0, modes: sunday, ...caps } as never).budget).toBe("sample");
    const off = Object.fromEntries(Object.keys(monday).map((s) => [s, "off"]));
    expect(ds.nightlyBudget({ day: 0, month: 0, modes: off, ...caps } as never).budget).toBe("full");
  });
  it("the nightly: full if it fits, samples if only they fit, else nothing; unreadable = samples", () => {
    const suites = ["sweep", "assignments", "student"];
    expect(ds.nightlyBudget({ day: 0, month: 0, suites, ...caps }).budget).toBe("full");
    expect(ds.nightlyBudget({ day: 3, month: 0, suites, ...caps }).budget).toBe("sample");
    expect(ds.nightlyBudget({ day: 0, month: 89.5, suites, ...caps }).budget).toBe("blocked");
    expect(ds.nightlyBudget({ day: null, month: 0, suites, ...caps }).budget).toBe("sample");
  });
});
