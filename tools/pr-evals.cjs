// The real-AI benches on a PR: what runs on this event, and the merge gate. Plain Node (+ esbuild from
// node_modules, only when a workflow has more than one suite). Used by writing-eval.yml, sweep-eval.yml and
// student-eval.yml; the rules live here so they are unit tested (tests/prEvals.test.ts).
//
// The rules (docs/engineering/MILO_AUTOMATION_RUNBOOK.md):
//   - The FULL suites run only when the "full-evals" label is ADDED, or by hand (workflow_dispatch) with a PR
//     number on the PR's branch. A push never runs them, label or not (that was ~$57 of Dec 1-2's $200).
//   - A push runs the PR slice only of the suites whose inputs THIS push changed (and the PR changes).
//   - A full run only runs the suites whose inputs the PR changed (the path map, then each suite's import graph,
//     as tools/suite-plan.cjs hashes them). A changed file no suite claims runs every suite (fail safe).
//   - The gate ("full evals passed", "sweep passed in full") is green only when every suite the PR touches has a
//     green FULL check run on the PR's CURRENT head sha. Untouched suites count as passed. Anything unsure fails.
//
// Usage:
//   node tools/pr-evals.cjs plan <workflow> <event> <action> <label> <partial> <pr-files> [push-files] [check-runs.jsonl <sha>]
//        -> eval=, need=, run=, mode= lines (for $GITHUB_OUTPUT); why on stderr
//   node tools/pr-evals.cjs gate <workflow> <sha> <pr-head-sha|""> <eval> <need json> <check-runs.jsonl> <has pr> <event sha>
//        -> exit 0 = gate passes; 1 = it doesn't (the ::error:: line says why)
//   node tools/pr-evals.cjs cap <suite> <mode>   -> the dollar cap for one bench job (MILO_EVAL_MAX_USD)
const fs = require("fs");

/** The suites each PR workflow runs (one job each, except student-eval: one job, two suites). */
const SUITES = {
  "writing-eval": ["writing", "doc", "classes", "assignments", "area", "guide"],
  "sweep-eval": ["sweep"],
  "student-eval": ["student"],
};

/** The check run a green full run of a suite leaves on the commit (the job names in the workflows). */
const FULL_NAME = {
  "writing-eval": (s) => `bench (${s}, full)`,
  "sweep-eval": () => "sweep (full)",
  "student-eval": () => "student (full)",
};

/** Files whose change means "the bench must run" (a trailing / is a folder). The planning tools themselves are in
 *  every map: a change to how runs are planned runs everything. */
const PLANNING = ["tools/pr-evals.cjs", "tools/suite-plan.cjs", "src/main/evalSpendCap.ts", "tools/cost-cap.cjs", "src/main/gateway.ts", "src/main/usage.ts", "evals/slice.ts"];
const PATHS = {
  "writing-eval": [
    "src/main/writing.ts", "src/main/docEdit.ts", "src/main/citations.ts", "src/main/discussions.ts", "src/main/reading.ts", "evals/run-writing.ts",
    "src/main/docAgent.ts", "src/main/docWork.ts", "evals/run-docwork.ts", "src/main/classData.ts", "src/main/classesAsk.ts", "evals/run-classes.ts",
    "src/main/assignmentWork.ts", "evals/run-assignments.ts", "src/main/assignmentSpec.ts", "src/main/assignmentWriter.ts", "src/main/assignmentOpen.ts",
    "src/main/brain.ts", "src/renderer/problemQueue.ts", "evals/run-area.ts", "evals/run-guide.ts", "src/main/sweepCore.ts", "evals/fixtures/",
    ".github/workflows/writing-eval.yml", ...PLANNING,
  ],
  "sweep-eval": ["src/main/sweepCore.ts", "src/main/brain.ts", "evals/worksheets.ts", "evals/run-sweep.ts", "evals/hardSheets.ts", "evals/fixtures/", ".github/workflows/sweep-eval.yml", ...PLANNING],
  // report-only, so only its own files (the same list as its paths filter)
  "student-eval": ["evals/student/", "evals/fakeD2L/", "tests/studentAgent.test.ts", ".github/workflows/student-eval.yml"],
};

