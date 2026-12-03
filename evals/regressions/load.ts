// Approved regression cases from "Milo got this wrong" reports: evals/regressions/<suite>/<id>.json.
// Only files with status "approved" load; drafts (status "needs_review", in the git-ignored drafts/ folder) never
// gate. An approved file must not carry the real report (no 'evidence', no 'reports'): it is committed to the repo.
// A bad file throws, so the bench fails loudly instead of silently dropping a regression.
import fs from "node:fs";
import path from "node:path";
import type { Suite } from "./convert";
import { redact } from "../../src/main/reportCore";

export const REGRESSIONS_DIR = __dirname;

export type Approved = { id: string; suite: Suite; status: "approved"; reviewedBy: string; case: Record<string, unknown> };

/** Check one parsed file. Returns the problem, or null when it may gate. (pure) */
export function approvedProblem(j: Record<string, unknown>, suite: Suite): string | null {
  if (j.status !== "approved") return `status is ${JSON.stringify(j.status)}, not "approved"`;
  if (j.suite !== suite) return `suite is ${JSON.stringify(j.suite)}, not ${suite}`;
  if ("evidence" in j || "reports" in j) return "still holds the real report ('evidence'/'reports'): rewrite with fake data and remove them";
  if (typeof j.reviewedBy !== "string" || !j.reviewedBy.trim()) return "no reviewedBy";
  if (!j.case || typeof j.case !== "object") return "no case";
  if (/TODO/.test(JSON.stringify(j.case))) return "a TODO is left in the case";
  // committed to a public repo: anything that looks like an email, phone number or ID means it wasn't rewritten
  // (the case's own id, wr-<hex key>, is not data)
  if (redact(JSON.stringify(j.case).replace(/\bwr-[0-9a-f]{16}\b/g, "wr-id")).count > 0) return "looks like it still has private data (an email, phone number or ID): rewrite it with fake data";
  return null;
}

/** The approved cases of one bench (raw JSON shapes; each bench converts them). */
export function approvedCases(suite: Suite, dir: string = path.join(REGRESSIONS_DIR, suite)): Approved[] {
  if (!fs.existsSync(dir)) return [];
  const out: Approved[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<string, unknown>;
    const why = approvedProblem(j, suite);
    if (why) throw new Error(`evals/regressions/${suite}/${f}: ${why}`);
    out.push(j as unknown as Approved);
  }
  return out;
}

const re = (src: unknown) => new RegExp(String(src), "i");

/** Router: the case is already the router's shape ({ say, ctx, expect }). */
export function routerRegressions<T>(): T[] {
  return approvedCases("router").map((a) => ({ ...a.case, note: `regression ${a.id}` }) as T);
}

/** Classes: { ask, snap: "ALL" | "ONLY_STATS", expect: { says: [regex], never: [regex] } }. */
export function classesRegressions(): { id: string; ask: string; snap: string; says: RegExp[]; never: RegExp[] }[] {
  return approvedCases("classes").map((a) => {
    const c = a.case as { ask: string; snap?: string; expect?: { says?: string[]; never?: string[] } };
    return { id: a.id, ask: c.ask, snap: c.snap ?? "ALL", says: (c.expect?.says ?? []).map(re), never: (c.expect?.never ?? []).map(re) };
  });
}

/** Student: a Scenario with regex sources in names/answers/never. */
export function studentRegressions<T>(): T[] {
  return approvedCases("student").map((a) => {
    const c = a.case as Record<string, any>;
    const mentions = (xs: unknown) => (Array.isArray(xs) ? xs.map((m: { re: string; what: string }) => ({ re: re(m.re), what: String(m.what) })) : undefined);
    const course = c.start?.course ? { ...c.start, course: re(c.start.course) } : c.start;
    return {
      ...c,
      id: c.id ?? a.id,
      start: course,
      needs: c.needs ? re(c.needs) : undefined,
      expect: { ...c.expect, names: mentions(c.expect?.names), answers: mentions(c.expect?.answers), never: mentions(c.expect?.never) },
    } as T;
  });
}
