// Writes one status line in the nightly shape: status/<name>.json = {suite, ok, seconds, score, fails, tail}.
// The security scans use it so their results can be folded into the nightly report later
// (tools/nightly-report.cjs reads the same shape). Plain Node, no install needed.
//
// Usage: node tools/write-status.cjs --suite <name> --code <exit code> --seconds <n> [--score <text>] [--log <file>]
// fails = the log's lines that start with FAIL (at most 15); tail = the log's last 25 lines.
const fs = require("fs");
const path = require("path");

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i].replace(/^--/, "")] = argv[i + 1] ?? "";
  return a;
}

function status({ suite, code, seconds, score = "", log = "" }) {
  const lines = log ? log.split("\n") : [];
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return {
    suite,
    ok: Number(code) === 0,
    seconds: Number(seconds) || 0,
    score: String(score).trim().slice(0, 200),
    fails: lines.filter((l) => /^\s*FAIL\b/.test(l)).slice(0, 15),
    tail: lines.slice(-25).join("\n"),
  };
}

function main(argv) {
  const a = parseArgs(argv);
  if (!a.suite) throw new Error("--suite is required");
  const log = a.log && fs.existsSync(a.log) ? fs.readFileSync(a.log, "utf8") : "";
  const s = status({ suite: a.suite, code: a.code, seconds: a.seconds, score: a.score, log });
  const out = path.join(a.dir || "status", `${a.suite}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(s));
  console.log(`${out}: ${s.ok ? "ok" : "FAILED"} ${s.score}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { status };
