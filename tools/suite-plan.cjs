// Should tonight's nightly run a suite in full, or only a sample? Plain Node (+ esbuild from node_modules).
//
// A real-AI suite whose inputs are unchanged since its last GREEN FULL nightly runs in full every 3rd night;
// on the nights between it runs a date-seeded 20% sample (EVAL_SLICE=sample) to catch the model drifting.
// Inputs = the bench file and every local file it imports (esbuild's import graph), the eval fixtures, the
// lockfile, the eval configs, nightly.yml and the model ids. Any doubt means a full run:
//   - a suite that failed (or went missing) last time is never sampled
//   - no history, no hash, a forced run (workflow_dispatch "full"), or not on main: full
//   - inputs changed since the last green full run: full
//
// Usage: node tools/suite-plan.cjs <suite> [history.jsonl]   -> prints mode=, hash=, why= (for $GITHUB_OUTPUT)
//        node tools/suite-plan.cjs --hash <suite>             -> prints the hash and the files behind it
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
/** The real-AI suites that may be sampled, and the bench each one runs. unit / mac-* always run in full. */
const ENTRY = {
  router: "evals/run-router.ts",
  preflight: "evals/run-preflight.ts",
  sweep: "evals/run-sweep.ts",
  writing: "evals/run-writing.ts",
  doc: "evals/run-docwork.ts",
  classes: "evals/run-classes.ts",
  assignments: "evals/run-assignments.ts",
  area: "evals/run-area.ts",
  guide: "evals/run-guide.ts",
  student: "evals/student/run.ts",
  crowd: "evals/student/run.ts", // the same harness with STUDENT_SET=crowd (evals/student/crowd.ts)
};
/** Read by every bench at run time (not imported), or deciding how it runs. (extension/background.js: the student
 * suite's fake bridge runs the real extension's page code) */
const ALWAYS = ["package-lock.json", "extension/background.js", "vitest.config.ts", "evals/student/vite.config.ts", ".github/workflows/nightly.yml", "evals/fixtures"];
/** Env vars that pick a model (the defaults live in src/main/gateway.ts, which is in every import graph). */
const MODEL_ENV = ["MILO_MODEL", "MILO_FAST_MODEL", "MILO_ROUTER_MODEL", "MILO_WEB_MODEL", "STUDENT_MODEL", "HARNESS_MODEL", "HARNESS_JUDGE_MODEL"];
const FULL_EVERY = 3; // nights
const SALT = "suite-plan-v1";

function filesUnder(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  if (!fs.statSync(abs).isDirectory()) return [rel];
  return fs.readdirSync(abs).sort().flatMap((f) => filesUnder(path.join(rel, f)));
}

/** Every local file the bench imports (transitively), from esbuild's metafile. */
function importGraph(entry) {
  const esbuild = require("esbuild");
  const r = esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    write: false,
    metafile: true,
    platform: "node",
    format: "esm",
    packages: "external",
    logLevel: "silent",
    absWorkingDir: ROOT,
    loader: { ".html": "text", ".css": "text", ".svg": "text", ".png": "empty", ".jpg": "empty", ".riv": "empty", ".wasm": "empty" },
  });
  return Object.keys(r.metafile.inputs).filter((f) => !f.includes("node_modules")).map((f) => f.replace(/\\/g, "/"));
}

/** The suite's input hash, and the files it covers. Throws when the suite has no bench. */
function suiteHash(suite, env = process.env) {
  const entry = ENTRY[suite];
  if (!entry) throw new Error(`no bench for suite "${suite}"`);
  const files = [...new Set([...importGraph(entry), ...ALWAYS.flatMap(filesUnder)])].sort();
  const h = crypto.createHash("sha256").update(`${SALT}\n${suite}\n`);
  for (const f of files) h.update(`${f}\n`).update(fs.readFileSync(path.join(ROOT, f))).update("\n");
  for (const k of MODEL_ENV) h.update(`${k}=${env[k] || ""}\n`);
  return { hash: h.digest("hex").slice(0, 16), files };
}

/** The history lines (one per complete nightly on main), oldest first. Bad lines are skipped. (pure) */
function parseHistory(text) {
  return String(text || "")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((c) => c && Array.isArray(c.suites));
}

/**
 * Full or sample, and why. history = parseHistory() of scorecard.jsonl. (pure)
 * Entries without a mode are treated as full runs (the history from before this change).
 */
function decide({ suite, hash, history, force = false }) {
  if (force) return { mode: "full", why: "full run asked for" };
  if (!ENTRY[suite]) return { mode: "full", why: "always full" };
  if (!hash) return { mode: "full", why: "couldn't hash its inputs" };
  const runs = history.map((c) => ({ date: c.date, s: c.suites.find((x) => x.suite === suite) }));
  const mine = runs.filter((r) => r.s);
  if (!mine.length) return { mode: "full", why: "no history yet" };
  // a missing night for this suite (it crashed: no status) counts as a failure
  if (runs.length && !runs[runs.length - 1].s) return { mode: "full", why: "it had no result last night" };
  const last = mine[mine.length - 1];
  if (!last.s.ok) return { mode: "full", why: "it failed last time" };
  let i = mine.length - 1;
  while (i >= 0 && !(mine[i].s.ok && (mine[i].s.mode || "full") === "full" && mine[i].s.hash === hash)) i--;
  if (i < 0) return { mode: "full", why: "its inputs changed since its last green full run" };
  const since = mine.slice(i + 1);
  if (since.some((r) => r.s.hash !== hash || !r.s.ok)) return { mode: "full", why: "its inputs changed since its last green full run" };
  if (since.length >= FULL_EVERY - 1) return { mode: "full", why: `every ${FULL_EVERY}rd night in full (unchanged since ${String(mine[i].date).slice(0, 10)})` };
  return { mode: "sample", why: `unchanged since its green full run on ${String(mine[i].date).slice(0, 10)}: a 20% sample tonight, full in ${FULL_EVERY - 1 - since.length} night${FULL_EVERY - 1 - since.length === 1 ? "" : "s"}` };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === "--hash") {
    const { hash, files } = suiteHash(args[1]);
    console.log(hash);
    console.error(files.join("\n"));
    process.exit(0);
  }
  const [suite, histFile = ""] = args;
  const out = (mode, hash, why) => process.stdout.write(`mode=${mode}\nhash=${hash}\nwhy=${String(why).replace(/\n/g, " ")}\n`);
  let hash = "";
  try {
    if (ENTRY[suite]) hash = suiteHash(suite).hash;
  } catch (e) {
    console.error(`Couldn't hash ${suite}: ${e.message}`);
  }
  try {
    const force = process.env.FORCE_FULL === "true" || process.env.FORCE_FULL === "1";
    const history = histFile && fs.existsSync(histFile) ? parseHistory(fs.readFileSync(histFile, "utf8")) : [];
    const d = decide({ suite, hash, history, force });
    console.error(`${suite}: ${d.mode} (${d.why})`);
    out(d.mode, hash, d.why);
  } catch (e) {
    // any error means a full run: a skipped check is worse than a few cents
    out("full", hash, `planning failed (${e.message}): full`);
  }
}

module.exports = { decide, parseHistory, suiteHash, importGraph, ENTRY, FULL_EVERY };
