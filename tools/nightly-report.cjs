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
function scorecard(rows, meta = {}) {
  const suites = rows.map((r) => ({ suite: r.suite, ok: !!r.ok, ...(passTotal(r.score) || {}), seconds: r.seconds || 0, cost_usd: r.cost_usd ?? null, ai_calls: r.ai_calls ?? null }));
  const cost = suites.reduce((n, x) => n + (x.cost_usd || 0), 0);
  return { date: meta.date || new Date().toISOString(), sha: meta.sha || "", run: meta.run || "", suites_passed: suites.filter((x) => x.ok).length, suites_total: suites.length, cost_usd: Math.round(cost * 1e4) / 1e4, suites };
}

/** Better / worse vs the previous night, per suite. Plain lines for the report. */
function compare(prev, cur) {
  if (!prev || !Array.isArray(prev.suites)) return ["First night on the scorecard: nothing to compare yet."];
  const before = new Map(prev.suites.map((x) => [x.suite, x]));
  const out = [];
  for (const x of cur.suites) {
    const b = before.get(x.suite);
    if (!b) { out.push(`- ${x.suite}: new`); continue; }
    if (b.ok && !x.ok) out.push(`- ${x.suite}: WORSE (was passing)`);
    else if (!b.ok && x.ok) out.push(`- ${x.suite}: better (now passing)`);
    else if (x.total && b.total && x.pass / x.total < b.pass / b.total - 1e-9) out.push(`- ${x.suite}: worse ${b.pass}/${b.total} -> ${x.pass}/${x.total}`);
    else if (x.total && b.total && x.pass / x.total > b.pass / b.total + 1e-9) out.push(`- ${x.suite}: better ${b.pass}/${b.total} -> ${x.pass}/${x.total}`);
  }
  for (const b of prev.suites) if (!cur.suites.some((x) => x.suite === b.suite)) out.push(`- ${b.suite}: MISSING tonight`);
  return out.length ? out : ["No change in any suite."];
}

function build(dir, prev, expected = EXPECTED) {
  const rows = withMissing(rowsOf(dir), expected);
  if (!rows.length) return "# Milo nightly: NO RESULTS\n\nNo suite wrote a status file. The nightly itself is broken: check the run's job logs.\n";
  const bad = rows.filter((r) => !r.ok);
  const when = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
  const lines = [`# Milo nightly: ${bad.length ? `${bad.length} failing` : "all green"}`, ``, `${when} CT. ${rows.length - bad.length} of ${rows.length} passed.`, ``, `| Test | Result | Score | Time | AI cost |`, `|---|---|---|---|---|`];
  for (const r of rows) lines.push(`| ${r.suite} | ${r.ok ? "pass" : "**FAIL**"} | ${(r.score || "").replace(/\|/g, "/")} | ${Math.round(r.seconds / 60)}m | ${money(r.cost_usd)} |`);
  let vs;
  const card = scorecard(rows);
  try { vs = compare(prev, card); } catch (e) { vs = [`Scorecard comparison unavailable (${e.message}).`]; }
  lines.push(``, `Measured AI cost of Milo's own non-streaming calls: ${money(card.cost_usd)}. Streaming calls and harness models (fake student, judges) are not in this number yet.`, ``, `## vs last night`, ``, ...vs);
  for (const r of bad) {
    lines.push(``, `## ${r.suite}`, ``);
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
  try {
    const lines = fs.readFileSync(hist, "utf8").split("\n").filter((l) => l.trim());
    prev = lines.length ? JSON.parse(lines[lines.length - 1]) : null;
  } catch {}
  if (!EXPECTED.length) console.error("WARNING: NIGHTLY_EXPECTED is empty: a missing suite would not show as a failure.");
  process.stdout.write(build(dir, prev));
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
module.exports = { build, scorecard, compare, passTotal, rowsOf, withMissing };
