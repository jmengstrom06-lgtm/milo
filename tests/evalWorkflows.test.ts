// The PR bench workflows, read from the YAML so they can't drift from tools/pr-evals.cjs:
//   - a push runs at most the PR slice (only what that push changed), never the full suites, label or not
//   - the full suites run only when the "full-evals" label is ADDED, or by hand on the PR's branch
//   - the merge gates are green only after a full pass on the PR's CURRENT head sha (tools/pr-evals.cjs gate)
//   - every real-AI job has a dollar cap and fails over it
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const pe = require("../tools/pr-evals.cjs") as { SUITES: Record<string, string[]>; PATHS: Record<string, string[]>; FULL_NAME: Record<string, (s: string) => string> };
const wf = (f: string) => fs.readFileSync(path.join(__dirname, "../.github/workflows", f), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8")) as { scripts: Record<string, string> };
const MODE_SLICE = "${{ needs.changes.outputs.mode == 'pr' && 'pr' || '' }}";
const MODE_NAME = "${{ needs.changes.outputs.mode == 'pr' && 'PR slice' || needs.changes.outputs.mode }}";

describe("PR bench workflows", () => {
  for (const [f, id] of [["writing-eval.yml", "writing-eval"], ["sweep-eval.yml", "sweep-eval"], ["student-eval.yml", "student-eval"]] as const) {
    const y = wf(f);
    it(`${f}: the slice or the full suite comes only from the planner (tools/pr-evals.cjs), never from a label being ON`, () => {
      expect(y).toMatch(/types: \[opened, synchronize, reopened, labeled\]/);
      expect(y).toContain(`EVAL_SLICE: ${MODE_SLICE}`);
      expect(y).toContain(`node tools/pr-evals.cjs plan ${id} "$EVENT" "$ACTION" "$LABEL" "$PARTIAL" "$pr_files" "$push_files"`);
      // the old rule (label on = full on every push) is gone: a label being on decides nothing but taking it off
      const uses = y.split("\n").filter((l) => l.includes("contains(github.event.pull_request.labels.*.name, 'full-evals')"));
      expect(uses.every((l) => /^\s+if: github\.event_name == 'pull_request' && github\.event\.action == 'synchronize'/.test(l))).toBe(true);
      // a push's own files, only on a plain fast-forward
      expect(y).toContain('if [ "$cmp" = "ahead" ]; then');
      expect(y).toContain(".filename, (.previous_filename // empty)");
      expect(y).toContain(`${MODE_NAME})`);
      expect(y).toContain("if: needs.changes.outputs.run != '' && needs.changes.outputs.run != '[]'");
    });
    it(`${f}: a newer push cancels the older run (one run per PR); an unrelated label never cancels a real run`, () => {
      expect(y).toMatch(/cancel-in-progress: true/);
      expect(y).toContain("(github.event.action == 'labeled' && github.event.label.name != 'full-evals') && github.run_id || 'run'");
    });
    it(`${f}: every real-AI job has a dollar cap, enforced in the run and again at the end of the job`, () => {
      expect(y).toContain("MILO_COST_LOG: ${{ github.workspace }}/cost.jsonl");
      expect(y).toMatch(/echo "MILO_EVAL_MAX_USD=\$\(node tools\/pr-evals\.cjs cap '?[\w${}. ]+'? '\$\{\{ needs\.changes\.outputs\.mode \}\}'\)" >> "\$GITHUB_ENV"/);
      expect(y).toMatch(/- name: AI cost vs the cap\n\s+if: always\(\)\n\s+run: node tools\/cost-cap\.cjs cost\.jsonl "\$MILO_EVAL_MAX_USD"/);
    });
  }

  for (const [f, id, gateName] of [["writing-eval.yml", "writing-eval", "full evals passed"], ["sweep-eval.yml", "sweep-eval", "sweep passed in full"]] as const) {
    const y = wf(f);
    it(`${f}: the required gate "${gateName}" exists on every PR, keeps its name, and checks the PR's CURRENT head`, () => {
      // no paths filter: the gate must exist on every PR so it can be a required check
      expect(y).not.toMatch(/pull_request:[\s\S]*?\n\s+paths:/);
      expect(y).toMatch(new RegExp(`full-evals:\\n\\s+name: ${gateName}\\n\\s+needs: \\[changes, \\w+\\]\\n\\s+if: always\\(\\)`));
      expect(y).toContain('head=$(gh api "repos/${{ github.repository }}/pulls/$PR" --jq .head.sha) || head=""');
      expect(y).toContain(`node tools/pr-evals.cjs gate ${id} "$SHA" "$head" "$EVAL" "$NEED" "$RUNNER_TEMP/runs.jsonl" "$has_pr"`);
      expect(y).toContain("{name, conclusion, head_sha, app: {slug: .app.slug}}");
    });
    it(`${f}: a run by hand counts only on the PR's own branch, and benches test the exact head commit`, () => {
      expect(y).toContain('if [ "$EVENT" = "workflow_dispatch" ] && [ "$head" != "${{ github.sha }}" ]; then');
      expect(y).toContain("ref: ${{ needs.changes.outputs.sha }}");
      expect(y).toMatch(/pr:\n\s+description: "PR number/);
    });
    it(`${f}: the path map still covers every file it used to (nothing lost by moving it into the planner)`, () => {
      const old =
        id === "writing-eval"
          ? ["src/main/writing.ts", "src/main/docEdit.ts", "src/main/citations.ts", "src/main/discussions.ts", "src/main/reading.ts", "evals/run-writing.ts", "src/main/docAgent.ts", "src/main/docWork.ts", "evals/run-docwork.ts", "src/main/classData.ts", "src/main/classesAsk.ts", "evals/run-classes.ts", "src/main/assignmentWork.ts", "evals/run-assignments.ts", "src/main/assignmentSpec.ts", "src/main/assignmentWriter.ts", "src/main/assignmentOpen.ts", "src/main/brain.ts", "src/renderer/problemQueue.ts", "evals/run-area.ts", "evals/run-guide.ts", "src/main/sweepCore.ts", "evals/fixtures/", "evals/slice.ts", ".github/workflows/writing-eval.yml", "src/main/gateway.ts", "src/main/usage.ts"]
          : ["src/main/sweepCore.ts", "src/main/brain.ts", "evals/worksheets.ts", "evals/run-sweep.ts", "evals/hardSheets.ts", "evals/slice.ts", ".github/workflows/sweep-eval.yml", "src/main/gateway.ts", "src/main/usage.ts"];
      for (const p of old) expect(pe.PATHS[id]).toContain(p);
    });
  }

  it("writing-eval runs the planner's benches by the job name the gate looks for, and each bench has a script", () => {
    const y = wf("writing-eval.yml");
    expect(y).toContain("bench: ${{ fromJSON(needs.changes.outputs.run) }}");
    expect(y).toContain(`name: bench (\${{ matrix.bench }}, ${MODE_NAME})`);
    for (const b of pe.SUITES["writing-eval"]) {
      expect(pkg.scripts[`eval:${b}`]).toBeTruthy();
      expect(pe.FULL_NAME["writing-eval"](b)).toBe(`bench (${b}, full)`);
    }
    // a push takes the label off, so adding it again is the one way to start a full run
    expect(y).toContain('gh api -X DELETE "repos/${{ github.repository }}/issues/$PR/labels/full-evals"');
    // a run by hand that narrows the cases is "partial", never "full"
    expect(y).toContain("PARTIAL: ${{ github.event.inputs.only != '' || github.event.inputs.doc_only != '' || github.event.inputs.classes_only != '' }}");
  });
  it("sweep-eval's gate name matches its job name", () => {
    const y = wf("sweep-eval.yml");
    expect(y).toContain(`name: sweep (${MODE_NAME})`);
    expect(pe.FULL_NAME["sweep-eval"]("sweep")).toBe("sweep (full)");
    expect(y).toContain("PARTIAL: ${{ github.event.inputs.only != '' }}");
  });
  it("student-eval stays report-only with its paths filter, but its dollar cap can fail the job", () => {
    const y = wf("student-eval.yml");
    expect(y).toMatch(/pull_request:[\s\S]*?\n\s+paths:/);
    expect(y).toContain(`name: student (${MODE_NAME})`);
    expect(y.match(/continue-on-error: true/g)?.length).toBe(2);
    expect(y).not.toMatch(/- name: AI cost vs the cap\n\s+if: always\(\)\n\s+continue-on-error/);
  });
  it("the nightly never runs a PR slice: full, or a planned sample; every suite has a dollar cap", () => {
    const y = wf("nightly.yml");
    expect(y).not.toMatch(/EVAL_SLICE:\s*pr|EVAL_SLICE=pr/);
    expect(y).toContain('node tools/suite-plan.cjs "${{ matrix.suite }}"');
    expect(y).toMatch(/export EVAL_SLICE=sample EVAL_SEED/);
    expect(y).toContain('MILO_EVAL_MAX_USD=$(node tools/pr-evals.cjs cap "${{ matrix.suite }}" full)');
    expect(y).toContain("export MILO_EVAL_MAX_USD");
    expect(y).toContain('if [ -n "${MILO_EVAL_MAX_USD:-}" ]; then node tools/cost-cap.cjs "$MILO_COST_LOG" "$MILO_EVAL_MAX_USD" | tee -a run.log || CODE=1; fi');
  });
  it("the router eval on every push has a dollar cap", () => {
    expect(wf("checks.yml")).toMatch(/MILO_EVAL_MAX_USD: "0\.5"/);
  });
  it("the budget ($5 a day, $90 a month) guards every real-AI job, and every real-AI job records its cost for it", () => {
    for (const f of ["writing-eval.yml", "sweep-eval.yml", "student-eval.yml"]) {
      const y = wf(f);
      // once for the whole run (in the plan job), and again in each bench job (a re-run skips the plan job)
      expect(y).toContain(f === "student-eval.yml" ? `node tools/daily-spend.cjs check "\${{ steps.c.outputs.mode }}" '["student","crowd"]'` : `node tools/daily-spend.cjs check "\${{ steps.c.outputs.mode }}" '\${{ steps.c.outputs.run }}'`);
      expect(y).toMatch(/node tools\/daily-spend\.cjs check "\$\{\{ needs\.changes\.outputs\.mode \}\}" '\["[^']+"\]'/);
      expect(y.match(/MILO_DAILY_MAX_USD: "5"/g)?.length).toBe(2);
      expect(y.match(/MILO_MONTH_MAX_USD: "90"/g)?.length).toBe(2);
      // the per-job check is for re-runs (the first attempt was checked by the plan job)
      expect(y).toMatch(/- name: Daily real-AI budget\n\s+if: github\.run_attempt > 1\n/);
      expect(y).toContain("retention-days: 40");
      expect(y).toContain("node tools/daily-spend.cjs name cost.jsonl");
      expect(y).toContain("name: ${{ steps.costname.outputs.name }}");
      expect(y.match(/actions: read/g)?.length).toBeGreaterThanOrEqual(2);
    }
    for (const f of ["writing-eval.yml", "sweep-eval.yml"]) {
      // a plan job that failed (e.g. blocked by the budget) keeps the gate red
      expect(wf(f)).toContain('if [ "$CHANGES" != "success" ]; then');
    }
    const checks = wf("checks.yml");
    expect(checks.indexOf("node tools/daily-spend.cjs check pr '[\"router\"]'")).toBeGreaterThan(-1);
    expect(checks.indexOf("daily-spend.cjs check")).toBeLessThan(checks.indexOf("run: npm run eval\n"));
    expect(checks).toMatch(/MILO_DAILY_MAX_USD: "5"\n\s+MILO_MONTH_MAX_USD: "90"/);
    const pre = wf("preflight-eval.yml");
    expect(pre).toContain("node tools/daily-spend.cjs check full '[\"preflight\"]'");
    expect(pre).toContain("node tools/daily-spend.cjs name cost.jsonl");
    const nightly = wf("nightly.yml");
    expect(nightly).toContain("node tools/daily-spend.cjs nightly");
    expect(nightly).toMatch(/MILO_DAILY_MAX_USD: "5"\n\s+MILO_MONTH_MAX_USD: "90"/);
    // off nights pay for nothing; the budget never turns an off night into a paid one
    expect(nightly).toContain('if [ "$SUITE_MODE" = "off" ]; then');
    expect(nightly).toContain('if [ "$mode" != "off" ] && [ "$BUDGET" = "blocked" ]; then');
    expect(nightly).toContain('elif [ "$mode" = "full" ] && [ "$BUDGET" = "sample" ]; then');
    expect(nightly).toContain("BUDGET: ${{ needs.gate.outputs.budget || 'sample' }}");
    expect(nightly).toContain('if [ "$SUITE_MODE" = "blocked" ]; then');
    expect(nightly).toContain("'nightly-${{ matrix.suite }}')\" >> \"$GITHUB_OUTPUT\"");
  });
});
