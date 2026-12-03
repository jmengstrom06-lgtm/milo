// The daily spend guard (Jake's hard budget): no new real-AI run once today's measured real-AI spend reaches
// MILO_DAILY_MAX_USD (default $10), or when a run's expected cost would take today past it.
//
// How today's spend is known, cheaply: every real-AI job uploads its cost log as a small artifact whose NAME
// carries the measured cost ("ai-cost-<micro-dollars>u-<run>-<attempt>-<job>"). One listing of the repo's
// artifacts (no downloads) adds up today's (America/Chicago day). The cost is the same measurement the nightly
// report uses (the MILO_COST_LOG lines; streamed calls count too).
//
// Fail closed: if the artifacts can't be listed, only small runs go ahead (a PR slice, a nightly sample, the
// router eval); a full run never does.
//
// Usage:
//   node tools/daily-spend.cjs name <cost.jsonl> <run id> <attempt> <job key>   -> the artifact name
//   node tools/daily-spend.cjs check <mode> <suites json>   (needs GH_TOKEN, GITHUB_REPOSITORY)
//        exit 0 = go ahead; 1 = blocked (the ::error:: line says why)
//   node tools/daily-spend.cjs nightly <suites json>         -> budget=full|sample|blocked (for $GITHUB_OUTPUT)
const fs = require("fs");
const { execFileSync } = require("child_process");

const PREFIX = "ai-cost-";
const DAILY_DEFAULT = 10;

/** What a run is expected to cost, per suite (measured: nightly Dec 1-2 2026, non-streaming; slices and samples
 *  from their share of the cases, docs/engineering/AI_TEST_COSTS.md). Unknown suites count as $1 (pure). */
const EXPECTED = {
  full: { writing: 0.11, doc: 0.55, classes: 0.27, assignments: 1.62, area: 0.06, guide: 0.38, sweep: 0.78, student: 1.75, crowd: 1.0, router: 0.02, preflight: 0.1 },
  pr: { writing: 0.06, doc: 0.2, classes: 0.1, assignments: 1.13, area: 0.06, guide: 0.19, sweep: 0.39, student: 1.0, router: 0.02 },
};
/** A nightly sample: 20% of each category with at least one per category, so about a third of the cost. */
const SAMPLE_SHARE = 0.35;
function expectedCost(mode, suites) {
  const one = (s) => {
    if (mode === "sample") return (EXPECTED.full[s] ?? 1) * SAMPLE_SHARE;
    const t = mode === "pr" ? EXPECTED.pr : EXPECTED.full;
    return t[s] ?? 1;
  };
  return (suites || []).reduce((n, s) => n + one(s), 0);
}

/** Dollars in a cost log (the same sum as tools/cost-cap.cjs). (pure) */
function logTotal(text) {
  let usd = 0;
  for (const l of String(text || "").split("\n")) {
    if (!l.trim()) continue;
    try {
      const n = Number(JSON.parse(l).usd);
      if (isFinite(n) && n > 0) usd += n;
    } catch {}
  }
  return usd;
}

/** The artifact name that records a job's cost. Only safe characters. (pure) */
function artifactName(usd, run, attempt, key) {
  const micro = Math.max(0, Math.round((Number(usd) || 0) * 1e6));
  return `${PREFIX}${micro}u-${String(run).replace(/[^\w]/g, "")}-${String(attempt).replace(/[^\w]/g, "")}-${String(key).replace(/[^\w.-]/g, "_").slice(0, 60)}`;
}
/** Dollars from such a name, or null. (pure) */
function costFromName(name) {
  const m = String(name || "").match(/^ai-cost-(\d+)u-/);
  return m ? Number(m[1]) / 1e6 : null;
}

/** The calendar day in Chicago, e.g. "2026-12-02". (pure) */
const chicagoDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

/** Today's total from a list of artifacts ({name, created_at}). (pure) */
function todayTotal(artifacts, now = Date.now()) {
  const today = chicagoDay(now);
  let usd = 0;
  for (const a of artifacts || []) {
    const c = costFromName(a && a.name);
    if (c === null || !a.created_at || chicagoDay(a.created_at) !== today) continue;
    usd += c;
  }
  return usd;
}

/** The daily cap: MILO_DAILY_MAX_USD, else $10. A bad value means the default, never "no cap". (pure) */
function dailyCap(env = process.env) {
  const n = Number(String(env.MILO_DAILY_MAX_USD ?? "").trim());
  return String(env.MILO_DAILY_MAX_USD ?? "").trim() && isFinite(n) && n > 0 ? n : DAILY_DEFAULT;
}

