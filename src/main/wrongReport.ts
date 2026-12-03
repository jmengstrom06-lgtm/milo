// "Milo got this wrong": the app side. Nothing leaves the Mac until the student has said yes once (consent), and
// then only the flagged exchange: their message, Milo's reply, their optional one-line correction, the app version,
// which feature answered, and the two times. Masked (emails, phone numbers, student IDs) before it is sent.
// Never screenshots, files, D2L data, grades, emails or the account's name. Pure: the caller passes the I/O.

import { buildReport, type ReportPayload } from "./reportCore";

export * from "./reportCore";

/** The one-time consent, word for word. Shown before the first report; the yes is saved on this Mac. */
export const CONSENT_TEXT = [
  "Send this conversation snippet to Milo's team so we can fix it?",
  "It sends only your message, Milo's reply and your note. Nothing else from your Mac.",
  "Milo tries to hide emails, phone numbers and ID numbers. Check the preview before sending; it can include grades or names that appear in the chat.",
  "You can see and delete your reports any time.",
];

/** The line under the preview on every report. */
export const PREVIEW_NOTE = "Milo tries to hide emails, phone numbers and ID numbers. Check the preview: it can include grades or names from the chat.";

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

// ---- which exchange "that's wrong" is about ------------------------------------------------------------------------
/** One request and Milo's answer to it. report = the request was itself "that's wrong" (never reported). */
export type Turn = { ask: string; at: number; report: boolean; reply?: string; replyAt?: number; feature?: string };

/** A reply belongs to the request before it only this long (a later line is not an answer to it). */
export const REPLY_WINDOW_MS = 10 * 60e3;

/** The student asked something: a new turn (keeps the last few). (pure) */
export function noteAsk(turns: Turn[], ask: string, at: number): Turn[] {
  return [...turns.slice(-4), { ask, at, report: !!wrongPhrase(ask) }];
}

/**
 * Milo said something. It is the answer to the newest request when it comes soon after it, that request is not a
 * report, and the line is not an aside (a heads-up Milo starts himself, or the report card's own "Thanks, sent").
 * The last such line wins (a "Let me look…" is replaced by the answer that follows). (pure)
 */
export function noteReply(turns: Turn[], text: string, at: number, feature: string, aside = false): Turn[] {
  const last = turns[turns.length - 1];
  if (aside || !last || last.report || at - last.at > REPLY_WINDOW_MS || !String(text ?? "").trim()) return turns;
  return [...turns.slice(0, -1), { ...last, reply: text, replyAt: at, feature }];
}

/** The exchange to report: the newest non-report request that Milo answered. (pure) */
export function exchangeToReport(turns: Turn[]): { student: string; milo: string; feature?: string; askedAt: number; answeredAt: number | null } | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.report) continue;
    if (!t.reply || !t.ask.trim()) return null; // the last real request got no answer: nothing to report
    return { student: t.ask, milo: t.reply, feature: t.feature, askedAt: t.at, answeredAt: t.replyAt ?? null };
  }
  return null;
}
