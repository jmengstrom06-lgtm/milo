import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
type Finding = { rule: string; file: string; line: number; match: string };
type Scan = { findings: Finding[]; publicKeys: { role: string; ref: string }[] };
const { scanText, scanPaths } = require("../tools/scan-bundle.cjs") as {
  scanText: (text: string, file?: string) => Scan;
  scanPaths: (paths: string[]) => Scan & { files: number };
};
const { status } = require("../tools/write-status.cjs") as {
  status: (a: { suite: string; code: number | string; seconds: number | string; score?: string; log?: string }) => Record<string, unknown>;
};

// Fixtures are put together at run time so this file never holds anything that looks like a real key
// (gitleaks scans the repo too, and nothing here should need an allowlist).
const fill = (chars: string, n: number) => Array.from({ length: n }, (_, i) => chars[(i * 7) % chars.length]).join("");
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const HEX = "0123456789abcdef";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (payload: object) => [b64({ alg: "HS256", typ: "JWT" }), b64(payload), fill(ALNUM, 43)].join(".");

const fixtures: Record<string, string> = {
  "anthropic-key": `const k = "${"sk-" + "ant-" + "api03-" + fill(ALNUM, 60)}";`,
  "elevenlabs-key": `headers["xi-api-key"] = "${"sk" + "_" + fill(HEX, 48)}";`,
  "named-key-value": `const OPENALEX_API_KEY = "${fill(ALNUM, 32)}";`,
  "deepgram-token": `authorization: "${"Tok" + "en " + fill(HEX, 40)}"`,
  "google-client-secret": `secret: "${"GOC" + "SPX-" + fill(ALNUM, 28)}"`,
  "client-secret-value": `body: { client_secret: "${fill(ALNUM, 24)}" }`,
  "supabase-secret-key": `const s = "${"sb_" + "secret_" + fill(ALNUM, 32)}";`,
  "supabase-service-role-jwt": `const s = "${jwt({ iss: "supabase", ref: "abcdefghijklmnopqrst", role: "service" + "_role" })}";`,
  "google-api-key": `const k = "${"AI" + "za" + fill(ALNUM, 35)}";`,
  "github-token": `token: "${"gh" + "p_" + fill(ALNUM, 36)}"`,
  "openai-key": `const k = "${"sk-" + "proj-" + fill(ALNUM, 40)}";`,
  "aws-access-key": `id = "${"AK" + "IA" + fill("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16)}"`,
  "stripe-live-key": `const k = "${"sk" + "_live_" + fill(ALNUM, 24)}";`,
  "deepgram-key-nearby": `const keys = { deepgram: { key: "${fill(HEX, 40)}" } };`,
};

