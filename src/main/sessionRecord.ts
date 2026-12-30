// The flight recorder's full record: everything the window asked the main process and what came back, plus
// everything the main process told the window, in order, with times. Enough to play a session back through the
// real app with nobody at the Mac (tests-e2e and the replay harness read these files).
//
// The black-box log (blackbox.ts) keeps a short, word-shy timeline for every student. This is different:
//   - OFF unless the owner of this Mac turns it on: the file "~/Milo Logs/record.on" exists (npm run record:on),
//     or MILO_RECORD_SESSION=1. Never on in the app students install unless they make that file themselves.
//   - It keeps the actual words (what was heard for Milo, what he answered), because a replay needs them.
//     Jake approved this for his own Mac on Dec 8 2026: local only, opt-in, deleted after 7 days.
//   - Never pictures or sound: a screenshot, a clip or any long base64 text is kept as its size only.
//   - Never secrets: keys and tokens are scrubbed the same way the black box does.
//   - Nothing here is uploaded, by anything. The files may hold other people's words (a line the mic heard for
//     Milo with someone talking behind it): they never go in the repo.
import fs from "node:fs";
import path from "node:path";

export const KEEP_DAYS = 7;
const MAX_TEXT = 200_000;
const BINARY_KEY = /jpeg|jpg|png|image|audio|wav|pcm|b64|base64|shot|clip/i;
const SECRET_KEY = /key|token|secret|password|authorization|cookie/i;

