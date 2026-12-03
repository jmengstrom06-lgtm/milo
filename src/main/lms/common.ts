// Small pieces every adapter shares. Pure.

import type { RetryOpts } from "./http";
import type { WorkKind } from "./model";

export type ReadOpts = {
  now?: number;
  /** The student's IANA time zone (all-day dates land on their calendar day). */
  tz?: string;
  /** Rows per page to ask for (tests use small pages to exercise paging). */
  perPage?: number;
  /** Most pages to follow for one list (a runaway "next" link can't loop forever). */
  maxPages?: number;
  retry?: RetryOpts;
  /** How many requests at once. */
  parallel?: number;
};

/** ISO text -> epoch ms; missing or bad = null (unknown, never a made-up date). */
export const isoMs = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
/** Unix seconds (Moodle) -> epoch ms; 0 / missing = not set. */
export const secMs = (s: number | null | undefined): number | null => (typeof s === "number" && Number.isFinite(s) && s > 0 ? s * 1000 : null);

/** Exams by name; the LMS's own type decides quizzes and discussions. */
export const examOr = (title: string, k: WorkKind): WorkKind => (k === "assignment" && /\b(final exam|midterm|exam)\b/i.test(title) ? "exam" : k);
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Course "short" name: the name without a trailing section or term in brackets. */
export const shortOf = (name: string) => name.replace(/\s*[([][^)\]]*[)\]]\s*$/, "").replace(/\s+\d{3}(\/\d{3})*$/, "").trim() || name;
/** Is this due around now (worth checking turn-in status for)? */
export const nearNow = (t: number | null, now: number, back = 14, ahead = 30) => t == null || (t > now - back * 86400e3 && t < now + ahead * 86400e3);
export const MAX_ABOUT = 2000;
