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

function build(dir) {
  const rows = walk(dir)
    .map((p) => {
      try {
        return JSON.parse(fs.readFileSync(p, "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => Number(a.ok) - Number(b.ok) || a.suite.localeCompare(b.suite));
  const bad = rows.filter((r) => !r.ok);
  const when = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
  const lines = [`# Milo nightly: ${bad.length ? `${bad.length} failing` : "all green"}`, ``, `${when} CT. ${rows.length - bad.length} of ${rows.length} passed.`, ``, `| Test | Result | Score | Time |`, `|---|---|---|---|`];
  for (const r of rows) lines.push(`| ${r.suite} | ${r.ok ? "pass" : "**FAIL**"} | ${(r.score || "").replace(/\|/g, "/")} | ${Math.round(r.seconds / 60)}m |`);
  for (const r of bad) {
    lines.push(``, `## ${r.suite}`, ``);
    if (r.fails && r.fails.length) for (const f of r.fails) lines.push(`- ${f.trim()}`);
    lines.push(``, "```", (r.tail || "").slice(-2500), "```");
  }
  return lines.join("\n") + "\n";
}

if (require.main === module) process.stdout.write(build(process.argv[2] || "art"));
module.exports = { build };