/** Files every bench depends on without importing them: a change runs every suite. */
const GLOBAL = ["package.json", "package-lock.json", "vitest.config.ts", "tsconfig.json"];

const matches = (pattern, file) => (pattern.endsWith("/") ? file.startsWith(pattern) : file === pattern);
/** Does this file count for the workflow's benches? (pure) */
const inMap = (workflow, file) => (PATHS[workflow] || []).some((p) => matches(p, file));

/** Files only the nightly reads: changing them doesn't change what a PR bench does. */
const NIGHTLY_ONLY = [".github/workflows/nightly.yml"];

/** Every file a suite reads on a PR: its import graph and the files every bench reads (suite-plan.cjs), without the
 *  nightly-only ones. null = unknown. */
function inputsOf(suite) {
  try {
    const plan = require("./suite-plan.cjs");
    return plan.suiteHash(suite).files.filter((f) => !NIGHTLY_ONLY.includes(f));
  } catch (e) {
    console.error(`Couldn't list ${suite}'s inputs (${e.message}): it runs.`);
    return null;
  }
}

/**
 * Which suites a list of changed files needs. (pure; inputs = suite -> its files, or null when unknown)
 * A changed file counts when it is in the workflow's path map, in any suite's inputs (its import graph, the
 * fixtures, the lockfile: tools/suite-plan.cjs), or one of the GLOBAL files. A counted file no suite's inputs
 * contain means every suite runs. If any suite's inputs are unknown, EVERY changed file counts and that suite
 * runs: the mapping can't decide, so it fails safe.
 */
function suitesFor({ workflow, changed, inputs }) {
  const all = SUITES[workflow] || [];
  const unknown = all.some((s) => !inputs[s]);
  const counts = (f) => unknown || inMap(workflow, f) || GLOBAL.includes(f) || all.some((s) => inputs[s] && inputs[s].includes(f));
  const hits = [...new Set(changed)].filter(counts);
  const why = {};
  if (!hits.length) return { run: [], why: {}, hits };
  const run = new Set();
  for (const s of all) if (!inputs[s]) (run.add(s), (why[s] = "couldn't list its inputs"));
  for (const f of hits) {
    const users = all.filter((s) => inputs[s] && inputs[s].includes(f));
    if (!users.length) {
      for (const s of all) if (!run.has(s)) (run.add(s), (why[s] = `${f} changed and no suite's inputs list it (run all to be safe)`));
      continue;
    }
    for (const s of users) if (!run.has(s)) (run.add(s), (why[s] = `${f} changed`));
  }
  return { run: all.filter((s) => run.has(s)), why, hits };
}

/** full / partial / pr / none for one workflow run. (pure) */
function modeFor({ event, action, label, partial }) {
  if (event === "workflow_dispatch") return partial ? "partial" : "full";
  if (event !== "pull_request") return "none";
  if (action === "labeled") return label === "full-evals" ? "full" : "none";
  if (["opened", "reopened", "synchronize"].includes(action)) return "pr";
  return "none";
}

/**
 * The whole plan. (pure)
 * prFiles: every file the PR changes (and old names of renamed ones), or null if unknown.
 * pushFiles: the files THIS push changed (synchronize only), or null = unknown / not a push (then the PR's files).
 * Returns eval ("true"/"false"; "true" whenever unsure), need (suites that must pass in full on this sha),
 * run (suites this run runs), mode.
 */
