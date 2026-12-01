// `npm run mine-logs -- <folder or files>`: find every failure in Milo's black-box logs.
// Writes evals/results/log-report.md (for people) and evals/results/log-incidents.json (for the nightly fixer).
// Default folder: ~/Milo Logs.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { caseCandidates, mineSession, parseLines, report, summarize, type Incident } from "../src/tools/logMiner";

const args = process.argv.slice(2);
const sinceArg = args.find((a) => a.startsWith("--since="));
const since = sinceArg ? sinceArg.slice(8) : "";
const inputs = args.filter((a) => !a.startsWith("--"));
const roots = inputs.length ? inputs : [path.join(os.homedir(), "Milo Logs")];

const files: string[] = [];
for (const r of roots) {
  if (!fs.existsSync(r)) continue;
  if (fs.statSync(r).isDirectory()) {
    for (const f of fs.readdirSync(r)) if (/^session-.*\.jsonl$/.test(f)) files.push(path.join(r, f));
  } else files.push(r);
}
files.sort();
const picked = files.filter((f) => !since || path.basename(f) >= `session-${since}`);

const all: Incident[] = [];
for (const f of picked) all.push(...mineSession(parseLines(fs.readFileSync(f, "utf8")), path.basename(f)));
const sigs = summarize(all);
const md = report(sigs, picked.length);

const out = path.join(__dirname, "..", "evals", "results");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "log-report.md"), md);
fs.writeFileSync(path.join(out, "log-incidents.json"), JSON.stringify({ at: new Date().toISOString(), sessions: picked.map((f) => path.basename(f)), signatures: sigs, candidates: caseCandidates(all) }, null, 1));
console.log(md);
console.log(`\nWrote evals/results/log-report.md and log-incidents.json (${picked.length} sessions).`);
