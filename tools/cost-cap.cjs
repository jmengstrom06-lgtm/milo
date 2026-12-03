// The end-of-job half of the spend guard: adds up the job's cost log (every AI call, streamed or not, the same
// lines tools/nightly-status.cjs turns into cost_usd) and FAILS the job if it is over MILO_EVAL_MAX_USD.
// The bench itself already stops at the cap (src/main/evalSpendCap.ts); this catches anything that slipped past
// (several processes, a crash). Plain Node, no install.
// Usage: node tools/cost-cap.cjs <cost.jsonl> <cap dollars>   (exit 1 = over the cap, or no valid cap given)
const fs = require("fs");

/** Dollars in a cost log. Bad lines are skipped. (pure; the same sum as evalSpendCap.ts costLogTotal) */
function total(text) {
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

/** ok + the line for the job summary. A missing or bad cap fails (a guard that isn't set is not a guard). (pure) */
function check(text, capArg) {
  const cap = Number(String(capArg ?? "").trim());
  const usd = total(text);
  if (!String(capArg ?? "").trim() || !isFinite(cap) || cap <= 0) return { ok: false, usd, line: `AI cost this job: $${usd.toFixed(2)}. No valid cap given (MILO_EVAL_MAX_USD="${capArg ?? ""}"): failing safe.` };
  if (usd > cap) return { ok: false, usd, line: `AI cost this job: $${usd.toFixed(2)}, OVER its $${cap.toFixed(2)} cap (MILO_EVAL_MAX_USD). The job fails.` };
  return { ok: true, usd, line: `AI cost this job: $${usd.toFixed(2)} of its $${cap.toFixed(2)} cap.` };
}

if (require.main === module) {
  const [file, cap] = process.argv.slice(2);
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {}
  const r = check(text, cap);
  console.log(r.ok ? r.line : `::error::${r.line}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${r.line}\n`);
    } catch {}
  }
  process.exit(r.ok ? 0 : 1);
}
module.exports = { total, check };