function plan({ workflow, event, action, label = "", partial = false, prFiles, pushFiles = null, inputs, greenFull = [] }) {
  const all = SUITES[workflow] || [];
  const mode = modeFor({ event, action, label, partial });
  const lines = [];
  // a run by hand without a PR: every suite, nothing to compare against
  if (prFiles === undefined) prFiles = null;
  let need;
  if (event === "workflow_dispatch" && prFiles === null) {
    need = all;
    lines.push("Run by hand without a PR: every suite.");
  } else if (prFiles === null) {
    // can't read the PR's files: everything is needed, nothing is skipped
    need = all;
    lines.push("Couldn't read the PR's changed files: every suite is needed (safe side).");
  } else {
    const n = suitesFor({ workflow, changed: prFiles, inputs });
    need = n.run;
    if (!need.length) lines.push("needs none: no bench code changed");
    for (const [s, w] of Object.entries(n.why)) lines.push(`needs ${s}: ${w}`);
    for (const s of all.filter((x) => !need.includes(x))) lines.push(`skip ${s}: the PR doesn't change its inputs (counts as passed)`);
  }
  let run = [];
  if (mode === "full") {
    // a full run already green on this exact commit isn't paid for again (a PR can finish over two days)
    const done = need.filter((s) => greenFull.includes(s));
    run = need.filter((s) => !done.includes(s));
    if (done.length) lines.push(`already passed in full on this commit, not run again: ${done.join(", ")}`);
  } else if (mode === "partial") run = need;
  else if (mode === "pr") {
    if (pushFiles && prFiles) {
      // this push's own changes that are part of the PR (a merge of main brings in main's files: already tested there)
      const pr = new Set(prFiles);
      const mine = pushFiles.filter((f) => pr.has(f));
      const p = suitesFor({ workflow, changed: mine, inputs });
      run = p.run.filter((s) => need.includes(s));
      lines.push(run.length ? `PR slice of: ${run.join(", ")} (changed by this push)` : "This push changed no bench inputs: no slice (the gate still needs a full run on this sha).");
    } else if (action === "synchronize") {
      // a force push, or what the push changed couldn't be read: no slice (the gate still needs the full run)
      run = [];
      lines.push("Couldn't tell what this push changed (a force push?): no slice. The gate still needs a full run on this sha.");
    } else {
      // opened / reopened: a slice of what the PR changes
      run = need;
      lines.push(run.length ? `PR slice of: ${run.join(", ")}` : "No bench inputs changed: no slice.");
    }
  }
  const evalOut = prFiles === null ? "true" : need.length ? "true" : "false";
  return { eval: evalOut, need, run, mode, why: lines };
}

/** The suites with a green FULL check run on `sha`, made by GitHub Actions. (pure) */
function greenSuites({ workflow, sha, checkRuns }) {
  const name = FULL_NAME[workflow];
  if (!name || !sha) return [];
  const green = new Set((checkRuns || []).filter((c) => c && c.conclusion === "success" && c.head_sha === sha && c.app && c.app.slug === "github-actions").map((c) => c.name));
  return (SUITES[workflow] || []).filter((s) => green.has(name(s)));
}

/**
 * The merge gate. (pure) checkRuns: the check runs on `sha` (GitHub's objects: name, conclusion, head_sha, app.slug).
 * prHead: the PR's head sha read NOW ("" for a run by hand without a PR; null = couldn't read it).
 */
function gate({ workflow, sha, eventSha, prHead, evalOut, need, checkRuns, hasPr = true }) {
  // the plan must be for the commit this run is about (the PR head the event named, or the dispatched commit)
  if (!sha || sha !== eventSha) return { ok: false, msg: `The plan is for ${String(sha || "no commit").slice(0, 7)} but this run is for ${String(eventSha || "no commit").slice(0, 7)}; failing safe.` };
  if (evalOut === "false") return { ok: true, msg: "No bench code changed in this PR: nothing to gate." };
  if (evalOut !== "true") return { ok: false, msg: "Could not tell which files changed; failing safe." };
  if (!Array.isArray(need)) return { ok: false, msg: "Could not read which suites this PR needs; failing safe." };
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return { ok: false, msg: "No commit sha to check; failing safe." };
  if (hasPr) {
    if (!prHead) return { ok: false, msg: "Couldn't read the PR's current head commit; failing safe." };
    if (prHead !== sha) return { ok: false, msg: `This run is for ${sha.slice(0, 7)} but the PR's head is now ${prHead.slice(0, 7)}: full evals not run for that sha. Add the 'full-evals' label again (remove it first if it is still on).` };
  }
  if (!need.length) return { ok: true, msg: "The PR changes no suite's inputs: nothing to gate." };
  if (!FULL_NAME[workflow]) return { ok: false, msg: `Unknown workflow ${workflow}; failing safe.` };
  const green = greenSuites({ workflow, sha, checkRuns });
  const missing = need.filter((s) => !green.includes(s));
  if (missing.length)
    return {
      ok: false,
      msg: `Full evals not run for this sha (${sha.slice(0, 7)}): no green full run of ${missing.join(", ")}. When this commit is the final reviewed one, add the 'full-evals' label (remove it first if it is still on): that runs them once on this exact commit. A push after that needs the label again.`,
    };
  return { ok: true, msg: `Every suite this PR touches passed in full on ${sha.slice(0, 7)}: ${need.join(", ")}.` };
}

