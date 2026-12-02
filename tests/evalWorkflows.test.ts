// The PR bench workflows: a PR slice on each push, the full suite with the "full-evals" label, and a merge
// gate that only goes green after a full pass on the exact commit. Read from the YAML so they can't drift.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const wf = (f: string) => fs.readFileSync(path.join(__dirname, "../.github/workflows", f), "utf8");
const SLICE_EXPR = "(github.event_name == 'pull_request' && !contains(github.event.pull_request.labels.*.name, 'full-evals'))";

describe("PR bench workflows", () => {
  for (const f of ["writing-eval.yml", "sweep-eval.yml", "student-eval.yml"]) {
    const y = wf(f);
    it(`${f}: a push runs the PR slice, the full-evals label (or a run by hand) runs everything`, () => {
      expect(y).toContain(`EVAL_SLICE: \${{ ${SLICE_EXPR} && 'pr' || '' }}`);
      expect(y).toMatch(/types: \[opened, synchronize, reopened, labeled\]/);
      if (f === "student-eval.yml") {
        // report-only (gates nothing): keeps its paths filter
        expect(y).toContain("if: github.event.action != 'labeled' || github.event.label.name == 'full-evals'");
      } else {
        expect(y).toContain("if: needs.changes.outputs.eval == 'true' && (github.event.action != 'labeled' || github.event.label.name == 'full-evals')");
        // the gate exists on every PR (no paths filter) so it can be a required check, and fails safe if unsure
        expect(y).not.toMatch(/pull_request:[\s\S]*?\n\s+paths:/);
        expect(y).toContain('if [ "$EVAL" = "false" ]; then');
        expect(y).toContain('if [ "$EVAL" != "true" ]; then echo "::error::Could not tell which files changed; failing safe."; exit 1; fi');
        expect(y).toMatch(/"src\/main\/gateway\.ts"/);
        // a renamed bench file counts by its old name too
        expect(y).toContain(".filename, (.previous_filename // empty)");
      }
      expect(y).toContain(`\${{ ${SLICE_EXPR} && 'PR slice' || 'full' }}`);
    });
    it(`${f}: a newer push cancels the older run; an unrelated label never cancels a real run`, () => {
      expect(y).toMatch(/cancel-in-progress: true/);
      expect(y).toContain("(github.event.action == 'labeled' && github.event.label.name != 'full-evals') && github.run_id || 'run'");
    });
  }
  it("writing-eval's gate waits for every bench in its matrix, by the job name the benches get", () => {
    const y = wf("writing-eval.yml");
    const matrix = y.match(/bench:\s*\[([^\]]+)\]/)![1].split(",").map((x) => x.trim());
    const want = y.match(/want="([^"]+)"/)![1].split(" ");
    expect([...want].sort()).toEqual([...matrix].sort());
    expect(y).toContain("name: bench (${{ matrix.bench }}, ${{");
    expect(y).toContain("s/^bench (\\(.*\\), full)$/\\1/p");
    expect(y).toMatch(/full-evals:\n\s+name: full evals passed\n\s+needs: \[changes, writing\]\n\s+if: always\(\)/);
  });
  it("sweep-eval's gate looks for the full sweep job by name", () => {
    const y = wf("sweep-eval.yml");
    expect(y).toContain("name: sweep (${{");
    expect(y).toContain('.name == "sweep (full)"');
  });
  it("the nightly never runs a PR slice: full, or a planned sample", () => {
    const y = wf("nightly.yml");
    expect(y).not.toMatch(/EVAL_SLICE:\s*pr|EVAL_SLICE=pr/);
    expect(y).toContain('node tools/suite-plan.cjs "${{ matrix.suite }}"');
    expect(y).toMatch(/export EVAL_SLICE=sample EVAL_SEED/);
  });
});
