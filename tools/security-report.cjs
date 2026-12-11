// Turns each security scanner's raw output into short lines for the job log and a table for the job summary.
// Used by .github/workflows/security.yml. Plain Node, no install needed.
//
//   node tools/security-report.cjs codeql   <sarif folder> [--fail-on critical] CodeQL results
//   node tools/security-report.cjs gitleaks <report.json> [--base <ref>] [--head <ref>]   leaks in git history
//     (only a leak in a commit that is in head but not in base fails; see commitClassifier)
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

// A finding marked in the code as reviewed (`// codeql[rule-id]` on the line above it) counts as reviewed ONLY if it
// matches an entry in .github/codeql-reviewed.json (Jake approves; on a PR, main's copy is used, so a PR can't
// approve itself): same rule, same file, the flagged line still contains the entry's `line` text, and a real reason.
// Each entry covers ONE finding: a second match counts as a normal finding. A marker on its own changes nothing.
// GitHub's own code scanning ignores the marker: the alert there is dismissed by hand, with the same reason. (Dec 11)
/** The text of a line in the repo (1-based), or "" if it can't be read. */
function repoLine(file, n) {
  try {
    return fs.readFileSync(path.resolve(file), "utf8").split("\n")[n - 1] || "";
  } catch {
    return "";
  }
}
function codeql(sarifs, failOn = "critical", approved = [], lineOf = repoLine) {
  const items = [];
  const reviewed = [];
  const entries = (Array.isArray(approved) ? approved : []).filter(
    (a) => a && typeof a.rule === "string" && typeof a.file === "string" && a.file !== "?" && typeof a.line === "string" && a.line.trim().length >= 10 && String(a.why || "").trim().length > 20
  );
  const used = new Set();
  /** The entry that approves this suppressed finding, or null. */
  const approves = (rule, file, n) => {
    const e = entries.find((a, i) => !used.has(i) && a.rule === rule && a.file === file && lineOf(file, n).includes(a.line));
    if (e) used.add(entries.indexOf(e));
    return e || null;
  };
  for (const sarif of sarifs) {
    for (const run of sarif.runs || []) {
      const rules = new Map();
      for (const comp of [run.tool?.driver, ...(run.tool?.extensions || [])]) for (const r of comp?.rules || []) rules.set(r.id, r);
      for (const res of run.results || []) {
        const rule = rules.get(res.ruleId) || {};
        const loc = res.locations?.[0]?.physicalLocation;
        const file = loc?.artifactLocation?.uri || "?";
        if (res.suppressions?.length && file !== "?" && approves(res.ruleId, file, loc?.region?.startLine || 0)) {
          reviewed.push(`${res.ruleId} ${file}:${loc?.region?.startLine || "?"}`);
          continue;
        }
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
    ...reviewed.map((r) => `reviewed ${r} (approved in .github/codeql-reviewed.json)`),
  ];
  const md = [`### CodeQL (security-extended)`, ``, `| Critical | High | Medium | Low |`, `|---|---|---|---|`, `| ${counts.critical} | ${counts.high} | ${counts.medium} | ${counts.low} |`, ``];
  if (items.length) md.push(`| Severity | Rule | Where |`, `|---|---|---|`, ...items.map((i) => `| ${i.severity} | ${i.rule} | ${i.where} |`), ``);
  if (reviewed.length) md.push(`Reviewed and approved (.github/codeql-reviewed.json): ${reviewed.join(", ")}`, ``);
  md.push(`Full details: the repo's Security tab, Code scanning.`);
  return { code: failing.length ? 1 : 0, lines, md: md.join("\n") };
}

/** Sorts each leak's commit into one of three groups:
 *  "new"    in this change: reachable from head, not from base. Only these fail.
 *  "base"   already in the base's history (main): blocking would keep main red, and a leaked key needs
 *           rotating, which no commit can do.
 *  "branch" only on some other branch (the scan reads every branch): that branch's own PR fails on it.
 *  No base: every leak with a commit in head counts as new. */
function commitClassifier(base, head = "HEAD", cwd = process.cwd()) {
  const { spawnSync } = require("child_process");
  const isIn = (commit, ref) => !!commit && !!ref && spawnSync("git", ["merge-base", "--is-ancestor", commit, ref], { cwd }).status === 0;
  return (commit) => (isIn(commit, base) ? "base" : !commit || isIn(commit, head) ? "new" : "branch");
}

const WHERE = { base: "already on main", branch: "on another branch" };

/** Every new leak fails. The others are listed (and warned about) but do not fail. */
function gitleaks(report, classify = () => "new") {
  const leaks = (Array.isArray(report) ? report : []).map((l) => ({ ...l, where: classify(l.Commit) }));
  const fresh = leaks.filter((l) => l.where === "new");
  const count = (w) => leaks.filter((l) => l.where === w).length;
  const commit = (l) => String(l.Commit || "").slice(0, 10);
  const line = (l) => `${l.RuleID} ${l.File}:${l.StartLine} commit ${commit(l)} (${String(l.Date || "").slice(0, 10)})`;
  const score = `${fresh.length} new, ${count("base")} already on main, ${count("branch")} on other branches`;
  const lines = [
    `Gitleaks: ${score} (full git history scanned)`,
    // Redacted report: rule, file, line and commit only, never the secret.
    ...leaks.map((l) => (l.where === "new" ? `FAIL ${line(l)}` : `note ${WHERE[l.where]}: ${line(l)}`)),
    ...leaks.filter((l) => l.where !== "new").map((l) => `::warning file=${l.File},line=${l.StartLine}::gitleaks ${l.RuleID} (${WHERE[l.where]}, commit ${commit(l)})`),
  ];
  const md = [`### Gitleaks (full history)`, ``];
  md.push(leaks.length ? `**${score}.** Only new ones fail. A real secret must be rotated (a new key), then removed.` : `No secrets found.`, ``);
  if (leaks.length) md.push(`| Where | Rule | File | Line | Commit |`, `|---|---|---|---|---|`, ...leaks.map((l) => `| ${l.where === "new" ? "**new**" : WHERE[l.where]} | ${l.RuleID} | ${l.File} | ${l.StartLine} | ${commit(l)} |`));
  return { code: fresh.length ? 1 : 0, lines, md: md.join("\n") };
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
    else r = codeql(files.map((f) => readJson(f, {})), opt("fail-on", "critical"), readJson(opt("approved", path.join(__dirname, "..", ".github", "codeql-reviewed.json")), []));
  } else if (kind === "gitleaks") {
    const rep = readJson(target, null);
    r = rep ? gitleaks(rep, commitClassifier(opt("base", ""), opt("head", "HEAD"))) : { code: 1, lines: ["Gitleaks: no report", `FAIL no gitleaks report at ${target} (did the scan run?)`], md: "### Gitleaks\n\nNo report: the scan did not finish." };
  } else if (kind === "audit") r = audit(readJson(target, null));
  else throw new Error(`unknown kind: ${kind}`);
  console.log(r.lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.md + "\n\n");
  return r.code;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { codeql, gitleaks, audit, bucket, commitClassifier };
