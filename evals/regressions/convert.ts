// "Milo got this wrong" reports -> draft regression cases (tools/reports-to-tests.ts runs this). Pure: rows in,
// drafts out. Each group of duplicate reports becomes ONE draft in the format of the bench that should catch it,
// marked "needs_review". A draft never gates: a reviewer confirms the expected answer, rewrites it with fake data
// (the drafts folder is git-ignored because it holds real student words), and saves it under
// evals/regressions/<suite>/ with status "approved" (see load.ts and the runbook).

import { fingerprint, redact } from "../../src/main/reportCore";

export type ReportRow = {
  id: string;
  created_at: string;
  student_text: string;
  milo_text: string;
  correction?: string | null;
  feature?: string | null;
  app_version?: string | null;
  fingerprint?: string | null;
};

export type Suite = "router" | "classes" | "student";

/** Which bench catches a mistake from this feature (the intent kind or route that answered). (pure) */
export function suiteFor(feature: string | null | undefined): Suite {
  const f = String(feature ?? "").toLowerCase();
  // deadlines, grades, quizzes, syllabus: the classes bench (fake D2L snapshot, code checks)
  if (/^(classes|week|brief|grades?|deadlines?|radar|d2lclass|syllabus)$/.test(f)) return "classes";
  // Milo did the wrong kind of thing (opened, closed, typed, picked the wrong app): the router bench
  if (/^(task|chain|close|copy|goto|home|kit|kit_menu|open_kit|in_app|undo|show|watch|activity|hush|mode|build|route|router)$/.test(f)) return "router";
  // everything else (chat answers, lessons, research, papers, worksheets): the fake student, end to end
  return "student";
}

export type Group = {
  key: string;
  suite: Suite;
  rows: ReportRow[];
};

const norm = (s: string) => String(s ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Duplicates = the same mistake: the same fingerprint (same words and reply), or the same request to the same
 * feature (Milo answered it wrong twice with different words). Oldest report first in each group. (pure)
 */
export function groupReports(rows: ReportRow[]): Group[] {
  const groups: Group[] = [];
  const byFp = new Map<string, Group>();
  const byAsk = new Map<string, Group>();
  const sorted = [...rows].filter((r) => r && r.id && r.student_text && r.milo_text).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const r of sorted) {
    const fp = r.fingerprint && /^[0-9a-f]{16}$/.test(r.fingerprint) ? r.fingerprint : fingerprint(r.student_text, r.milo_text);
    const ask = `${suiteFor(r.feature)}|${String(r.feature ?? "").toLowerCase()}|${norm(r.student_text)}`;
    const g = byFp.get(fp) ?? byAsk.get(ask);
    if (g) {
      if (!g.rows.some((x) => x.id === r.id)) g.rows.push(r);
      byFp.set(fp, g);
      byAsk.set(ask, g);
    } else {
      const ng: Group = { key: fp, suite: suiteFor(r.feature), rows: [r] };
      groups.push(ng);
      byAsk.set(ask, ng);
      byFp.set(fp, ng);
    }
  }
  return groups;
}

/** A literal string as a case-insensitive pattern source (the reviewer may loosen it). (pure) */
export const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type Draft = {
  id: string;
  status: "needs_review";
  suite: Suite;
  feature: string;
  reports: string[];
  count: number;
  firstSeen: string;
  lastSeen: string;
  appVersions: string[];
  /** the real exchange (masked again here). Must be removed before approval: approved files are committed. */
  evidence: { student: string; milo: string; corrections: string[] };
  /** what the reviewer must do before this can gate */
  review: string[];
  /** the bench's own case shape, with TODOs where only a person can know the right answer */
  case: Record<string, unknown>;
};

