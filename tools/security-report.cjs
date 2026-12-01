// Turns each security scanner's raw output into short lines for the job log and a table for the job summary.
// Used by .github/workflows/security.yml. Plain Node, no install needed.
//
//   node tools/security-report.cjs codeql   <sarif folder>  [--fail-on high]   CodeQL results
//   node tools/security-report.cjs gitleaks <report.json>                      leaks in the git history
//   node tools/security-report.cjs audit    <npm audit --json output>          vulnerable production packages
//
// Lines that start with FAIL are what failed the check (write-status.cjs collects them). The first line of
// the output is the score. Exit code: 1 when something at or above the failing level was found, else 0.
// With GITHUB_STEP_SUMMARY set, a markdown summary is added to the job page too.
const fs = require("fs");
const path = require("path");

const LEVELS = ["low", "medium", "high", "critical"];
const rank = (sev) => LEVELS.indexOf(sev);

/** CodeQL's own buckets for its numeric security-severity (0 to 10). */
function bucket(score, level) {
  const n = Number(score);
  if (Number.isFinite(n) && score !== undefined && score !== "") return n >= 9 ? "critical" : n >= 7 ? "high" : n >= 4 ? "medium" : "low";
  return level === "error" ? "high" : level === "warning" ? "medium" : "low";
}

function codeql(sarifs, failOn = "high") {
  const items = [];
  for (const sarif of sarifs) {
    for (const run of sarif.runs || []) {
      const rules = new Map();
      for (const comp of [run.tool?.driver, ...(run.tool?.extensions || [])]) for (const r of comp?.rules || []) rules.set(r.id, r);
      for (const res of run.results || []) {
        if (res.suppressions?.length) continue;
        const rule = rules.get(res.ruleId) || {};
        const loc = res.locations?.[0]?.physicalLocation;
        items.push({
          severity: bucket(rule.properties?.["security-severity"], res.level || rule.defaultConfiguration?.level),
          rule: res.ruleId || "?",
          where: `${loc?.artifactLocation?.uri || "?"}:${loc?.region?.startLine || "?"}`,
          text: (res.message?.text || rule.shortDescription?.text || "").replace(/\s+/g, " ").slice(0, 160),
        });
      }
    }
  }
  items.sort((a, b) => rank(b.severity) - rank(a.severity) || a.where.localeCompare(b.where));
  const counts = Object.fromEntries(LEVELS.map((l) => [l, items.filter((i) => i.severity === l).length]));
  const failing = items.filter((i) => rank(i.severity) >= rank(failOn));
  const lines = [
    `CodeQL: ${items.length} result${items.length === 1 ? "" : "s"} (critical ${counts.critical}, high ${counts.high}, medium ${counts.medium}, low ${counts.low}); fails on ${failOn} and up`,
    ...items.map((i) => `${rank(i.severity) >= rank(failOn) ? "FAIL" : "note"} ${i.severity} ${i.rule} ${i.where} ${i.text}`),
  ];
  const md = [`### CodeQL (security-extended)`, ``, `| Critical | High | Medium | Low |`, `|---|---|---|---|`, `| ${counts.critical} | ${counts.high} | ${counts.medium} | ${counts.low} |`, ``];
  if (items.length) md.push(`| Severity | Rule | Where |`, `|---|---|---|`, ...items.map((i) => `| ${i.severity} | ${i.rule} | ${i.where} |`), ``);
  md.push(`Full details: the repo's Security tab, Code scanning.`);
  return { code: failing.length ? 1 : 0, lines, md: md.join("\n") };
}