/**
 * May this run start? (pure) total = today's spend, or null when it couldn't be read.
 * small = a PR slice, a nightly sample or the router eval; anything else is full.
 */
function decide({ total, mode, expected, cap }) {
  const small = mode === "pr" || mode === "sample";
  const money = (n) => `$${n.toFixed(2)}`;
  if (total === null) {
    if (small) return { ok: true, msg: `Couldn't read today's real-AI spend: only small runs go ahead (this ${mode} run, about ${money(expected)}).` };
    return { ok: false, msg: `Couldn't read today's real-AI spend, so no full run (fails closed; slices and samples still run). Try again later: add the 'full-evals' label again, or re-run this job.` };
  }
  if (total >= cap) return { ok: false, msg: `Today's real-AI spend is ${money(total)}, at or over the ${money(cap)} daily cap (MILO_DAILY_MAX_USD). No new real-AI runs until tomorrow (Chicago time).` };
  if (total + expected > cap) return { ok: false, msg: `Today's real-AI spend is ${money(total)}; this ${mode} run is expected to cost about ${money(expected)}, which would pass the ${money(cap)} daily cap (MILO_DAILY_MAX_USD). Not started; try tomorrow (Chicago time).` };
  return { ok: true, msg: `Today's real-AI spend: ${money(total)} of the ${money(cap)} daily cap; this ${mode} run is expected to cost about ${money(expected)}.` };
}

/** For the nightly: full if the full plan fits, else samples if they fit, else blocked. (pure) */
function nightlyBudget({ total, suites, cap }) {
  const full = decide({ total, mode: "full", expected: expectedCost("full", suites), cap });
  if (full.ok) return { budget: "full", msg: full.msg };
  const sample = decide({ total, mode: "sample", expected: expectedCost("sample", suites), cap });
  if (sample.ok) return { budget: "sample", msg: `${full.msg} Tonight: samples only. ${sample.msg}` };
  return { budget: "blocked", msg: sample.msg };
}

/** Today's artifacts from the API, newest first; stops at yesterday. null when they can't be listed. */
function listToday(repo, now = Date.now()) {
  const out = [];
  const stopBefore = now - 36 * 3600e3; // a margin around the Chicago day
  for (let page = 1; page <= 20; page++) {
    let items;
    try {
      const txt = execFileSync("gh", ["api", `repos/${repo}/actions/artifacts?per_page=100&page=${page}`, "--jq", ".artifacts[] | {name, created_at}"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60e3 });
      items = txt.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    } catch (e) {
      console.error(`Couldn't list artifacts: ${String(e.message || e).slice(0, 200)}`);
      return null;
    }
    out.push(...items);
    if (items.length < 100) return out;
    const oldest = Math.min(...items.map((a) => Date.parse(a.created_at) || 0));
    if (oldest < stopBefore) return out;
  }
  // more than 2,000 artifacts in a day and a half: don't trust a partial count
  console.error("Too many artifacts to count today's spend safely.");
  return null;
}

const summary = (line) => {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  } catch {}
};

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "name") {
    let text = "";
    try {
      text = fs.readFileSync(a[0], "utf8");
    } catch {}
    process.stdout.write(`${artifactName(logTotal(text), a[1], a[2], a[3])}\n`);
  } else if (cmd === "check" || cmd === "nightly") {
    let suites = [];
    try {
      suites = JSON.parse(cmd === "check" ? a[1] : a[0]);
    } catch {}
    const repo = process.env.GITHUB_REPOSITORY || "";
    const list = repo ? listToday(repo) : null;
    const total = list ? todayTotal(list) : null;
    const cap = dailyCap();
    if (cmd === "check") {
      const d = decide({ total, mode: a[0], expected: expectedCost(a[0], suites), cap });
      console.log(d.ok ? d.msg : `::error::${d.msg}`);
      summary(d.msg);
      process.exit(d.ok ? 0 : 1);
    }
    const n = nightlyBudget({ total, suites, cap });
    console.error(n.msg);
    summary(n.msg);
    process.stdout.write(`budget=${n.budget}\n`);
  } else {
    console.error("usage: daily-spend.cjs name|check|nightly ...");
    process.exit(2);
  }
}

module.exports = { EXPECTED, SAMPLE_SHARE, expectedCost, logTotal, artifactName, costFromName, chicagoDay, todayTotal, dailyCap, decide, nightlyBudget, PREFIX };
