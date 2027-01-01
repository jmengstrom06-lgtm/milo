// The spend guards (Jake's hard budget): no new real-AI run once today's measured real-AI spend reaches
// MILO_DAILY_MAX_USD (default $5) or this month's reaches MILO_MONTH_MAX_USD (default $90), or when a run's expected
// cost would take either past its cap. The month counts only runs recorded here (from Dec 3 2026 on): $90 was
// what was left of December's $300 workspace cap when this started.
//
// How today's spend is known, cheaply: every real-AI job uploads its cost log as a small artifact whose NAME
// carries the measured cost ("ai-cost-<micro-dollars>u-<run>-<attempt>-<job>", kept 40 days). One listing of the
// repo's artifacts (no downloads) adds up today's and this month's (America/Chicago calendar). The cost is the same measurement the nightly
// report uses (the MILO_COST_LOG lines; streamed calls count too).
//
// Runs still queued or running (other than the one asking) haven't uploaded their record yet: their real-AI jobs
// are reserved at their expected cost (jobCost), so overlapping pushes can't spend the same headroom.
//
// Fail closed: if the artifacts or the runs still going can't be listed, only small runs go ahead (a PR slice, a nightly sample, the
// router eval); a full run never does.
//
// Usage:
//   node tools/daily-spend.cjs name <cost.jsonl> <run id> <attempt> <job key>   -> the artifact name
//   node tools/daily-spend.cjs check <mode> <suites json>   (needs GH_TOKEN, GITHUB_REPOSITORY)
//        exit 0 = go ahead; 1 = blocked (the ::error:: line says why)
//   node tools/daily-spend.cjs nightly <plan.json>   (tools/suite-plan.cjs --night)
//        -> modes={suite: full|sample|off|blocked}, whys={...} (for $GITHUB_OUTPUT)
const fs = require("fs");
const { execFileSync } = require("child_process");

const PREFIX = "ai-cost-";
const DAILY_DEFAULT = 5;
const MONTH_DEFAULT = 90;

/** What a run is expected to cost, per suite (measured: nightly Dec 1-2 2026, non-streaming; slices and samples
 *  from their share of the cases, docs/engineering/AI_TEST_COSTS.md). Unknown suites count as $1 (pure). */
const EXPECTED = {
  // student-eval's one job runs two suites: it asks for ["student", "crowd"]
  full: { writing: 0.11, doc: 0.55, classes: 0.27, assignments: 1.62, area: 0.06, guide: 0.38, sweep: 0.78, student: 0.75, crowd: 1.0, router: 0.02, preflight: 0.1 },
  pr: { writing: 0.06, doc: 0.2, classes: 0.1, assignments: 1.13, area: 0.06, guide: 0.19, sweep: 0.39, student: 0.35, crowd: 0.65, router: 0.02 },
};
/** Checks run by hand (preflight-eval.yml, "bench"). aevos counts at more than its own hard stop ($0.40: calls already
 *  on their way when it is reached are still paid), so it can't take a cap past its line; rooms at
 *  what it writes down (three answers at $0.05); measure at its hard stop of $12 and a call on its way; small at its hard stop of $1, which no call may pass
 *  (evals/measure/small.ts asks before each one). Apart from the table above: that one is also the nightly's list. */