/**
 * Dollar cap per bench job (MILO_EVAL_MAX_USD). Over it, the job stops and fails. Set about 2x the measured cost
 * (nightly Dec 1-2 2026, docs/engineering/AI_TEST_COSTS.md): full assignments $1.62 (the most), sweep $0.78,
 * the student job (student + crowd) about $1.75. PR slices: assignments about $1.13, sweep about $0.39,
 * the student job about $1.00, every other bench under $0.25. (pure)
 */
const CAPS = {
  full: { default: 3, student: 4 },
  partial: { default: 3, student: 4 },
  pr: { default: 0.5, assignments: 1.5, sweep: 0.75, student: 1.5 },
};
function capFor(suite, mode) {
  const t = CAPS[mode] || CAPS.full;
  return t[suite] ?? t.default;
}

const readList = (f) => {
  if (!f) return null;
  try {
    return fs.readFileSync(f, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
};

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "cap") {
    process.stdout.write(`${capFor(a[0], a[1])}\n`);
  } else if (cmd === "plan") {
    const [workflow, event, action, label, partial, prFilesArg, pushFilesArg, runsArg, shaArg] = a;
    let out;
    try {
      const prFiles = prFilesArg ? readList(prFilesArg) : event === "workflow_dispatch" ? undefined : null;
      const pushFiles = readList(pushFilesArg);
      const all = SUITES[workflow] || [];
      const inputs = {};
      for (const s of all) inputs[s] = inputsOf(s);
      const runs = [];
      for (const l of readList(runsArg) || []) {
        try {
          runs.push(JSON.parse(l));
        } catch {}
      }
      const greenFull = greenSuites({ workflow, sha: shaArg, checkRuns: runs });
      out = plan({ workflow, event, action, label, partial: partial === "true", prFiles, pushFiles, inputs, greenFull });
    } catch (e) {
      // any error: everything is needed (the gate stays red until a full run). A full run then runs every suite;
      // a push runs no slice (no paid run on a guess)
      const all = SUITES[workflow] || [];
      const mode = modeFor({ event, action, label, partial: partial === "true" });
      out = { eval: "true", need: all, run: mode === "full" || mode === "partial" ? all : [], mode, why: [`planning failed (${e.message}): every suite is needed${mode === "pr" ? "; no slice" : ""}`] };
    }
    for (const l of out.why) console.error(l);
    process.stdout.write(`eval=${out.eval}\nneed=${JSON.stringify(out.need)}\nrun=${JSON.stringify(out.mode === "none" ? [] : out.run)}\nmode=${out.mode}\n`);
  } else if (cmd === "gate") {
    const [workflow, sha, prHead, evalOut, needJson, runsFile, hasPr = "true", eventSha = ""] = a;
    let need = null;
    try {
      need = JSON.parse(needJson);
    } catch {}
    const runs = [];
    for (const l of readList(runsFile) || []) {
      try {
        runs.push(JSON.parse(l));
      } catch {}
    }
    const g = gate({ workflow, sha, eventSha, prHead: prHead || null, evalOut, need, checkRuns: runs, hasPr: hasPr === "true" });
    console.log(g.ok ? g.msg : `::error::${g.msg}`);
    process.exit(g.ok ? 0 : 1);
  } else {
    console.error("usage: pr-evals.cjs plan|gate|cap ...");
    process.exit(2);
  }
}

module.exports = { NIGHTLY_ONLY, greenSuites, GLOBAL, inputsOf, SUITES, PATHS, FULL_NAME, CAPS, inMap, suitesFor, modeFor, plan, gate, capFor };
