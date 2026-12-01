// Writes status/<suite>.json for one nightly suite from its log and cost file. Plain Node, no install.
// Usage: node tools/nightly-status.cjs <suite> <exit code> <seconds> [run.log] [cost.jsonl]
// (Kept out of the workflow's inline shell: a quote in an inline script once broke every suite.)
const fs = require("fs");

function status(suite, code, seconds, logText, costText) {
  const log = String(logText || "").split("\n");
  const fails = log.filter((l) => /^\s*(?:(?:FAIL|MISS)\b|[✗×]\s)/.test(l)).slice(0, 15);
  // an explicit "SCORE <pass> <total>" line wins; else the last line that looks like a score
  const explicit = [...log].reverse().find((l) => /^\s*SCORE\s+\d+\s+\d+/.test(l));
  const score = explicit || [...log].reverse().find((l) => /\d+\s*\/\s*\d+|\d+ of \d+|%|passed|failed/i.test(l)) || "";
  let usd = 0, calls = 0;
  for (const l of String(costText || "").split("\n")) {
    if (!l.trim()) continue;
    try { usd += JSON.parse(l).usd || 0; calls++; } catch {}
  }
  return { suite, ok: Number(code) === 0, seconds: Number(seconds) || 0, score: score.replace(/\x1b\[[0-9;]*m/g, "").trim().slice(0, 200), cost_usd: Math.round(usd * 1e4) / 1e4, ai_calls: calls, fails, tail: log.slice(-25).join("\n") };
}

if (require.main === module) {
  const [suite, code, secs, logFile = "run.log", costFile = process.env.MILO_COST_LOG || ""] = process.argv.slice(2);
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  fs.mkdirSync("status", { recursive: true });
  fs.writeFileSync(`status/${suite}.json`, JSON.stringify(status(suite, code, secs, read(logFile), costFile ? read(costFile) : "")));
}
module.exports = { status };
