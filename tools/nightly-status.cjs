// Writes status/<suite>.json for one nightly suite from its log and cost file. Plain Node, no install.
// Usage: node tools/nightly-status.cjs <suite> <exit code> <seconds> [run.log] [cost.jsonl]
// (Kept out of the workflow's inline shell: a quote in an inline script once broke every suite.)
const fs = require("fs");

function status(suite, code, seconds, logText, costText, env = process.env) {
  const log = String(logText || "").split("\n");
  const fails = log.filter((l) => /^\s*(?:(?:FAIL|MISS)\b|[✗×]\s)/.test(l)).slice(0, 15);
  // an explicit "SCORE <pass> <total>" line wins; else the last line that looks like a score (never the SLICE line)
  const explicit = [...log].reverse().find((l) => /^\s*SCORE\s+\d+\s+\d+/.test(l));
  const score = explicit || [...log].reverse().find((l) => !/^\s*SLICE\b/.test(l) && /\d+\s*\/\s*\d+|\d+ of \d+|%|passed|failed/i.test(l)) || "";
  // cost: Milo's non-streaming calls (cost_usd, comparable with every earlier night) and streamed calls apart;
  // tokens: how much of the input came from the prompt cache
  let usd = 0, calls = 0, streamUsd = 0, streamCalls = 0;
  const tok = { in: 0, read: 0, write: 0, out: 0 };
  for (const l of String(costText || "").split("\n")) {
    if (!l.trim()) continue;
    try {
      const c = JSON.parse(l);
      if (c.stream) (streamUsd += c.usd || 0), streamCalls++;
      else (usd += c.usd || 0), calls++;
      for (const k of Object.keys(tok)) tok[k] += Number(c[k]) || 0;
    } catch {}
  }
  // full / pr / sample: the run's own SLICE line says how many cases ran ("SLICE sample 8/40 (...)")
  const slice = [...log].reverse().find((l) => /^\s*SLICE\s+(full|pr|sample)\s+\d+\/\d+/.test(l));
  const sm = slice ? slice.match(/SLICE\s+(\w+)\s+(\d+\/\d+)/) : null;
  const mode = env.SUITE_MODE || (sm ? sm[1] : "full");
  const round = (n) => Math.round(n * 1e4) / 1e4;
  // per-group pass counts ("GROUP persona:voice 1 1", the crowd's per-persona/task/trick lines): numbers only
  const groups = {};
  for (const l of log) {
    const g = l.match(/^\s*GROUP\s+([\w:.-]{1,60})\s+(\d+)\s+(\d+)\s*$/);
    if (g && Object.keys(groups).length < 80) groups[g[1]] = [Number(g[2]), Number(g[3])];
  }
  return {
    suite,
    ok: Number(code) === 0,
    seconds: Number(seconds) || 0,
    score: score.replace(/\x1b\[[0-9;]*m/g, "").trim().slice(0, 200),
    cost_usd: round(usd),
    ai_calls: calls,
    stream_usd: round(streamUsd),
    stream_calls: streamCalls,
    tokens: tok,
    mode,
    ...(sm ? { cases: sm[2] } : {}),
    ...(Object.keys(groups).length ? { groups } : {}),
    ...(env.SUITE_HASH ? { hash: env.SUITE_HASH } : {}),
    ...(env.SUITE_WHY ? { why: String(env.SUITE_WHY).slice(0, 200) } : {}),
    fails,
    tail: log.slice(-25).join("\n"),
  };
}

if (require.main === module) {
  const [suite, code, secs, logFile = "run.log", costFile = process.env.MILO_COST_LOG || ""] = process.argv.slice(2);
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  fs.mkdirSync("status", { recursive: true });
  fs.writeFileSync(`status/${suite}.json`, JSON.stringify(status(suite, code, secs, read(logFile), costFile ? read(costFile) : "")));
}
module.exports = { status };
