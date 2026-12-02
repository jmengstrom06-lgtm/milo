// "Milo got this wrong": the app side. Nothing leaves the Mac until the student has said yes once (consent), and
// then only the flagged exchange: their message, Milo's reply, their optional one-line correction, the app version,
// which feature answered, and the two times. Masked (emails, phone numbers, student IDs) before it is sent.
// Never screenshots, files, D2L data, grades, emails or the account's name. Pure: the caller passes the I/O.

import { buildReport, type ReportPayload } from "./reportCore";

export * from "./reportCore";

/** The one-time consent, word for word. Shown before the first report; the yes is saved on this Mac. */
export const CONSENT_TEXT = [
  "Send this conversation snippet to Milo's team so we can fix it?",
  "Only your message, Milo's reply, and your note go. Never your screen, files, grades, D2L or email.",
  "Emails, phone numbers and ID numbers are hidden first. You can see and delete your reports any time.",
];

export type ReportInput = {
  student: string;
  milo: string;
  correction?: string;
  feature?: string;
  askedAt?: number | string | null;
  answeredAt?: number | string | null;
};

export type SentReport = { id: string; created_at: string; student_text: string; milo_text: string; correction: string | null; feature: string };

export type ReportDeps = {
  /** true once the student said yes to CONSENT_TEXT */
  consented: () => boolean;
  version: string;
  /** POST to the backend's report routes; null = not signed in / offline */
  post: (route: "report" | "reports" | "report-delete", body: unknown) => Promise<{ status: number; data: any } | null>;
};

/** What would be sent, for the preview on screen (same masking as the real send). (pure) */
export function previewReport(input: ReportInput, version: string): ReportPayload | null {
  const r = buildReport({ student: input.student, milo: input.milo, correction: input.correction, version, feature: input.feature, askedAt: input.askedAt, answeredAt: input.answeredAt });
  return r.ok ? r.payload : null;
}

export async function sendWrongReport(input: ReportInput, deps: ReportDeps): Promise<{ ok: boolean; needConsent?: boolean; text: string; id?: string }> {
  // Consent gate: no consent, nothing is built or sent.
  if (!deps.consented()) return { ok: false, needConsent: true, text: "First, say if it's okay to send it." };
  const built = buildReport({ student: input.student, milo: input.milo, correction: input.correction, version: deps.version, feature: input.feature, askedAt: input.askedAt, answeredAt: input.answeredAt });
  if (!built.ok) return { ok: false, text: built.error === "no_reply" ? "I don't have a reply of mine to report yet." : "I couldn't tell what you asked. Try the button on my reply." };
  const r = await deps.post("report", built.payload).catch(() => null);
  if (!r) return { ok: false, text: "I couldn't send that. Check your internet and try again." };
  if (r.status === 429) return { ok: false, text: typeof r.data?.text === "string" ? r.data.text : "That's a lot of reports at once. Try again in a bit." };
  if (r.status >= 300) return { ok: false, text: "I couldn't send that one. Try again later." };
  return { ok: true, id: typeof r.data?.id === "string" ? r.data.id : undefined, text: "Thanks. Sent to Milo's team so I get it right next time." };
}

export async function listWrongReports(deps: ReportDeps): Promise<{ ok: boolean; reports: SentReport[]; text?: string }> {
  const r = await deps.post("reports", {}).catch(() => null);
  if (!r || r.status >= 300 || !Array.isArray(r.data?.reports)) return { ok: false, reports: [], text: "I couldn't load your reports right now." };
  return { ok: true, reports: r.data.reports as SentReport[] };
}

export async function deleteWrongReport(id: string, deps: ReportDeps): Promise<{ ok: boolean; text: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return { ok: false, text: "That report wasn't found." };
  const r = await deps.post("report-delete", { id }).catch(() => null);
  return r && r.status < 300 ? { ok: true, text: "Deleted." } : { ok: false, text: "I couldn't delete that. Try again." };
}

/**
 * "That's wrong", "you got that wrong", "Milo got that wrong, it's 42": a report of Milo's last reply.
 * Returns the optional correction they said after it. Not "that was wrong" (that one is the bug flag). (pure)
 */
export function wrongPhrase(raw: string): { correction: string } | null {
  const t = String(raw ?? "").replace(/[’‘]/g, "'").trim();
  const m = t.match(
    /^(?:hey |no,? |nope,? )?(?:milo,? )?(?:that'?s|that is|this is|this'?s|you'?re|you are|your answer is|that answer is) (?:wrong|not right|incorrect|not correct)\b|^(?:hey |no,? )?(?:milo,? )?(?:you|milo) got (?:that|this|it|that one|the answer) wrong\b|^(?:wrong answer|milo got this wrong|report (?:that|this) (?:as )?wrong)\b/i
  );
  if (!m) return null;
  const rest = t.slice(m[0].length).replace(/^[\s,.;:!-]+/, "").replace(/^(?:milo[,.]?\s*)/i, "");
  const correction = rest.replace(/^(?:it(?:'s| is| should be| should have been)|the (?:right |real |correct )?answer is|should be|actually)\s*/i, "").replace(/[.!]+$/, "").trim();
  return { correction: correction.slice(0, 300) };
}