const BY_HAND = { aevos: 0.5, rooms: 0.15, measure: 12.5, small: 1 };
/** A nightly sample: 20% of each category with at least one per category, so about a third of the cost. */
const SAMPLE_SHARE = 0.35;
function expectedCost(mode, suites) {
  const one = (s) => {
    if (Object.prototype.hasOwnProperty.call(BY_HAND, s)) return BY_HAND[s];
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

/** The calendar day in Chicago, e.g. "2026-12-02". Throws on anything else (a runtime with another date format):
 *  the caller then treats the totals as unreadable, so no full run. (pure) */
function chicagoDay(t) {
  const d = new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`unexpected Chicago date "${d}" for ${t}`);
  return d;
}

/** The total of the cost artifacts whose Chicago day starts with `prefix` ("2026-12-02" a day, "2026-12" a month). (pure) */
function totalFor(artifacts, prefix) {
  let usd = 0;
  for (const a of artifacts || []) {
    const c = costFromName(a && a.name);
    if (c === null || !a.created_at || !chicagoDay(a.created_at).startsWith(prefix)) continue;
    usd += c;
  }
  return usd;
}
/** Today's total. (pure) */
const todayTotal = (artifacts, now = Date.now()) => totalFor(artifacts, chicagoDay(now));
/** This Chicago month's total. (pure) */
const monthTotal = (artifacts, now = Date.now()) => totalFor(artifacts, chicagoDay(now).slice(0, 7));

const capOf = (v, d) => {
  const n = Number(String(v ?? "").trim());
  return String(v ?? "").trim() && isFinite(n) && n > 0 ? n : d;
};
/** One-day raises Jake approved, by Chicago day. Each ends by itself at midnight; the monthly cap still holds.
 *  (Dec 10: $30 so four reviewed changes waiting on the $8 cap can merge the same day.) */
const DAY_RAISES = { "2026-12-10": 30 };
/** The daily cap: MILO_DAILY_MAX_USD, else $5, or a one-day raise for today if higher. A bad value means the
 *  default, never "no cap". (pure) */
const dailyCap = (env = process.env, now = Date.now()) => Math.max(capOf(env.MILO_DAILY_MAX_USD, DAILY_DEFAULT), DAY_RAISES[chicagoDay(now)] || 0);
/** The monthly cap: MILO_MONTH_MAX_USD, else $90. (pure) */
const monthCap = (env = process.env) => capOf(env.MILO_MONTH_MAX_USD, MONTH_DEFAULT);

/**
 * May this run start? (pure) total = today's spend, or null when it couldn't be read.
 * small = a PR slice, a nightly sample or the router eval; anything else is full.
 */
const PERIOD = {
  day: { what: "Today's", cap: "daily cap (MILO_DAILY_MAX_USD)", until: "until tomorrow (Chicago time)" },
  month: { what: "This month's", cap: "monthly cap (MILO_MONTH_MAX_USD)", until: "until next month (Chicago time)" },
};
function decide({ total, mode, expected, cap, period = "day" }) {
  const P = PERIOD[period] || PERIOD.day;
  const small = mode === "pr" || mode === "sample";
  const money = (n) => `$${n.toFixed(2)}`;
  if (total === null) {
    if (small) return { ok: true, msg: `Couldn't read ${P.what.toLowerCase()} real-AI spend: only small runs go ahead (this ${mode} run, about ${money(expected)}).` };
    return { ok: false, msg: `Couldn't read ${P.what.toLowerCase()} real-AI spend, so no full run (fails closed; slices and samples still run). Try again later: add the 'full-evals' label again, or re-run this job.` };
  }
  if (total >= cap) return { ok: false, msg: `${P.what} real-AI spend is ${money(total)}, at or over the ${money(cap)} ${P.cap}. No new real-AI runs ${P.until}.` };
  if (total + expected > cap) return { ok: false, msg: `${P.what} real-AI spend is ${money(total)}; this ${mode} run is expected to cost about ${money(expected)}, which would pass the ${money(cap)} ${P.cap}. Not started.` };
  return { ok: true, msg: `${P.what} real-AI spend: ${money(total)} of the ${money(cap)} ${P.cap}.` };
}

/** Both caps: the day's and the month's. The first that says no wins. (pure) */
function decideBoth({ day, month, mode, expected, dayCap, monthCap: mCap }) {
  const d = decide({ total: day, mode, expected, cap: dayCap, period: "day" });
  const m = decide({ total: month, mode, expected, cap: mCap, period: "month" });
  if (!d.ok) return d;
  if (!m.ok) return m;
  return { ok: true, msg: `${d.msg} ${m.msg} This ${mode} run is expected to cost about $${expected.toFixed(2)}.` };
}

/**
 * Tonight's final plan within the caps. (pure)
 * plan = tools/suite-plan.cjs --night: { suite: { mode: full|sample|off, kind, lastFull, why } }.
 * Every paid suite starts as a sample; if even that doesn't fit, every paid suite is blocked. Then suites asking for
 * a full run are upgraded one by one while the night still fits both caps: after a failure first, then the one
 * whose last green full run is oldest. A suite that doesn't fit runs as a sample, and says why. Totals that can't
 * be read: samples only (a full run never goes ahead on an unknown total).
 * Returns { modes: { suite: mode }, whys: { suite: why }, msg }.
 */
function nightlyPlan({ day, month, plan, dayCap, monthCap: mCap }) {
  const modes = {};
  const whys = {};
  const paid = [];
  for (const [s, p] of Object.entries(plan || {})) {
    if (p.mode === "off") (modes[s] = "off"), (whys[s] = p.why);
    else paid.push(s);
  }
  if (!paid.length) return { modes, whys, msg: "Off night: no paid real-AI runs." };
  let cost = expectedCost("sample", paid);
  const base = decideBoth({ day, month, mode: "sample", expected: cost, dayCap, monthCap: mCap });
  if (!base.ok) {
    for (const s of paid) (modes[s] = "blocked"), (whys[s] = `blocked by the budget: ${base.msg}`);
    return { modes, whys, msg: `No real-AI suites tonight. ${base.msg}` };
  }
  for (const s of paid) (modes[s] = "sample"), (whys[s] = plan[s].why);
  const rank = (s) => (plan[s].kind === "failure" ? 0 : 1);
  const wants = paid.filter((s) => plan[s].mode === "full").sort((a, b) => rank(a) - rank(b) || String(plan[a].lastFull || "").localeCompare(String(plan[b].lastFull || "")) || a.localeCompare(b));
  const full = [];
  const down = [];
  for (const s of wants) {
    const extra = expectedCost("full", [s]) - expectedCost("sample", [s]);
    const d = decideBoth({ day, month, mode: "full", expected: cost + extra, dayCap, monthCap: mCap });
    if (d.ok) {
      cost += extra;
      modes[s] = "full";
      whys[s] = plan[s].why;
      full.push(s);
    } else {
      down.push(s);
      whys[s] = `${plan[s].why}; DOWNGRADED to a sample: a full run doesn't fit the budget tonight (${d.msg})`;
    }
  }
  const forced = wants.some((s) => plan[s].kind === "forced");
  const lines = [`Tonight: full ${full.length ? full.join(", ") : "none"}; samples ${paid.filter((s) => modes[s] === "sample").join(", ") || "none"}. Expected cost about $${cost.toFixed(2)}.`];
  if (down.length) lines.push(`${forced ? "A full run of everything was asked for, but" : "Asked for a full run but"} DOWNGRADED to samples (budget): ${down.join(", ")}.`);
  lines.push(base.msg);
  return { modes, whys, msg: lines.join(" ") };
}

// ---------- runs still going: their expected cost is reserved ----------
// A job's cost record is uploaded when it ends, so a run still going isn't in the totals yet. Its real-AI jobs that
// are queued or running count at their expected cost (the same table), so two overlapping pushes can't both
// spend the same headroom. The run asking is left out (it prices its own plan).

/** The workflows that make real-AI calls. */
const AI_WORKFLOWS = ["writing-eval", "sweep-eval", "student-eval", "nightly", "checks", "preflight-eval"];

/** Jobs that make no real-AI calls, by workflow (exact names, or a prefix ending in "/ "). Anything else in a
 *  real-AI workflow is priced: from the table when its name says the suite, else at least UNKNOWN_JOB. */
const FREE_JOBS = {
  "writing-eval": ["eval paths changed", "full-evals label off after a push", "full evals passed"],
  "sweep-eval": ["eval paths changed", "sweep passed in full"],
  "student-eval": ["eval paths changed"],
  nightly: ["gate", "unit", "mac-build", "report", "on-device / "],
  checks: ["workflows", "build-mac"],
  "preflight-eval": [],
};
/** A job in a real-AI workflow that isn't on the free list and whose name doesn't say what it runs. */
const UNKNOWN_JOB = 1;
const isFree = (workflow, name) => (FREE_JOBS[workflow] || []).some((f) => (f.endsWith("/ ") ? name.startsWith(f) : name === f));

/** What one queued or running job is expected to cost, from its workflow and job name. 0 only for a job on the
 *  free list; otherwise the table's price, and never less than $1 for a name it doesn't recognize. (pure) */
function jobCost(workflow, name) {
  const n = String(name || "");
  if (isFree(workflow, n)) return 0;
  const mode = (m) => (m === "PR slice" ? "pr" : m === "full" || m === "partial" ? "full" : null);
  let m;
  if (workflow === "writing-eval" && (m = n.match(/^bench \(([\w-]+), (PR slice|full|partial)\)$/))) return expectedCost(mode(m[2]), [m[1]]);
  if (workflow === "sweep-eval" && (m = n.match(/^sweep \((PR slice|full|partial)\)$/))) return expectedCost(mode(m[1]), ["sweep"]);
  if (workflow === "student-eval" && (m = n.match(/^student \((PR slice|full|partial)\)$/))) return expectedCost(mode(m[1]), ["student", "crowd"]);
  // a nightly suite's job is named after the suite; its mode isn't in the name, so it counts as full (the safe side)
  if (workflow === "nightly" && Object.prototype.hasOwnProperty.call(EXPECTED.full, n)) return expectedCost("full", [n]);
  if (workflow === "checks" && n === "checks") return expectedCost("pr", ["router"]);
  if (workflow === "preflight-eval" && n === "preflight") return BY_HAND.aevos; // (its name doesn't say which bench: the dearer one)
  if (workflow === "preflight-eval" && n === "rooms") return BY_HAND.rooms;
  if (workflow === "preflight-eval" && n === "measure") return BY_HAND.measure;
  if (workflow === "preflight-eval" && n === "small") return BY_HAND.small;
  return UNKNOWN_JOB;
}

/** The job that decides what a run will pay for; until it is done, the run's paid jobs may not exist yet. */
const PLAN_JOB = { "writing-eval": "eval paths changed", "sweep-eval": "eval paths changed", "student-eval": "eval paths changed", nightly: "gate" };
/** The jobs a plan job starts (their names before and after the matrix is filled in). */
const PAID_PREFIX = { "writing-eval": "bench (", "sweep-eval": "sweep (", "student-eval": "student (", nightly: null };

/**
 * The most a run of this workflow can still spend before its paid jobs exist. (pure)
 * A PR bench workflow: the full price of all its suites for a run by hand, or a pull_request run whose PR carries
 * the "full-evals" label now (the run listing doesn't say whether the run came from adding the label; labels
 * unknown, e.g. a fork's PR: full, the safe side); else the slice price. The nightly: nothing on a scheduled off
 * night (Tue/Thu/Sat), else every suite in full (the most tonight's plan can ask for).
 */
function worstCase(run, now = Date.now()) {
  const full = run.event === "workflow_dispatch" || (run.event === "pull_request" && (!Array.isArray(run.labels) || run.labels.includes("full-evals")));
  if (run.name === "writing-eval") return expectedCost(full ? "full" : "pr", ["writing", "doc", "classes", "assignments", "area", "guide"]);
  if (run.name === "sweep-eval") return expectedCost(full ? "full" : "pr", ["sweep"]);
  if (run.name === "student-eval") return expectedCost(full ? "full" : "pr", ["student", "crowd"]);
  if (run.name === "nightly") {
    const day = new Date(now).toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" });
    if (run.event === "schedule" && ["Tue", "Thu", "Sat"].includes(day)) return 0;
    return expectedCost("full", Object.keys(EXPECTED.full));
  }
  return 0;
}

/**
 * What one run still going reserves. (pure) run = { name, event, jobs: [{ name, status }] }.
 * Before its plan job is done, or after it but before its paid jobs show up: the worst case for the workflow.
 * A plan that started nothing leaves its paid job skipped under the unfilled name ("bench (${{ matrix.bench }}...")
 * or, in the nightly, its suite jobs skipped: then only the unfinished jobs count.
 */
function runReserve(run, now = Date.now()) {
  const jobs = run.jobs || [];
  const plan = PLAN_JOB[run.name];
  const unfinished = jobs.filter((j) => j && j.status !== "completed");
  const priced = unfinished.reduce((n, j) => n + jobCost(run.name, j.name), 0);
  if (!plan) return priced;
  const planJob = jobs.find((j) => j && j.name === plan);
  if (!planJob || planJob.status !== "completed") return Math.max(priced, worstCase(run, now));
  // the plan is done: are its paid jobs listed yet (filled-in names), or skipped (unfilled name, completed)?
  const prefix = PAID_PREFIX[run.name];
  const paid = jobs.filter((j) => j && !isFree(run.name, j.name) && (prefix ? j.name.startsWith(prefix) : j.name !== plan));
  if (!paid.length) return Math.max(priced, worstCase(run, now));
  return priced;
}

/** The reserve for runs still going: runs = [{ id, name, event, jobs: [{ name, status }] }]. (pure) */
function inflightCost(runs, currentRunId = "", now = Date.now()) {
  let usd = 0;
  for (const r of runs || []) {
    if (!r || String(r.id) === String(currentRunId) || !AI_WORKFLOWS.includes(r.name)) continue;
    usd += runReserve(r, now);
  }
  return usd;
}

/** The repo's queued and running real-AI runs with their jobs, from the API (every page). Throws when they can't be
 *  listed. */
function listInflight(repo, currentRunId = "") {
  const gh = (path, jq) => execFileSync("gh", ["api", path, "--paginate", "--jq", jq], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120e3 });
  const runs = [];
  for (const status of ["in_progress", "queued", "waiting", "pending", "requested"]) {
    const txt = gh(`repos/${repo}/actions/runs?status=${status}&per_page=100`, ".workflow_runs[] | {id, name, event, pr: (.pull_requests[0].number // null)}");
    for (const l of txt.split("\n")) if (l.trim()) runs.push(JSON.parse(l));
  }
  const seen = new Set();
  const out = [];
  for (const r of runs) {
    if (seen.has(r.id) || String(r.id) === String(currentRunId) || !AI_WORKFLOWS.includes(r.name)) continue;
    seen.add(r.id);
    const jobs = gh(`repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`, ".jobs[] | {name, status}").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    // the PR's labels now (full-evals on = a full run may be coming); no PR number: unknown (priced full)
    const labels = r.event === "pull_request" && r.pr ? gh(`repos/${repo}/issues/${r.pr}/labels?per_page=100`, ".[].name").split("\n").filter((l) => l.trim()) : null;
    out.push({ ...r, jobs, labels });
  }
  return out;
}