/** A value as it is kept: whole, except pictures and sound (size only), secrets (scrubbed) and runaway text. (pure) */
export function full(v: unknown, key = "", depth = 0): unknown {
  if (v === undefined) return null;
  if (v instanceof ArrayBuffer) return { bytes: v.byteLength };
  if (ArrayBuffer.isView(v)) return { bytes: v.byteLength };
  if (typeof v === "string") {
    if (SECRET_KEY.test(key) && v.length > 0) return { chars: v.length };
    if (BINARY_KEY.test(key) && v.length > 200) return { chars: v.length };
    // a long run with no spaces is a picture or a clip, whatever its key is called
    if (v.length > 2000 && !/\s/.test(v.slice(0, 2000))) return { chars: v.length };
    const s = v
      .replace(/sk-ant-[\w-]+/g, "sk-ant-(scrubbed)")
      .replace(/\bsk_[\w]{10,}/g, "sk_(scrubbed)")
      .replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, "(jwt scrubbed)")
      // a secret inside a link ("feed.ics?token=..."), or after "Bearer" / "Token" (review, Dec 9)
      .replace(/([?&;](?:token|key|code|secret|password|auth|access_token|refresh_token|sig|signature|apikey|api_key)=)[^&#\s"']+/gi, "$1(scrubbed)")
      // After "Bearer": any word of 6+ (it is a credential in a header; "bearer bonds" stays). After "Token" / "Basic":
      // only what looks like one: a digit, 20+ characters, . / + = _ - inside, or a capital after the first letter
      // (base64). "Basic accounting" and "Token economies" stay. (Review, Dec 9.)
      .replace(/\b([Bb]earer|BEARER)\s+(?!bonds?\b)[\w.~+/=-]{6,}/g, "$1 (scrubbed)")
      .replace(/\b([Tt]oken|TOKEN|[Bb]asic|BASIC)\s+(?=[\w.~+/=-]*\d|[\w.~+/=-]{20,}|[\w~]*[./+=_-][\w.~+/=-]|[A-Za-z][a-z0-9]*[A-Z])[\w.~+/=-]{6,}/g, "$1 (scrubbed)")
      .replace(/([?&;#](?:client_secret|code_verifier|id_token|authtoken|otp|pin)=)[^&#\s"']+/gi, "$1(scrubbed)")
      .replace(/\b(sb_secret_|ya29\.|AIza)[\w.-]{10,}/g, "$1(scrubbed)");
    return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + `(+${s.length - MAX_TEXT} chars)` : s;
  }
  if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
  if (typeof v === "bigint") return String(v);
  if (typeof v === "function" || typeof v === "symbol") return null;
  if (depth > 12) return "(too deep)";
  if (v instanceof Error) return { error: String(v.message) };
  if (Array.isArray(v)) return v.map((x) => full(x, key, depth + 1));
  if (typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = full(x, k, depth + 1);
    return o;
  }
  return null;
}

/** Is the full record on for this Mac? The owner's own switch file, or the environment (dev runs). (pure but for fs) */
export function recordOn(logDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.MILO_SMOKE === "1") return env.MILO_RECORD_SESSION === "1"; // the smoke test turns it on by name only
  if (env.MILO_RECORD_SESSION === "1") return true;
  try {
    return fs.statSync(path.join(logDir, "record.on")).isFile();
  } catch {
    return false;
  }
}

/** Record files older than a week are deleted, every launch, whether or not recording is on now. Returns how many. */
export function pruneOld(dir: string, now = Date.now(), keepDays = KEEP_DAYS): number {
  let n = 0;
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!/^rec-[\w-]+\.jsonl$/.test(name)) continue;
    const p = path.join(dir, name);
    try {
      const st = fs.lstatSync(p);
      if (st.isFile() && now - st.mtimeMs > keepDays * 86_400_000) {
        fs.rmSync(p, { force: true });
        n++;
      }
    } catch {
      /* gone already */
    }
  }
  return n;
}

export type RecLine =
  | { n: number; ms: number; k: "start"; version: string; at: string }
  /** the window asked (invoke): what it sent and what it got back, and how long that took */
  | { n: number; ms: number; k: "ask"; ch: string; args: unknown; out: unknown; took: number; crashed?: boolean }
  /** the window told the main process something (send, no answer) */
  | { n: number; ms: number; k: "tell"; ch: string; args: unknown }
  /** the main process told the window something */
  | { n: number; ms: number; k: "push"; ch: string; args: unknown }
  /** the student pressed "that was wrong" */
  | { n: number; ms: number; k: "flag"; note: string }
  /** the file reached its size limit and stopped here */
  | { n: number; ms: number; k: "full" };

/** One session's file stops growing at this size (a Milo left running for days never fills the disk). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Channels whose arguments and answers are never kept (a sign-in code, a calendar feed link with its key in it, and
 *  whole chats on their way to the account: once more, every few seconds, for nothing). */
export const NEVER_KEEP = new Set(["milo:account-verify", "milo:account-signin", "milo:d2l-feed-url", "milo:feed-connect", "milo:feed-fetch", "milo:sync-exchange"]);

export class SessionRecord {
  readonly file: string;
  private n = 0;
  private bytes = 0;
  private readonly t0: number;
  private dead = false;
  constructor(
    private readonly dir: string,
    stamp: string,
    version: string,
    now = Date.now()
  ) {
    this.t0 = now;
    this.file = path.join(dir, `rec-${stamp}.jsonl`);
    fs.mkdirSync(dir, { recursive: true });
    this.write({ k: "start", version, at: new Date(now).toISOString() }, now);
  }
  private write(body: Record<string, unknown>, now = Date.now()) {
    if (this.dead) return;
    try {
      const line = JSON.stringify({ n: ++this.n, ms: now - this.t0, ...body }) + "\n";
      this.bytes += Buffer.byteLength(line);
      if (this.bytes > MAX_FILE_BYTES) {
        this.dead = true;
        fs.appendFileSync(this.file, JSON.stringify({ n: this.n, ms: now - this.t0, k: "full" }) + "\n", { mode: 0o600 });
        return;
      }
      fs.appendFileSync(this.file, line, { mode: 0o600 });
    } catch {
      this.dead = true; // recording must never break Milo: one failure and it stops trying
    }
  }
  // (Every entry point swallows its own errors: recording can never break the call it records. Review, Dec 9.)
  private safe(make: () => Record<string, unknown>) {
    if (this.dead) return;
    try {
      this.write(make());
    } catch {
      /* an odd value: that one entry is skipped */
    }
  }
  ask(ch: string, args: unknown[], out: unknown, took: number, crashed = false) {
    this.safe(() => (NEVER_KEEP.has(ch) ? { k: "ask", ch, args: "(not kept)", out: "(not kept)", took } : { k: "ask", ch, args: full(args), out: full(out), took, ...(crashed ? { crashed: true } : {}) }));
  }
  tell(ch: string, args: unknown[]) {
    this.safe(() => ({ k: "tell", ch, args: NEVER_KEEP.has(ch) ? "(not kept)" : full(args) }));
  }
  push(ch: string, args: unknown[]) {
    this.safe(() => ({ k: "push", ch, args: NEVER_KEEP.has(ch) ? "(not kept)" : full(args) }));
  }
  flag(note: string) {
    this.safe(() => ({ k: "flag", note: String(note ?? "").slice(0, 500) }));
  }
}

/** Read a record file back (the replay harness and its tests). Bad lines are skipped. */
export function readRecord(file: string): RecLine[] {
  const out: RecLine[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as RecLine);
    } catch {
      /* a torn last line (the app was killed mid-write) */
    }
  }
  return out;
}

/** Start recording if this Mac's owner turned it on; always clear out week-old files. null = off. */
export function startRecord(logDir: string, stamp: string, version: string, env: NodeJS.ProcessEnv = process.env): SessionRecord | null {
  const dir = path.join(logDir, "record");
  pruneOld(dir);
  if (!recordOn(logDir, env)) return null;
  try {
    return new SessionRecord(dir, stamp, version);
  } catch {
    return null;
  }
}
