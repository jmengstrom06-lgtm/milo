// "Milo got this wrong" reports: the rules both sides share (redaction, limits, rate limit, duplicate key).
// Pure, no imports. The server keeps a byte-for-byte copy at backend/milo/reportCore.ts (Supabase bundles only
// the function's own folder); tests/wrongReport.test.ts fails if the two ever differ.

/** Hard limits. The app trims to these; the server and the table reject anything over them. */
export const REPORT_LIMITS = {
  student: 2000, // the student's message
  milo: 4000, // Milo's reply
  correction: 300, // "what should it have been?" (one line)
  version: 40,
  feature: 40,
  body: 16_000, // the whole JSON body, in characters
} as const;

/** At most this many reports per student: a short burst, and a day. */
export const REPORT_RATE = { burst: 5, burstMinutes: 10, day: 30 } as const;

/** Bytes read from a report request at most (16,000 characters of UTF-8 is at most 64,000 bytes). */
export const REPORT_MAX_BYTES = 64_000;

/** The only fields a report carries. Anything else in a body is dropped. */
export type ReportPayload = {
  student_text: string;
  milo_text: string;
  correction: string | null;
  app_version: string;
  feature: string;
  asked_at: string | null; // ISO time the student asked
  answered_at: string | null; // ISO time Milo answered
  fingerprint: string;
  redactions: number;
};

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Spelled-out emails: "me at gmail dot com", "jake [at] tcu (dot) edu", "kid (at) school.edu"
const AT = String.raw`(?:\s*(?:@|\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*|\s+at\s+)`;
const DOT = String.raw`(?:\s*(?:\.|\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*|\s+dot\s+)`;
const EMAIL_SPELLED = new RegExp(String.raw`[A-Za-z0-9._%+-]+${AT}[A-Za-z0-9-]+(?:${DOT}[A-Za-z0-9-]+)*?${DOT}(?:com|edu|org|net|gov|io|us|uk|ca|info|biz|me|co)\b`, "gi");
// US-style phone numbers: 817-555-0142, (817) 555 0142, +1 817.555.0142
const PHONE = /(?<![\w.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?![\w])/g;
// "student ID 123456789", "TCU ID: A1234567", "ID# 1234567", "id number is 7654321"
const LABELED_ID = /\b((?:student|tcu|school|campus|banner)\s*(?:id|number|no\.?|#)|id\s*(?:#|number|no\.?)|my id)(\s*(?:is|:|#|-)?\s*)([A-Za-z]?\d[\d -]{3,20}\d|[A-Za-z]?\d{4,})\b/gi;
// Social Security style: 123-45-6789
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
// Any run of digits, with spaces, dashes or brackets between groups ("8 1 7 5 5 5 0 1 4 2", "1234 5678 90",
// "817-555-01 42"). Not part of a decimal or a 1,000,000-style number. Which runs are masked: see digitRun.
const DIGIT_RUN = /(?<![\d.,])\d+(?:[ \t\-\u2013()]{1,3}\d+)*(?!\d|[.,]\d)/g;
const DATE = /^(?:\d{4}[-\u2013]\d{1,2}[-\u2013]\d{1,2}|(?:0?[1-9]|1[0-2])[-\u2013](?:0?[1-9]|[12]\d|3[01])[-\u2013]\d{4})$/;
const YEARS = /^(?:1[5-9]|20)\d{2}\s*[-\u2013]\s*(?:1[5-9]|20)\d{2}$/;

/**
 * Is this run of digits a phone number or an ID? Counted with the separators collapsed: 7 or more digits in one
 * group, or spread over groups that look like one number (all single digits, two groups of 3+, or a group of 4+).
 * Dates (2026-12-03) and year ranges (1914-1918) are kept. Short lists like "90 85 77 92" are kept. (pure)
 */
function digitRun(run: string): "[phone]" | "[id]" | null {
  const groups = run.split(/[^\d]+/).filter(Boolean);
  const digits = groups.join("");
  if (digits.length < 7) return null;
  if (groups.length > 1) {
    if (DATE.test(run.trim()) || YEARS.test(run.trim())) return null;
    const oneNumber = groups.every((g) => g.length === 1) || groups.filter((g) => g.length >= 3).length >= 2 || groups.some((g) => g.length >= 4);
    if (!oneNumber) return null;
  }
  return digits.length === 10 || (digits.length === 11 && digits[0] === "1") ? "[phone]" : "[id]";
}

/**
 * Mask emails, phone numbers and student IDs (best effort: a person can still spell one out in a way this misses,
 * which is why the student sees exactly what is sent first). Fullwidth and other compatibility characters are
 * folded first (NFKC), so "＠" and "８１７" count. Returns the masked text and how many things were masked. (pure)
 */
export function redact(text: string): { text: string; count: number } {
  let count = 0;
  const mask = (label: string) => () => {
    count++;
    return label;
  };
  let t = String(text ?? "").normalize("NFKC").replace(/[\u3002\uFF61]/g, ".");
  t = t.replace(EMAIL, mask("[email]"));
  t = t.replace(EMAIL_SPELLED, mask("[email]"));
  t = t.replace(SSN, mask("[id]"));
  t = t.replace(LABELED_ID, (_m, label: string, sep: string) => {
    count++;
    return `${label}${sep}[id]`;
  });
  t = t.replace(PHONE, mask("[phone]"));
  t = t.replace(DIGIT_RUN, (run) => {
    const label = digitRun(run);
    if (!label) return run;
    count++;
    return label;
  });
  return { text: t, count };
}

/**
 * Read a request body with a hard byte cap, even when it arrives in chunks with no content-length. Stops reading
 * (and cancels the stream) as soon as the cap is passed. null = too big. (pure: works on any ReadableStream)
 */
export async function readCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string | null> {
  if (!body) return "";
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Cut to n characters, ending in an ellipsis when cut. (pure) */
export function clip(s: string, n: number): string {
  const t = String(s ?? "").trim();
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + "…";
}

/** The "what should it have been?" box: one line, trimmed, capped. Empty = null. (pure) */
export function oneLine(s: string | null | undefined, n: number = REPORT_LIMITS.correction): string | null {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t ? clip(t, n) : null;
}

/** Short stable key for "the same mistake": the student's words + Milo's reply, case and spacing ignored. (pure) */
export function fingerprint(student: string, milo: string): string {
  const norm = (s: string) => String(s ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9[\]]+/g, " ").trim();
  const s = `${norm(student)}\u0000${norm(milo).slice(0, 400)}`;
  // FNV-1a, 2 x 32 bits (no crypto needed: this only groups duplicates)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  const t = d.getTime();
  return Number.isFinite(t) && t > Date.UTC(2020, 0, 1) && t < Date.now() + 864e5 ? d.toISOString() : null;
};
const label = (v: unknown, n: number) => String(v ?? "").replace(/[^A-Za-z0-9._:/ -]+/g, "").trim().slice(0, n) || "unknown";

/**
 * Build the one thing that is sent: the flagged exchange, masked and trimmed, plus version, feature and times.
 * Used by the app before sending and again by the server on what arrives (never trust the app). (pure)
 */
export function buildReport(input: {
  student: unknown;
  milo: unknown;
  correction?: unknown;
  version?: unknown;
  feature?: unknown;
  askedAt?: unknown;
  answeredAt?: unknown;
}): { ok: true; payload: ReportPayload } | { ok: false; error: string } {
  // cut very long text before masking (bounds the work), then to the limit after
  const s = redact(String(input.student ?? "").slice(0, REPORT_LIMITS.student * 2));
  const m = redact(String(input.milo ?? "").slice(0, REPORT_LIMITS.milo * 2));
  const c = redact(oneLine(typeof input.correction === "string" ? input.correction : "") ?? "");
  const student_text = clip(s.text, REPORT_LIMITS.student);
  const milo_text = clip(m.text, REPORT_LIMITS.milo);
  if (!milo_text) return { ok: false, error: "no_reply" };
  if (!student_text) return { ok: false, error: "no_message" };
  return {
    ok: true,
    payload: {
      student_text,
      milo_text,
      correction: c.text ? clip(c.text, REPORT_LIMITS.correction) : null,
      app_version: label(input.version, REPORT_LIMITS.version),
      feature: label(input.feature, REPORT_LIMITS.feature),
      asked_at: isoOrNull(input.askedAt),
      answered_at: isoOrNull(input.answeredAt),
      fingerprint: fingerprint(student_text, milo_text),
      redactions: s.count + m.count + c.count,
    },
  };
}

/**
 * Server-side check of a raw request body (a string). Rejects oversize bodies and fields over the limits
 * instead of trimming them (a well-behaved app never sends them), then rebuilds the payload with buildReport,
 * which masks again and drops unknown fields. (pure)
 */
export function validateReportBody(raw: string): { ok: true; payload: ReportPayload } | { ok: false; status: number; error: string } {
  if (typeof raw !== "string" || !raw.length) return { ok: false, status: 400, error: "empty" };
  if (raw.length > REPORT_LIMITS.body) return { ok: false, status: 413, error: "too_big" };
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, error: "bad_json" };
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, status: 400, error: "bad_body" };
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  if (str("student_text").length > REPORT_LIMITS.student) return { ok: false, status: 413, error: "student_text_too_long" };
  if (str("milo_text").length > REPORT_LIMITS.milo) return { ok: false, status: 413, error: "milo_text_too_long" };
  if (str("correction").length > REPORT_LIMITS.correction) return { ok: false, status: 413, error: "correction_too_long" };
  const r = buildReport({
    student: str("student_text"),
    milo: str("milo_text"),
    correction: str("correction"),
    version: b.app_version,
    feature: b.feature,
    askedAt: b.asked_at,
    answeredAt: b.answered_at,
  });
  return r.ok ? r : { ok: false, status: 400, error: r.error };
}

/** Rate limit from the student's own recent report times (ms). (pure) */
export function rateDecision(times: number[], now: number): { ok: true } | { ok: false; retryMinutes: number; why: "burst" | "day" } {
  const burstFrom = now - REPORT_RATE.burstMinutes * 60e3;
  const dayFrom = now - 24 * 3600e3;
  const inDay = times.filter((t) => t > dayFrom && t <= now).sort((a, b) => a - b);
  if (inDay.length >= REPORT_RATE.day) return { ok: false, why: "day", retryMinutes: Math.max(1, Math.ceil((inDay[inDay.length - REPORT_RATE.day] - dayFrom) / 60e3)) };
  const inBurst = inDay.filter((t) => t > burstFrom);
  if (inBurst.length >= REPORT_RATE.burst) return { ok: false, why: "burst", retryMinutes: Math.max(1, Math.ceil((inBurst[inBurst.length - REPORT_RATE.burst] - burstFrom) / 60e3)) };
  return { ok: true };
}
