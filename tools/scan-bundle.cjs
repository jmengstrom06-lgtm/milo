// Looks for secrets in what ships inside Milo.app (the built dist/, plus anything else passed in).
// A secret in the bundle is readable by anyone who downloads Milo, so any hit fails the check.
// Secrets belong only in Supabase function secrets (CLAUDE.md).
//
// Usage: node tools/scan-bundle.cjs <folder or file>...   (CI: npm run build:main && npm run build:renderer first)
// Exit: 0 clean, 1 secret found, 2 nothing to scan (a missing or empty build must not pass quietly).
// Plain Node, no install needed. Every file is read as bytes, so a key hidden in a binary is found too.
const fs = require("fs");
const path = require("path");

const KEY_NAMES = "ELEVEN_?LABS|XI[_-]API[_-]KEY|DEEPGRAM|OPENALEX";

/** Each rule: a name, a pattern, and (optional) a check on the match. Patterns look for real key values,
 *  not for code that reads a key from the environment (process.env.DEEPGRAM_API_KEY is fine). */
const RULES = [
  { rule: "anthropic-key", re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  // ElevenLabs keys: "sk_" plus 48 hex characters.
  { rule: "elevenlabs-key", re: /\bsk_[a-f0-9]{48}\b/g },
  // A literal value assigned to an ElevenLabs, Deepgram or OpenAlex key name (any key format).
  { rule: "named-key-value", re: new RegExp(`(?:${KEY_NAMES})[A-Za-z0-9_]*["'\`]?\\s*[:=]\\s*["'\`][A-Za-z0-9_\\-]{20,}["'\`]`, "gi") },
  // Deepgram sends its 40-hex key as "Authorization: Token <key>".
  { rule: "deepgram-token", re: /\bToken\s+[a-f0-9]{40}\b/g },
  // Google OAuth client secret (current format), or any literal client_secret value.
  { rule: "google-client-secret", re: /GOCSPX-[A-Za-z0-9_-]{20,}/g },
  { rule: "client-secret-value", re: /client_?secret["'\`]?\s*[:=]\s*["'\`][A-Za-z0-9_\-]{16,}["'\`]/gi },
  // Supabase secret keys (the new style of service_role key).
  { rule: "supabase-secret-key", re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g },
  // Other common providers, in case one ever gets pasted in.
  { rule: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { rule: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,})\b/g },
  { rule: "openai-key", re: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/g },
  { rule: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { rule: "stripe-live-key", re: /\b[rs]k_live_[0-9A-Za-z]{20,}/g },
  // A bare 40-hex value (Deepgram's key format) within 200 characters of the word "deepgram".
  { rule: "deepgram-key-nearby", re: /\b[a-f0-9]{40}\b/g, near: /deepgram/i, window: 200 },
];

/** The only JWTs allowed in the app: the Supabase anon keys, public by design (src/main/supabaseTarget.ts). */
const PUBLIC_ANON_REFS = ["ptfvptkhzxnpvdhgnfcp", "vtzzoadknvgwgqbnwxkm"];

const JWT = /eyJ[A-Za-z0-9_-]{5,}\.(eyJ[A-Za-z0-9_-]{5,})\.[A-Za-z0-9_-]{10,}/g;

function jwtPayload(segment) {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Show enough of a hit to find it, never the whole value. */
function redact(s) {
  return s.length <= 12 ? s.slice(0, 4) + "..." : s.slice(0, 10) + "..." + `(${s.length} chars)`;
}

function lineOf(text, index) {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/** Scan one text. Returns { findings, publicKeys }: findings fail the check, publicKeys are just listed. */
function scanText(text, file = "<text>") {
  const findings = [];
  const publicKeys = [];
  for (const { rule, re, near, window = 0 } of RULES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (near && !near.test(text.slice(Math.max(0, m.index - window), m.index + m[0].length + window))) continue;
      findings.push({ rule, file, line: lineOf(text, m.index), match: redact(m[0]) });
    }
  }
  JWT.lastIndex = 0;
  for (const m of text.matchAll(JWT)) {
    const p = jwtPayload(m[1]);
    if (!p) continue;
    const where = { file, line: lineOf(text, m.index) };
    const role = String(p.role || "?");
    const ref = String(p.ref || (String(p.iss || "").match(/\/\/([a-z0-9]{20})\.supabase\.co/) || [])[1] || "?");
    // Any JWT fails unless it is one of the two public anon keys: service_role, a signed-in student's session
    // token (role authenticated), supabase_admin, another project's anon key, or a JWT from anywhere else.
    if (role === "anon" && PUBLIC_ANON_REFS.includes(ref) && /supabase/.test(String(p.iss || ""))) publicKeys.push({ ...where, role, ref });
    else findings.push({ rule: role === "service_role" ? "supabase-service-role-jwt" : "jwt-not-public-anon", ...where, match: redact(m[0]) + ` role=${role} ref=${ref}` });
  }
  return { findings, publicKeys };
}

function listFiles(p, out = []) {
  if (!fs.existsSync(p)) return out;
  const st = fs.statSync(p);
  if (st.isFile()) out.push(p);
  else if (st.isDirectory()) for (const f of fs.readdirSync(p).sort()) listFiles(path.join(p, f), out);
  return out;
}

function scanPaths(paths) {
  const byPath = paths.map((p) => ({ path: p, files: listFiles(p) }));
  const files = byPath.flatMap((b) => b.files);
  const findings = [];
  const publicKeys = [];
  for (const f of files) {
    const r = scanText(fs.readFileSync(f).toString("latin1"), f);
    findings.push(...r.findings);
    publicKeys.push(...r.publicKeys);
  }
  return { files: files.length, findings, publicKeys, coverage: byPath.map((b) => ({ path: b.path, files: b.files.length })) };
}

function main(argv) {
  const paths = argv.length ? argv : ["dist"];
  const { files, findings, publicKeys, coverage } = scanPaths(paths);
  for (const c of coverage) console.log(`scanned ${c.path}: ${c.files ? `${c.files} files` : "not there"}`);
  if (!files) {
    console.log(`FAIL nothing to scan in ${paths.join(", ")} (build first)`);
    return 2;
  }
  for (const k of publicKeys) console.log(`note ${k.file}:${k.line} JWT role=${k.role} ref=${k.ref} (public anon key, allowed)`);
  for (const f of findings) console.log(`FAIL ${f.rule} ${f.file}:${f.line} ${f.match}`);
  console.log(`Bundle secret scan: ${findings.length} secret${findings.length === 1 ? "" : "s"} in ${files} files (${paths.join(", ")})`);
  return findings.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { scanText, scanPaths, main, RULES, PUBLIC_ANON_REFS };