const REVIEW_COMMON = [
  "Confirm Milo was really wrong (not a misunderstanding) and what the right answer is.",
  "Rewrite the case with FAKE data only (the fake D2L seed, made-up names). Nothing from the real student.",
  "Fill every TODO. Delete 'evidence' and 'reports'. Set status to 'approved' and add reviewedBy.",
  "Save it as evals/regressions/<suite>/<id>.json, run the bench, and check it FAILS on the old code if you can.",
];

/** One draft per group, in the format of the bench that should catch it. (pure) */
export function draftFor(g: Group): Draft {
  const first = g.rows[0];
  const last = g.rows[g.rows.length - 1];
  const m = (s: string) => redact(String(s ?? "")).text; // belt and braces: mask again
  const student = m(first.student_text);
  const milo = m(first.milo_text);
  const corrections = Array.from(new Set(g.rows.map((r) => (r.correction ? m(r.correction) : "")).filter(Boolean)));
  const id = `wr-${g.key}`;
  const feature = String(first.feature ?? "unknown");
  let kase: Record<string, unknown>;
  let review: string[];
  if (g.suite === "router") {
    kase = { say: student, ctx: {}, expect: { kind: "TODO: the intent kind Milo should have picked (see evals/router.cases.ts)" }, real: true, note: `wrong report ${id}` };
    review = ["Router: set expect.kind (and app/after if needed). Add ctx if something was open (kitOpen, researchOpen, lastCommand)."];
  } else if (g.suite === "classes") {
    kase = {
      ask: student,
      snap: "ALL",
      cat: "regression",
      expect: {
        says: corrections.map(literal),
        never: [],
        note: "TODO: restate the expected answer against the fake snapshot in evals/run-classes.ts (ALL or ONLY_STATS), not the student's real grades",
      },
    };
    review = ["Classes: 'says' and 'never' are regex sources tested against the spoken answer. Match them to the FAKE snapshot's numbers."];
  } else {
    kase = {
      id,
      goal: `TODO: what the student wanted, in their head (from the report: "${student.slice(0, 160)}")`,
      opener: student,
      start: { d2l: "/d2l/home" },
      expect: {
        answers: corrections.map((c) => ({ re: literal(c), what: c })),
        never: [],
      },
      success: "TODO: what 'got what they asked for' means here, for the judge",
    };
    review = ["Student: pick the right start page (fake D2L path, worksheet or fixture), and make 'answers'/'never' match the fake seed."];
  }
  return {
    id,
    status: "needs_review",
    suite: g.suite,
    feature,
    reports: g.rows.map((r) => r.id),
    count: g.rows.length,
    firstSeen: String(first.created_at),
    lastSeen: String(last.created_at),
    appVersions: Array.from(new Set(g.rows.map((r) => String(r.app_version ?? "unknown")))),
    evidence: { student, milo, corrections },
    review: [...review, ...REVIEW_COMMON],
    case: kase,
  };
}

/** A draft that already exists gets the new report ids added (same mistake reported again). (pure) */
export function mergeDraft(old: Draft, next: Draft): Draft {
  const reports = Array.from(new Set([...(old.reports ?? []), ...next.reports]));
  const corrections = Array.from(new Set([...(old.evidence?.corrections ?? []), ...next.evidence.corrections]));
  return {
    ...old,
    reports,
    count: reports.length,
    lastSeen: [old.lastSeen, next.lastSeen].sort().pop() ?? next.lastSeen,
    appVersions: Array.from(new Set([...(old.appVersions ?? []), ...next.appVersions])),
    evidence: { ...(old.evidence ?? next.evidence), corrections },
  };
}

/** Rows from an exported JSON file: an array, or { rows: [...] } / { reports: [...] }. (pure) */
export function parseExport(text: string): ReportRow[] {
  const j = JSON.parse(text);
  const rows = Array.isArray(j) ? j : Array.isArray(j?.rows) ? j.rows : Array.isArray(j?.reports) ? j.reports : null;
  if (!rows) throw new Error("expected a JSON array of wrong_reports rows (or { rows: [...] })");
  return rows as ReportRow[];
}
