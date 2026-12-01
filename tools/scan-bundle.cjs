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
];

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
  for (const { rule, re } of RULES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) findings.push({ rule, file, line: lineOf(text, m.index), match: redact(m[0]) });
  }
  JWT.lastIndex = 0;
  for (const m of text.matchAll(JWT)) {
    const p = jwtPayload(m[1]);
    if (!p) continue;
    const where = { file, line: lineOf(text, m.index) };
    if (p.role === "service_role") findings.push({ rule: "supabase-service-role-jwt", ...where, match: redact(m[0]) + ` ref=${p.ref || "?"}` });
    else publicKeys.push({ ...where, role: String(p.role || "?"), ref: String(p.ref || "?") });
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
  const files = paths.flatMap((p) => listFiles(p));
  const findings = [];
  const publicKeys = [];
  for (const f of files) {
    const r = scanText(fs.readFileSync(f).toString("latin1"), f);
    findings.push(...r.findings);
    publicKeys.push(...r.publicKeys);
  }
  return { files: files.length, findings, publicKeys };
}

function main(argv) {
  const paths = argv.length ? argv : ["dist"];
  const { files, findings, publicKeys } = scanPaths(paths);
  if (!files) {
    console.log(`FAIL nothing to scan in ${paths.join(", ")} (build first)`);
    return 2;
  }
  for (const k of publicKeys) console.log(`note ${k.file}:${k.line} JWT role=${k.role} ref=${k.ref} (not service_role)`);
  for (const f of findings) console.log(`FAIL ${f.rule} ${f.file}:${f.line} ${f.match}`);
  console.log(`Bundle secret scan: ${findings.length} secret${findings.length === 1 ? "" : "s"} in ${files} files (${paths.join(", ")})`);
  return findings.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { scanText, scanPaths, main, RULES };