describe("bundle secret scan", () => {
  for (const [rule, text] of Object.entries(fixtures)) {
    it(`finds ${rule}`, () => {
      const { findings } = scanText(text, "dist/main/x.js");
      expect(findings.map((f) => f.rule)).toContain(rule);
      // The report shows where, never the whole value.
      for (const f of findings) expect(text).not.toContain(f.match);
    });
  }

  it("names ElevenLabs and Deepgram keys assigned in code, not just their formats", () => {
    expect(scanText(`ELEVENLABS_API_KEY: '${fill(ALNUM, 32)}'`).findings).toHaveLength(1);
    expect(scanText(`const DEEPGRAM_KEY=\`${fill(HEX, 40)}\``).findings.map((f) => f.rule)).toContain("named-key-value");
  });

  it("finds fine-grained GitHub tokens and other gh*_ tokens", () => {
    expect(scanText(`"${"github" + "_pat_" + fill(ALNUM + "_", 82)}"`).findings.map((f) => f.rule)).toEqual(["github-token"]);
    expect(scanText(`"${"gh" + "s_" + fill(ALNUM, 36)}"`).findings.map((f) => f.rule)).toEqual(["github-token"]);
  });

  it("a bare 40-hex value only counts near the word deepgram", () => {
    expect(scanText(`const sha = "${fill(HEX, 40)}";`).findings).toEqual([]);
    expect(scanText(`// Deepgram\nconst k = "${fill(HEX, 40)}";`).findings.map((f) => f.rule)).toEqual(["deepgram-key-nearby"]);
    expect(scanText(`deepgram${" ".repeat(400)}"${fill(HEX, 40)}"`).findings).toEqual([]);
  });

  it("fails every JWT except the two public anon keys", () => {
    const supa = (o: object) => jwt({ iss: "supabase", ...o });
    const bad = [
      [supa({ ref: "ptfvptkhzxnpvdhgnfcp", role: "authenticated" }), "jwt-not-public-anon"], // a signed-in session
      [jwt({ iss: "https://ptfvptkhzxnpvdhgnfcp.supabase.co/auth/v1", role: "authenticated", sub: "u1" }), "jwt-not-public-anon"],
      [supa({ ref: "ptfvptkhzxnpvdhgnfcp", role: "supabase_admin" }), "jwt-not-public-anon"],
      [supa({ ref: "zzzzzzzzzzzzzzzzzzzz", role: "anon" }), "jwt-not-public-anon"], // another project's anon key
      [supa({ ref: "vtzzoadknvgwgqbnwxkm", role: "service" + "_role" }), "supabase-service-role-jwt"],
      [jwt({ iss: "someone-else", role: "anon", ref: "ptfvptkhzxnpvdhgnfcp" }), "jwt-not-public-anon"],
      [jwt({ sub: "1234567890", name: "x" }), "jwt-not-public-anon"],
    ] as const;
    for (const [token, rule] of bad) expect(scanText(`"${token}"`).findings.map((f) => f.rule)).toEqual([rule]);
    for (const ref of ["ptfvptkhzxnpvdhgnfcp", "vtzzoadknvgwgqbnwxkm"]) {
      const r = scanText(`"${supa({ ref, role: "anon" })}"`);
      expect(r.findings).toEqual([]);
      expect(r.publicKeys).toEqual([expect.objectContaining({ role: "anon", ref })]);
    }
  });

  it("lets public anon keys through and lists them", () => {
    const anon = jwt({ iss: "supabase", ref: "ptfvptkhzxnpvdhgnfcp", role: "anon" });
    const r = scanText(`export const LIVE_ANON = "${anon}";`);
    expect(r.findings).toEqual([]);
    expect(r.publicKeys).toEqual([expect.objectContaining({ role: "anon", ref: "ptfvptkhzxnpvdhgnfcp" })]);
  });

  it("does not flag code that only reads keys from the environment", () => {
    const code = [
      `const key = process.env.DEEPGRAM_API_KEY;`,
      `authorization: \`Token \${process.env.DEEPGRAM_API_KEY}\``,
      `[/^sk-ant-/, "ANTHROPIC_API_KEY", "Anthropic"], ["ELEVENLABS_API_KEY", "ElevenLabs (voice)"]`,
      `s.replace(/sk-ant-[\\w-]+/g, "sk-ant-...")`,
      `body: new URLSearchParams({ client_id: localId(), client_secret: localSecret() })`,
      `const commit = "${fill(HEX, 40)}";`,
    ].join("\n");
    expect(scanText(code).findings).toEqual([]);
  });

  it("reports file and line across a folder, binaries included", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-bundle-"));
    fs.mkdirSync(path.join(dir, "main"));
    fs.writeFileSync(path.join(dir, "main", "ok.js"), "console.log('hi');\n");
    fs.writeFileSync(path.join(dir, "main", "bad.js"), `a\nb\n${fixtures["anthropic-key"]}\n`);
    fs.writeFileSync(path.join(dir, "font.woff2"), Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(fixtures["google-client-secret"])]));
    const r = scanPaths([dir]);
    expect(r.files).toBe(3);
    expect(r.findings.map((f) => [f.rule, path.relative(dir, f.file), f.line])).toEqual([
      ["google-client-secret", "font.woff2", 1],
      ["anthropic-key", path.join("main", "bad.js"), 3],
    ]);
  });

  it("exits 1 on a secret, 0 when clean, 2 when there is nothing to scan", () => {
    const run = (p: string) => spawnSync(process.execPath, ["tools/scan-bundle.cjs", p], { encoding: "utf8" });
    const clean = fs.mkdtempSync(path.join(os.tmpdir(), "scan-bundle-"));
    fs.writeFileSync(path.join(clean, "a.js"), "process.env.ELEVENLABS_API_KEY\n");
    const dirty = fs.mkdtempSync(path.join(os.tmpdir(), "scan-bundle-"));
    fs.writeFileSync(path.join(dirty, "a.js"), fixtures["supabase-service-role-jwt"]);
    expect(run(clean).status).toBe(0);
    const bad = run(dirty);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toMatch(/^FAIL supabase-service-role-jwt .*a\.js:1 /m);
    expect(run(path.join(clean, "missing")).status).toBe(2);
  });
});

