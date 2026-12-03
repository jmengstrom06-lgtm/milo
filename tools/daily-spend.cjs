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
// Fail closed: if the artifacts can't be listed, only small runs go ahead (a PR slice, a nightly sample, the
// router eval); a full run never does.
//
// Usage:
//   node tools/daily-spend.cjs name <cost.jsonl> <run id> <attempt> <job key>   -> the artifact name
//   node tools/daily-spend.cjs check <mode> <suites json>   (needs GH_TOKEN, GITHUB_REPOSITORY)
//        exit 0 = go ahead; 1 = blocked (the ::error:: line says why)
//   node tools/daily-spend.cjs nightly <plan json>   {suite: full|sample|off} (or a list, all full)
//        -> budget=full|sample|blocked (for $GITHUB_OUTPUT): "full" = tonight's plan as is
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
/** The daily cap: MILO_DAILY_MAX_USD, else $5. A bad value means the default, never "no cap". (pure) */
const dailyCap = (env = process.env) => capOf(env.MILO_DAILY_MAX_USD, DAILY_DEFAULT);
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

/** What tonight's plan is expected to cost: { suite: "full" | "sample" | "off" }. (pure) */
function planCost(modes) {
  return Object.entries(modes || {}).reduce((n, [s, m]) => n + (m === "off" ? 0 : expectedCost(m === "sample" ? "sample" : "full", [s])), 0);
}

/**
 * For the nightly: tonight's plan if it fits, else samples (no full runs) if they fit, else blocked. (pure)
 * modes = each suite's planned mode (tools/suite-plan.cjs); suites = a plain list, priced as all full.
 */
function nightlyBudget({ day, month, suites, modes, dayCap, monthCap: mCap }) {
  const plan = modes || Object.fromEntries((suites || []).map((s) => [s, "full"]));
  const paid = Object.keys(plan).filter((s) => plan[s] !== "off");
  const hasFull = paid.some((s) => plan[s] !== "sample");
  const full = decideBoth({ day, month, mode: hasFull ? "full" : "sample", expected: planCost(plan), dayCap, monthCap: mCap });
  if (full.ok) return { budget: "full", msg: full.msg };
  const sample = decideBoth({ day, month, mode: "sample", expected: expectedCost("sample", paid), dayCap, monthCap: mCap });
  if (sample.ok) return { budget: "sample", msg: `${full.msg} Tonight: samples only. ${sample.msg}` };
  return { budget: "blocked", msg: sample.msg };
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
      suites = JSON.parse(cmd === "check" ? a[1] : a[0]);
    } catch {}
    const repo = process.env.GITHUB_REPOSITORY || "";
    const { day, month } = totals(repo ? listMonth(repo) : null);
    const caps = { dayCap: dailyCap(), monthCap: monthCap() };
    if (cmd === "check") {
      const d = decideBoth({ day, month, mode: a[0], expected: expectedCost(a[0], suites), ...caps });
      console.log(d.ok ? d.msg : `::error::${d.msg}`);
      summary(d.msg);
      process.exit(d.ok ? 0 : 1);
    }
    // a list = price every suite as full; an object = tonight's plan per suite
    const n = Array.isArray(suites) ? nightlyBudget({ day, month, suites, ...caps }) : nightlyBudget({ day, month, modes: suites, ...caps });
    console.error(n.msg);
    summary(n.msg);
    process.stdout.write(`budget=${n.budget}\n`);
  } else {
    console.error("usage: daily-spend.cjs name|check|nightly ...");
    process.exit(2);
  }
}

module.exports = { planCost, EXPECTED, SAMPLE_SHARE, expectedCost, logTotal, artifactName, costFromName, chicagoDay, todayTotal, monthTotal, totals, monthStart, dailyCap, monthCap, decide, decideBoth, nightlyBudget, PREFIX };