function gitleaks(report) {
  const leaks = Array.isArray(report) ? report : [];
  const lines = [
    `Gitleaks: ${leaks.length} leak${leaks.length === 1 ? "" : "s"} in the full git history`,
    // Redacted report: rule, file, line and commit only, never the secret.
    ...leaks.map((l) => `FAIL ${l.RuleID} ${l.File}:${l.StartLine} commit ${String(l.Commit || "").slice(0, 10)} (${String(l.Date || "").slice(0, 10)})`),
  ];
  const md = [`### Gitleaks (full history)`, ``, leaks.length ? `**${leaks.length} found.** A real secret must be rotated (a new key), then removed.` : `No secrets found.`, ``];
  if (leaks.length) md.push(`| Rule | File | Line | Commit |`, `|---|---|---|---|`, ...leaks.map((l) => `| ${l.RuleID} | ${l.File} | ${l.StartLine} | ${String(l.Commit || "").slice(0, 10)} |`));
  return { code: leaks.length ? 1 : 0, lines, md: md.join("\n") };
}

function audit(report) {
  if (!report || !report.metadata) {
    const why = report?.error?.summary || "npm audit gave no result";
    return { code: 1, lines: [`npm audit: could not run`, `FAIL ${why}`], md: `### npm audit (production)\n\nCould not run: ${why}` };
  }
  const v = report.metadata.vulnerabilities || {};
  const npmRank = (s) => rank(s === "moderate" ? "medium" : s);
  const pkgs = Object.values(report.vulnerabilities || {}).sort((a, b) => npmRank(b.severity) - npmRank(a.severity) || a.name.localeCompare(b.name));
  const title = (p) => (p.via || []).map((x) => (typeof x === "string" ? `via ${x}` : x.title)).join("; ");
  const fix = (p) => (p.fixAvailable === true ? "fix: npm audit fix" : p.fixAvailable ? `fix: ${p.fixAvailable.name}@${p.fixAvailable.version}` : "no fix yet");
  const lines = [
    `npm audit (production): critical ${v.critical || 0}, high ${v.high || 0}, moderate ${v.moderate || 0}, low ${v.low || 0}; fails on critical`,
    ...pkgs.map((p) => `${p.severity === "critical" ? "FAIL" : "note"} ${p.severity} ${p.name} ${p.range || ""} ${title(p)} (${fix(p)})`),
  ];
  const md = [`### npm audit (production dependencies)`, ``, `| Critical | High | Moderate | Low |`, `|---|---|---|---|`, `| ${v.critical || 0} | ${v.high || 0} | ${v.moderate || 0} | ${v.low || 0} |`, ``];
  if (pkgs.length) md.push(`| Severity | Package | Issue | Fix |`, `|---|---|---|---|`, ...pkgs.map((p) => `| ${p.severity} | ${p.name} | ${title(p).replace(/\|/g, "/")} | ${fix(p)} |`), ``);
  md.push(`Only critical fails this check. High and moderate are listed so they get fixed on purpose.`);
  return { code: v.critical ? 1 : 0, lines, md: md.join("\n") };
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function main(argv) {
  const [kind, target, ...rest] = argv;
  const opt = (name, d) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : d);
  let r;
  if (kind === "codeql") {
    const files = fs.existsSync(target) ? fs.readdirSync(target).filter((f) => f.endsWith(".sarif")).map((f) => path.join(target, f)) : [];
    if (!files.length) r = { code: 1, lines: ["CodeQL: no results file", `FAIL no .sarif file in ${target} (did the analysis run?)`], md: "### CodeQL\n\nNo results file: the analysis did not finish." };
    else r = codeql(files.map((f) => readJson(f, {})), opt("fail-on", "high"));
  } else if (kind === "gitleaks") {
    const rep = readJson(target, null);
    r = rep ? gitleaks(rep) : { code: 1, lines: ["Gitleaks: no report", `FAIL no gitleaks report at ${target} (did the scan run?)`], md: "### Gitleaks\n\nNo report: the scan did not finish." };
  } else if (kind === "audit") r = audit(readJson(target, null));
  else throw new Error(`unknown kind: ${kind}`);
  console.log(r.lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.md + "\n\n");
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { codeql, gitleaks, audit, bucket };