/** Totals with the reserve added; a reserve that couldn't be read makes both unreadable. (pure) */
function withReserve({ day, month }, reserve) {
  if (reserve === null || reserve === undefined || !isFinite(reserve)) return { day: null, month: null };
  return { day: day === null ? null : day + reserve, month: month === null ? null : month + reserve };
}

/** The start of this Chicago month, as a time (a day early: a margin for the time zone). (pure) */
function monthStart(now = Date.now()) {
  const [y, m] = chicagoDay(now).split("-").map(Number);
  return Date.UTC(y, m - 1, 1) - 864e5;
}

/**
 * This month's artifacts from the API, newest first, until the month's start. Returns { items, from }: `from` is
 * how far back the list is complete (the month's start when it got there). null when they can't be listed.
 */
function listMonth(repo, now = Date.now()) {
  const out = [];
  const stopBefore = monthStart(now);
  for (let page = 1; page <= 100; page++) {
    let items;
    try {
      const txt = execFileSync("gh", ["api", `repos/${repo}/actions/artifacts?per_page=100&page=${page}`, "--jq", ".artifacts[] | {name, created_at}"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60e3 });
      items = txt.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    } catch (e) {
      console.error(`Couldn't list artifacts: ${String(e.message || e).slice(0, 200)}`);
      return out.length ? { items: out, from: Math.min(...out.map((a) => Date.parse(a.created_at) || Infinity)) } : null;
    }
    out.push(...items);
    if (items.length < 100) return { items: out, from: -Infinity };
    const oldest = Math.min(...items.map((a) => Date.parse(a.created_at) || 0));
    if (oldest < stopBefore) return { items: out, from: -Infinity };
  }
  // 10,000 artifacts this month and not at its start yet: the month's total can't be trusted, today's may be
  console.error("Too many artifacts to count this month's spend safely.");
  return { items: out, from: Math.min(...out.map((a) => Date.parse(a.created_at) || Infinity)) };
}

