// Turns the nightly status files into one short report. Plain Node, no install needed.
// Usage: node tools/nightly-report.cjs <artifacts folder>
const fs = require("fs");
const path = require("path");

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    // status/<suite>.json, or right at the top of an artifact when status/ was its only folder
    // (upload-artifact drops that folder then: the Mac job's art/nightly-mac/mac.json and mac-smoke.json)
    else if (/[\\/](status|nightly-[^\\/]+)[\\/][^\\/]+\.json$/.test(p)) out.push(p);
  }
  return out;
}

function rowsOf(dir) {
  return walk(dir)
    .map((p) => {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8"));
      } catch {
        return null;
      }
    })
    .filter((r) => r && typeof r.suite === "string") // only status files (an eval's own results JSON can sit next to them)
    .sort((a, b) => Number(a.ok) - Number(b.ok) || a.suite.localeCompare(b.suite));
}

const money = (n) => (typeof n === "number" ? `$${n.toFixed(2)}` : "");
/** pass/total from a score line: an explicit "SCORE p t", else the last "x/y" or "x of y". null when there's none. */
function passTotal(score) {
  const str = String(score || "");
  const ex = str.match(/SCORE\s+(\d+)\s+(\d+)/);
  const all = ex ? [ex] : [...str.matchAll(/(\d+)\s*(?:\/|\bof\b)\s*(\d+)/g)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  const pass = Number(m[1]), total = Number(m[2]);
  return total > 0 && pass <= total ? { pass, total } : null;
}

/** Suites the nightly should always report. A missing one is a failure, never silence. */
const EXPECTED = (process.env.NIGHTLY_EXPECTED || "").split(",").map((x) => x.trim()).filter(Boolean);
function withMissing(rows, expected = EXPECTED) {
  const have = new Set(rows.map((r) => r.suite));
  const missing = expected.filter((x) => !have.has(x)).map((suite) => ({ suite, ok: false, seconds: 0, score: "NO RESULT (the job crashed or never ran)", fails: ["MISSING: no status file for this suite"], tail: "" }));
  return [...missing, ...rows];
}

/** One machine-readable line per night: what the scorecard history (reliability-data branch) stores. */
/** Share of input tokens that came from the prompt cache, 0..1, or null with no tokens. (pure) */
function cacheShare(t) {
  if (!t) return null;
  const all = (t.in || 0) + (t.read || 0) + (t.write || 0);
  return all ? Math.round(((t.read || 0) / all) * 1000) / 1000 : null;
}

function scorecard(rows, meta = {}) {
  // mode/hash/cases: how the suite ran (full, or tonight's sample) and the hash of its inputs, which
  // tools/suite-plan.cjs reads back to decide whether the next night may sample it
  const suites = rows.map((r) => ({
    suite: r.suite,
    ok: !!r.ok,
    ...(passTotal(r.score) || {}),
    seconds: r.seconds || 0,
    cost_usd: r.cost_usd ?? null,
    ai_calls: r.ai_calls ?? null,
    ...(r.stream_usd ? { stream_usd: r.stream_usd } : {}),
    ...(cacheShare(r.tokens) !== null ? { cache: cacheShare(r.tokens) } : {}),
    mode: r.mode || "full",
    ...(r.cases ? { cases: r.cases } : {}),
    ...(r.hash ? { hash: r.hash } : {}),
    ...(r.groups && typeof r.groups === "object" ? { groups: r.groups } : {}),
  }));
  const cost = suites.reduce((n, x) => n + (x.cost_usd || 0), 0);
  // policy: the nightly schedule this night ran under (tools/suite-plan.cjs POLICY reads only these lines)
  return { date: meta.date || new Date().toISOString(), policy: "nightly-v2", sha: meta.sha || "", run: meta.run || "", suites_passed: suites.filter((x) => x.ok).length, suites_total: suites.length, cost_usd: Math.round(cost * 1e4) / 1e4, suites };
}

/**
 * A suite that did not run tonight by plan (an off night). Its "ok" is not a result. A budget-blocked suite is
 * different: it fails on purpose, so it stays a failure everywhere. (pure)
 */
const notRun = (r) => !!r && r.mode === "off" && !!r.ok;

/** Better / worse vs the previous night, per suite. Plain lines for the report. */
function compare(prev, cur) {
  if (!prev || !Array.isArray(prev.suites)) return ["First night on the scorecard: nothing to compare yet."];
  const before = new Map(prev.suites.map((x) => [x.suite, x]));
  const out = [];
  for (const x of cur.suites) {
    const b = before.get(x.suite);
    if (!b) { out.push(`- ${x.suite}: new`); continue; }
    // an off night ran nothing: it is never better or worse, but a failure from its last run stays visible.
    // A budget-blocked last run never started, so it is named as blocked, not as a test failure (Dec 8).
    const wasBlocked = b.mode === "blocked" && !b.ok;
    if (notRun(x)) {
      if (wasBlocked) out.push(`- ${x.suite}: not run tonight (off night); its last run was blocked by the budget (no test result)`);
      else if (!b.ok) out.push(`- ${x.suite}: not run tonight (off night); still failing from its last run`);
      continue;
    }
    const tag = x.mode === "sample" ? " (tonight: a sample)" : "";
    if (notRun(b)) { if (!x.ok) out.push(`- ${x.suite}: FAILING (last night was an off night)`); continue; }
    // after a blocked night: tonight's result is reported as it is, never silently (a failure fell through to
    // "No change in any suite" before) and never as "better" (nothing had failed). Blocked tonight stays WORSE
    // after a pass (below): it fails on purpose.
    if (wasBlocked) {
      if (x.mode === "blocked" && !x.ok) out.push(`- ${x.suite}: BLOCKED by the budget again (no test result)`);
      else if (!x.ok) out.push(`- ${x.suite}: FAILING (last night was blocked by the budget)`);
      else out.push(`- ${x.suite}: passing (last night was blocked by the budget)`);
      continue;
    }
    if (b.ok && !x.ok) out.push(`- ${x.suite}: WORSE (was passing)`);
    else if (!b.ok && x.ok) out.push(`- ${x.suite}: better (now passing)`);
    else if (x.total && b.total && x.pass / x.total < b.pass / b.total - 1e-9) out.push(`- ${x.suite}: worse ${b.pass}/${b.total} -> ${x.pass}/${x.total}${tag}`);
    else if (x.total && b.total && x.pass / x.total > b.pass / b.total + 1e-9) out.push(`- ${x.suite}: better ${b.pass}/${b.total} -> ${x.pass}/${x.total}${tag}`);
  }
  for (const b of prev.suites) if (!cur.suites.some((x) => x.suite === b.suite)) out.push(`- ${b.suite}: MISSING tonight`);
  // groups (the crowd's personas, tasks and tricks): one that passed last time it ran and fails tonight
  for (const x of cur.suites) {
    const b = before.get(x.suite);
    if (!x.groups || !b || !b.groups || notRun(x)) continue;
    for (const [g, [p, t]] of Object.entries(x.groups)) {
      const w = b.groups[g];
      if (w && w[1] > 0 && w[0] === w[1] && p < t) out.push(`- ${x.suite} ${g}: WORSE (passed last night)`);
    }
  }
  return out.length ? out : ["No change in any suite."];
}

/** The cost of the suite's most recent FULL night in the history, or null. (pure) */
function lastFullCost(history, suite) {
  for (let i = (history || []).length - 1; i >= 0; i--) {
    const x = (history[i].suites || []).find((y) => y.suite === suite);
    if (x && (x.mode || "full") === "full" && typeof x.cost_usd === "number" && x.cost_usd > 0) return x.cost_usd;
  }
  return null;
}

/**
 * One line: the nightly's AI spend over the last 7 days (tonight plus the history lines of the 6 days before),
 * streamed calls included, and the month that rate makes. PR runs are not in it (they aren't on the scorecard). (pure)
 */
function weekLine(rows, history, now = Date.now()) {
  const usdOf = (s) => (typeof s.cost_usd === "number" ? s.cost_usd : 0) + (typeof s.stream_usd === "number" ? s.stream_usd : 0);
  const tonight = rows.reduce((n, r) => n + usdOf(r), 0);
  const since = now - 6.5 * 864e5;
  const past = (history || []).filter((c) => c && Array.isArray(c.suites) && Date.parse(c.date) >= since && Date.parse(c.date) < now);
  const usd = tonight + past.reduce((n, c) => n + c.suites.reduce((m, s) => m + usdOf(s), 0), 0);
  const nights = past.length + 1;
  return `Last 7 days, nightly only: ${money(usd)} over ${nights} night${nights === 1 ? "" : "s"} (about ${money((usd / nights) * 30)} a month at that rate). PR runs are not counted here.`;
}

/** Lines on tonight's AI spend: per suite, what ran (full or sampled) and what sampling saved. (pure) */
function costLines(rows, history) {
  const ai = rows.filter((r) => typeof r.cost_usd === "number" && (r.cost_usd > 0 || r.mode === "sample"));
  const sampled = rows.filter((r) => r.mode === "sample");
  const total = rows.reduce((n, r) => n + (r.cost_usd || 0), 0);
  const stream = rows.reduce((n, r) => n + (r.stream_usd || 0), 0);
  const out = [`Measured AI cost of Milo's own non-streaming calls: ${money(total)}${stream ? `, plus ${money(stream)} of streamed calls` : ""}. The fake student's harness models count inside "student".`];
  try {
    out.push("", weekLine(rows, history));
  } catch {}
  const skipped = rows.filter(notRun);
  const blocked = rows.filter((r) => r.mode === "blocked");
  if (skipped.length) out.push("", `Off night, not run (nothing paid): ${skipped.map((r) => r.suite).join(", ")}.`);
  if (blocked.length) out.push("", `Blocked by the budget (counted as failing): ${blocked.map((r) => r.suite).join(", ")}.`);
  if (!sampled.length && !skipped.length && !blocked.length) out.push("", "Every suite ran in full tonight.");
  else if (sampled.length) {
    let saved = 0;
    out.push("", `Sampled tonight (20% of each category; full runs on Sunday and after any failure):`, "");
    for (const r of sampled) {
      const full = lastFullCost(history, r.suite);
      if (full !== null) saved += Math.max(0, full - (r.cost_usd || 0));
      out.push(`- ${r.suite}: ${r.cases || "?"} cases, ${money(r.cost_usd || 0)}${full !== null ? ` (full run ${money(full)})` : ""}${r.why ? `. ${r.why}` : ""}`);
    }
    out.push("", `Saved by sampling tonight: about ${money(saved)}.`);
  }
  if (ai.length) {
    // "Last full" is the suite's previous full night (older history lines count as full): the before/after of
    // any cost change shows up here on its own, the first night it runs
    out.push("", "| Suite | Run | Cost | Last full | Streamed | Cache share of input |", "|---|---|---|---|---|---|");
    for (const r of ai) {
      const lf = lastFullCost(history, r.suite);
      out.push(`| ${r.suite} | ${r.mode || "full"}${r.cases ? ` ${r.cases}` : ""} | ${money(r.cost_usd)} | ${lf === null ? "" : money(lf)} | ${r.stream_usd ? money(r.stream_usd) : ""} | ${cacheShare(r.tokens) === null ? "" : `${Math.round(cacheShare(r.tokens) * 100)}%`} |`);
    }
  }
  return out;
}

function build(dir, prev, expected = EXPECTED, history = prev ? [prev] : []) {
  const rows = withMissing(rowsOf(dir), expected);
  if (!rows.length) return "# Milo nightly: NO RESULTS\n\nNo suite wrote a status file. The nightly itself is broken: check the run's job logs.\n";
  const bad = rows.filter((r) => !r.ok);
  const ran = rows.filter((r) => !notRun(r));
  const when = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
  const lines = [`# Milo nightly: ${bad.length ? `${bad.length} failing` : ran.length ? "all green" : "nothing ran (all off)"}`, ``, ran.length === rows.length ? `${when} CT. ${rows.length - bad.length} of ${rows.length} passed.` : `${when} CT. ${ran.length - bad.length} of ${ran.length} run passed; ${rows.length - ran.length} off tonight (not run).`, ``, `| Test | Result | Score | Run | Time | AI cost |`, `|---|---|---|---|---|---|`];
  for (const r of rows) lines.push(`| ${r.suite} | ${notRun(r) ? "not run" : r.ok ? "pass" : "**FAIL**"} | ${(r.score || "").replace(/\|/g, "/")} | ${r.mode === "sample" ? `sample ${r.cases || ""}`.trim() : r.mode === "pr" ? "PR slice" : r.mode === "blocked" ? "blocked (budget)" : r.mode === "off" ? "off night" : "full"} | ${Math.round(r.seconds / 60)}m | ${money(r.cost_usd)} |`);
  let vs;
  const card = scorecard(rows);
  try { vs = compare(prev, card); } catch (e) { vs = [`Scorecard comparison unavailable (${e.message}).`]; }
  let cost;
  try { cost = costLines(rows, history); } catch (e) { cost = [`Cost summary unavailable (${e.message}).`]; }
  lines.push(``, `## AI cost`, ``, ...cost, ``, `## vs last night`, ``, ...vs);
  for (const r of bad) {
    lines.push(``, `## ${r.suite}`, ``);
    const failedGroups = Object.entries(r.groups || {}).filter(([, v]) => Array.isArray(v) && v[0] < v[1]).map(([g]) => g);
    if (failedGroups.length) lines.push(`Failing groups: ${failedGroups.join(", ")}`, ``);
    if (r.fails && r.fails.length) for (const f of r.fails) lines.push(`- ${f.trim()}`);
    lines.push(``, "```", (r.tail || "").slice(-2500), "```");
  }
  return lines.join("\n") + "\n";
}

// node tools/nightly-report.cjs <art> [previous scorecard.jsonl] [--card out.json]
// Always prints a report, even if the history or the card can't be read or written.
if (require.main === module) {
  const args = process.argv.slice(2);
  const dir = args[0] || "art";
  const hist = args[1] && !args[1].startsWith("--") ? args[1] : "";
  let prev = null;
  let history = [];
  try {
    const lines = fs.readFileSync(hist, "utf8").split("\n").filter((l) => l.trim());
    prev = lines.length ? JSON.parse(lines[lines.length - 1]) : null;
    for (const l of lines) try { const c = JSON.parse(l); if (c && Array.isArray(c.suites)) history.push(c); } catch {}
  } catch {}
  if (!EXPECTED.length) console.error("WARNING: NIGHTLY_EXPECTED is empty: a missing suite would not show as a failure.");
  process.stdout.write(build(dir, prev, EXPECTED, history));
  const i = args.indexOf("--card");
  if (i >= 0) {
    try {
      const card = scorecard(withMissing(rowsOf(dir)), { sha: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID });
      card.event = process.env.GITHUB_EVENT_NAME || "";
      // only a complete night goes into the history: a broken nightly must not poison tomorrow's comparison
      const missing = withMissing(rowsOf(dir)).filter((r) => (r.fails || [])[0] === "MISSING: no status file for this suite").length;
      if (card.suites_total > 0 && missing === 0) fs.writeFileSync(args[i + 1], JSON.stringify(card) + "\n");
      else console.error("Scorecard not written: incomplete night.");
    } catch (e) {
      console.error(`Scorecard not written: ${e.message}`);
    }
  }
}
module.exports = { build, scorecard, compare, passTotal, rowsOf, withMissing, costLines, lastFullCost, cacheShare, weekLine };
