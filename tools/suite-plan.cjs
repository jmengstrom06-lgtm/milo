// What each real-AI suite runs tonight: full, a sample, or nothing paid. Plain Node (+ esbuild from node_modules,
// only for --hash).
//
// The schedule (Dec 2 2026, Jake: $90 left for December), by the Chicago day the nightly runs on:
//   Mon / Wed / Fri    a date-seeded 20% sample of every suite (EVAL_SLICE=sample)
//   Tue / Thu / Sat    off: nothing paid (real-AI suites report "off night"; unit, Mac and on-device checks run)
//   Sunday             every suite is a CANDIDATE for a full run. The nightly gate then runs in full as many as fit
//                      under today's and this month's caps, the suite whose last green full run is oldest first,
//                      and samples the rest (tools/daily-spend.cjs nightlyPlan). With $5 a day and nothing else spent
//                      yet that is about 9 of the 11 suites (about $4.65); the ones left out are oldest next Sunday,
//                      so every suite gets a full run at least every two weeks.
// After a failure (or a missing result), the suite's next paid night asks for a full run first in line (still
// within the caps). A change to a suite's inputs never asks for a full night by itself: each change passed in
// full on its PR (tools/pr-evals.cjs). A run by hand with "full", or a run off main, asks for every suite in full
// on any day; whatever doesn't fit the caps runs as a sample, and the report says which.
// The failure rules only read nights run under this schedule (scorecard lines with policy POLICY), so the first
// night follows the plain schedule (a sample on Mon/Wed/Fri), even for suites that failed before.
//
// Usage: node tools/suite-plan.cjs <suite> [history.jsonl]   -> mode=, hash=, why= (one suite)
//        node tools/suite-plan.cjs --night [history.jsonl]   -> JSON { suite: { mode, kind, lastFull, why } }
//        node tools/suite-plan.cjs --hash <suite>             -> the hash and the files behind it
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
/** The scorecard lines written under this schedule carry this (tools/nightly-report.cjs scorecard). */
const POLICY = "nightly-v2";
/** What each Chicago weekday runs. */
const SCHEDULE = { Sun: "full", Mon: "sample", Tue: "off", Wed: "sample", Thu: "off", Fri: "sample", Sat: "off" };
const weekday = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" });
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
function decide({ suite, hash, history, force = false, now = Date.now() }) {
  if (force) return { mode: "full", kind: "forced", why: "full run asked for" };
  if (!ENTRY[suite]) return { mode: "full", kind: "always", why: "always full" };
  const day = weekday(now);
  const sched = SCHEDULE[day] || "full";
  const plain = sched === "full" ? `${day}: a full run if it fits the budget (oldest full run first)` : sched === "sample" ? `${day}: a 20% sample (full runs on Sundays, within the budget)` : `${day}: off night, nothing paid (samples Mon/Wed/Fri, full runs on Sundays)`;
  if (sched === "off") return { mode: "off", why: plain };
  // only nights under this schedule; off and budget-blocked nights are not results
  const nights = history.filter((c) => c && c.policy === POLICY);
  const kind = sched === "full" ? "weekly" : undefined;
  if (!nights.length) return { mode: sched, kind, why: `${plain}; first night on the budget schedule` };
  const last = nights[nights.length - 1].suites.find((x) => x.suite === suite);
  if (!last) return { mode: "full", kind: "failure", why: `${day}: full, it had no result on the last night` };
  const real = nights.map((c) => c.suites.find((x) => x.suite === suite)).filter((x) => x && x.mode !== "off" && x.mode !== "blocked");
  const prev = real[real.length - 1];
  if (prev && !prev.ok) return { mode: "full", kind: "failure", why: `${day}: full, it failed on its last run` };
  const changed = hash && prev && prev.hash && prev.hash !== hash ? "; its inputs changed, and each change passed in full on its PR" : "";
  return { mode: sched, kind, why: `${plain}${changed}` };
}

/** The date of the suite's last green full run in the whole history (any schedule), or "" for never. (pure) */
function lastFull(history, suite) {
  for (let i = history.length - 1; i >= 0; i--) {
    const x = (history[i].suites || []).find((y) => y.suite === suite);
    if (x && x.ok && (x.mode || "full") === "full") return String(history[i].date || "");
  }
  return "";
}

/** Tonight's plan for every real-AI suite (before the budget). (pure) */
function night({ history, force = false, now = Date.now() }) {
  const out = {};
  for (const suite of Object.keys(ENTRY)) out[suite] = { ...decide({ suite, hash: "", history, force, now }), lastFull: lastFull(history, suite) };
  return out;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === "--night") {
    // any doubt about the history: plan from none (the plain schedule); the budget still decides what is full
    let history = [];
    try {
      if (args[1] && fs.existsSync(args[1])) history = parseHistory(fs.readFileSync(args[1], "utf8"));
    } catch {}
    const force = process.env.FORCE_FULL === "true" || process.env.FORCE_FULL === "1";
    process.stdout.write(JSON.stringify(night({ history, force })) + "\n");
    process.exit(0);
  }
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

module.exports = { decide, night, lastFull, parseHistory, suiteHash, importGraph, ENTRY, POLICY, SCHEDULE, weekday };