/** Today's and this month's totals from a listing (null = that one couldn't be read completely). (pure) */
function totals(list, now = Date.now()) {
  if (!list) return { day: null, month: null };
  try {
    return totalsOf(list, now);
  } catch (e) {
    console.error(`Couldn't add up the spend: ${e.message}`);
    return { day: null, month: null };
  }
}
function totalsOf(list, now) {
  const [y, m, d] = chicagoDay(now).split("-").map(Number);
  const dayStart = Date.UTC(y, m - 1, d) - 864e5; // a day early: the margin for the time zone
  return { day: list.from <= dayStart ? todayTotal(list.items, now) : null, month: list.from <= monthStart(now) ? monthTotal(list.items, now) : null };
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
      const arg = cmd === "check" ? a[1] : a[0];
      suites = JSON.parse(cmd === "nightly" && arg && fs.existsSync(arg) ? fs.readFileSync(arg, "utf8") : arg);
    } catch {}
    const repo = process.env.GITHUB_REPOSITORY || "";
    let list = null;
    try {
      list = repo ? listMonth(repo) : null;
    } catch (e) {
      console.error(`Couldn't list the cost records: ${e.message}`);
    }
    // runs still going (not this one): their expected cost, reserved. Can't list them: totals unreadable
    let reserve = null;
    try {
      reserve = repo ? inflightCost(listInflight(repo, process.env.GITHUB_RUN_ID || ""), process.env.GITHUB_RUN_ID || "") : null;
      if (reserve) console.error(`Reserved for real-AI jobs still running or queued: $${reserve.toFixed(2)}`);
    } catch (e) {
      console.error(`Couldn't list the runs still going: ${String(e.message || e).slice(0, 200)}`);
    }
    const { day, month } = withReserve(totals(list), reserve);
    const caps = { dayCap: dailyCap(), monthCap: monthCap() };
    if (cmd === "check") {
      const d = decideBoth({ day, month, mode: a[0], expected: expectedCost(a[0], suites), ...caps });
      console.log(d.ok ? d.msg : `::error::${d.msg}`);
      summary(d.msg);
      process.exit(d.ok ? 0 : 1);
    }
    // suites = tools/suite-plan.cjs --night output (a file path or the JSON itself)
    const n = nightlyPlan({ day, month, plan: suites, ...caps });
    console.error(n.msg);
    summary(n.msg);
    for (const [k, v] of Object.entries(n.whys)) summary(`- ${k}: ${n.modes[k]}. ${v}`);
    process.stdout.write(`modes=${JSON.stringify(n.modes)}\nwhys=${JSON.stringify(n.whys)}\n`);
  } else {
    console.error("usage: daily-spend.cjs name|check|nightly ...");
    process.exit(2);
  }
}

module.exports = { DAY_RAISES, runReserve, worstCase, FREE_JOBS, UNKNOWN_JOB, jobCost, inflightCost, withReserve, AI_WORKFLOWS, nightlyPlan, EXPECTED, SAMPLE_SHARE, expectedCost, logTotal, artifactName, costFromName, chicagoDay, todayTotal, monthTotal, totals, monthStart, dailyCap, monthCap, decide, decideBoth, PREFIX };
