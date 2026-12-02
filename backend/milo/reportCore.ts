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
// US-style phone numbers: 817-555-0142, (817) 555 0142, +1 817.555.0142
const PHONE = /(?<![\w.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?![\w])/g;
// "student ID 123456789", "TCU ID: A1234567", "ID# 1234567", "id number is 7654321"
const LABELED_ID = /\b((?:student|tcu|school|campus|banner)\s*(?:id|number|no\.?|#)|id\s*(?:#|number|no\.?)|my id)(\s*(?:is|:|#|-)?\s*)([A-Za-z]?\d[\d-]{3,14})\b/gi;
// A bare run of 7 to 10 digits that is not part of a decimal or a 1,000,000-style number (IDs, phone numbers
// with no dashes). Privacy first: a long integer in a math answer is masked too.
const BARE_ID = /(?<![\d.,])\d{7,10}(?![\d]|[.,]\d)/g;
// Social Security style: 123-45-6789
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;

/** Mask emails, phone numbers and student IDs. Returns the masked text and how many things were masked. (pure) */
export function redact(text: string): { text: string; count: number } {
  let count = 0;
  const mask = (label: string) => () => {
    count++;
    return label;
  };
  let t = String(text ?? "");
  t = t.replace(EMAIL, mask("[email]"));
  t = t.replace(SSN, mask("[id]"));
  t = t.replace(LABELED_ID, (_m, label: string, sep: string) => {
    count++;
    return `${label}${sep}[id]`;
  });
  t = t.replace(PHONE, mask("[phone]"));
  t = t.replace(BARE_ID, mask("[id]"));
  return { text: t, count };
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
  const s = redact(String(input.student ?? ""));
  const m = redact(String(input.milo ?? ""));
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