describe("security status line", () => {
  it("writes the nightly shape", () => {
    const log = ["note x", "FAIL anthropic-key dist/a.js:3 sk-ant-api...", "Bundle secret scan: 1 secret in 9 files", ""].join("\n");
    expect(status({ suite: "bundle-secrets", code: 1, seconds: "12", score: "1 secret", log })).toEqual({
      suite: "bundle-secrets",
      ok: false,
      seconds: 12,
      score: "1 secret",
      fails: ["FAIL anthropic-key dist/a.js:3 sk-ant-api..."],
      tail: log.trimEnd(),
    });
    expect(status({ suite: "npm-audit", code: "0", seconds: 3 })).toMatchObject({ ok: true, fails: [], tail: "" });
  });
});

const report = require("../tools/security-report.cjs") as {
  codeql: (sarifs: object[], failOn?: string, approved?: unknown, lineOf?: (file: string, n: number) => string) => { code: number; lines: string[]; md: string };
  gitleaks: (r: object, classify?: (commit: string) => string) => { code: number; lines: string[]; md: string };
  commitClassifier: (base: string, head?: string, cwd?: string) => (commit: string) => string;
  audit: (r: object | null) => { code: number; lines: string[]; md: string };
};

describe("security report", () => {
  const sarif = {
    runs: [
      {
        tool: {
          driver: { rules: [] },
          extensions: [
            {
              rules: [
                { id: "js/xss", properties: { "security-severity": "7.8" } },
                { id: "js/log-injection", properties: { "security-severity": "4.3" } },
              ],
            },
          ],
        },
        results: [
          { ruleId: "js/log-injection", level: "error", message: { text: "Log entry depends on input." }, locations: [{ physicalLocation: { artifactLocation: { uri: "src/a.ts" }, region: { startLine: 4 } } }] },
          { ruleId: "js/xss", message: { text: "Cross-site scripting." }, locations: [{ physicalLocation: { artifactLocation: { uri: "src/b.ts" }, region: { startLine: 9 } } }] },
          { ruleId: "js/xss", suppressions: [{ kind: "inSource" }], message: { text: "Cross-site scripting." }, locations: [{ physicalLocation: { artifactLocation: { uri: "src/c.ts" }, region: { startLine: 2 } } }] },
        ],
      },
    ],
  };

  const WHY = "reviewed: the input is a fixed list, never user text";
  const approvedC = [{ rule: "js/xss", file: "src/c.ts", line: "el.innerHTML = SAFE[k]", why: WHY, approvedBy: "Jake" }];
  const src = (file: string, n: number) => (file === "src/c.ts" && n === 2 ? "  el.innerHTML = SAFE[k]; // codeql[js/xss]" : file === "src/c.ts" && n === 9 ? "  el.innerHTML = other;" : "");
  it("CodeQL: counts by severity, fails only at the chosen level", () => {
    const r = report.codeql([sarif], "high", approvedC, src);
    expect(r.code).toBe(1);
    expect(r.lines[0]).toContain("2 results (critical 0, high 1, medium 1, low 0)");
    expect(r.lines.slice(1, 3)).toEqual(["FAIL high js/xss src/b.ts:9 Cross-site scripting.", "note medium js/log-injection src/a.ts:4 Log entry depends on input."]);
    expect(r.lines.at(-1)).toBe("reviewed js/xss src/c.ts:2 (approved in .github/codeql-reviewed.json)");
    expect(report.codeql([sarif], "critical").code).toBe(0);
    expect(report.codeql([sarif]).code).toBe(0); // default: only critical fails
    expect(report.codeql([{ runs: [{ tool: { driver: {} }, results: [] }] }]).code).toBe(0);
  });
  it("CodeQL: a reviewed marker alone silences nothing; it must be approved for that rule, file AND line, with a reason", () => {
    const n = (approved?: unknown, lineOf = src) => report.codeql([sarif], "high", approved, lineOf).lines[0];
    const e = approvedC[0];
    expect(n()).toContain("3 results"); // marker in the code, not approved: still counted
    expect(n([{ ...e, file: "src/other.ts" }])).toContain("3 results"); // other file
    expect(n([{ ...e, rule: "js/log-injection" }])).toContain("3 results"); // other rule
    expect(n([{ ...e, why: undefined }])).toContain("3 results"); // no reason
    expect(n([{ ...e, why: "                              " }])).toContain("3 results"); // blank reason
    expect(n([{ ...e, line: undefined }])).toContain("3 results"); // no line given
    expect(n([{ ...e, line: "fetch(" }])).toContain("3 results"); // line text too short to mean anything
    expect(n(approvedC, () => "  el.innerHTML = userText; // codeql[js/xss]")).toContain("3 results"); // the line changed
    for (const bad of [null, "x", {}, [null], 42]) expect(n(bad)).toContain("3 results"); // malformed list: fails closed
    expect(n(approvedC)).toContain("2 results");
  });
  it("CodeQL: one entry covers one finding (a second marked finding on the same kind of line still counts)", () => {
    const two = JSON.parse(JSON.stringify(sarif));
    two.runs[0].results.push({ ruleId: "js/xss", suppressions: [{ kind: "inSource" }], message: { text: "x" }, locations: [{ physicalLocation: { artifactLocation: { uri: "src/c.ts" }, region: { startLine: 2 } } }] });
    expect(report.codeql([two], "high", approvedC, src).lines[0]).toContain("3 results");
  });
  it("CodeQL: a finding with no file is never approved", () => {
    const nofile = { runs: [{ tool: { driver: { rules: [{ id: "js/xss", properties: { "security-severity": "7.8" } }] } }, results: [{ ruleId: "js/xss", suppressions: [{ kind: "inSource" }], locations: [] }] }] };
    expect(report.codeql([nofile], "high", [{ ...approvedC[0], file: "?" }], () => "el.innerHTML = SAFE[k]").code).toBe(1);
  });
  it("the approved list in the repo: each entry names a rule, a file, the exact line (still there), a reason and Jake", () => {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, "..", ".github", "codeql-reviewed.json"), "utf8")) as Record<string, string>[];
    expect(list.length).toBeGreaterThan(0);
    for (const a of list) {
      expect(a.rule).toMatch(/^js\//);
      const file = fs.readFileSync(path.join(__dirname, "..", a.file), "utf8");
      expect(file.split("\n").filter((l) => l.includes(a.line))).toHaveLength(1);
      expect(a.why.trim().length).toBeGreaterThan(40);
      expect(a.approvedBy).toBe("Jake");
    }
  });
  it("gitleaks: every leak fails, and the secret itself is never printed", () => {
    const r = report.gitleaks([{ RuleID: "jwt", File: "src/x.ts", StartLine: 3, Commit: "0123456789abcdef", Date: "2026-11-02T00:00:00Z", Secret: "REDACTED-but-never-shown" }]);
    expect(r.code).toBe(1);
    expect(r.lines).toContain("FAIL jwt src/x.ts:3 commit 0123456789 (2026-11-02)");
    expect(r.lines.join("\n") + r.md).not.toContain("never-shown");
    expect(report.gitleaks([]).code).toBe(0);
  });

  it("gitleaks: only leaks new in this change fail; ones on main or on other branches are listed and warned about", () => {
    const leaks = [
      { RuleID: "generic-api-key", File: "tests/a.test.ts", StartLine: 5, Commit: "aaaaaaaaaaaa" },
      { RuleID: "jwt", File: "src/b.ts", StartLine: 7, Commit: "bbbbbbbbbbbb" },
      { RuleID: "jwt", File: "src/c.ts", StartLine: 9, Commit: "cccccccccccc" },
    ];
    const where: Record<string, string> = { a: "base", b: "new", c: "branch" };
    const r = report.gitleaks(leaks, (c) => where[c[0]]);
    expect(r.code).toBe(1);
    expect(r.lines[0]).toBe("Gitleaks: 1 new, 1 already on main, 1 on other branches (full git history scanned)");
    expect(r.lines.filter((l) => l.startsWith("FAIL"))).toEqual(["FAIL jwt src/b.ts:7 commit bbbbbbbbbb ()"]);
    expect(r.lines).toContain("::warning file=tests/a.test.ts,line=5::gitleaks generic-api-key (already on main, commit aaaaaaaaaa)");
    expect(r.lines).toContain("::warning file=src/c.ts,line=9::gitleaks jwt (on another branch, commit cccccccccc)");
    expect(report.gitleaks([leaks[0], leaks[2]], (c) => where[c[0]]).code).toBe(0);
    expect(report.gitleaks(leaks).code).toBe(1); // no classifier: everything is new
  });

  it("gitleaks: sorts commits into main, this change, and other branches with git", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gl-hist-"));
    const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).stdout.trim();
    const commit = (n: string) => {
      fs.writeFileSync(path.join(dir, "a"), n);
      git("add", "a");
      git("commit", "-qm", n);
      return git("rev-parse", "HEAD");
    };
    git("init", "-q", "-b", "main");
    const onMain = commit("1");
    git("checkout", "-qb", "other");
    const onOther = commit("2");
    git("checkout", "-q", "main");
    git("checkout", "-qb", "pr");
    const inPr = commit("3");
    const where = report.commitClassifier("main", "HEAD", dir);
    expect([where(onMain), where(inPr), where(onOther), where("")]).toEqual(["base", "new", "branch", "new"]);
    expect(report.commitClassifier("", "HEAD", dir)(onMain)).toBe("new");
  });

  it("npm audit: fails on critical only and lists the rest", () => {
    const meta = (v: object) => ({ metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, ...v } } });
    const high = { ...meta({ high: 1, moderate: 1 }), vulnerabilities: { ws: { name: "ws", severity: "high", range: "<8.17.1", via: [{ title: "DoS" }], fixAvailable: true }, a: { name: "a", severity: "moderate", via: ["ws"], fixAvailable: false } } };
    const r = report.audit(high);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toBe("npm audit (production): critical 0, high 1, moderate 1, low 0; fails on critical");
    expect(r.lines[1]).toBe("note high ws <8.17.1 DoS (fix: npm audit fix)");
    expect(r.md).toContain("| 0 | 1 | 1 | 0 |");
    expect(report.audit({ ...meta({ critical: 1 }), vulnerabilities: { x: { name: "x", severity: "critical", via: [{ title: "RCE" }] } } }).code).toBe(1);
    expect(report.audit(null).code).toBe(1);
  });
});
