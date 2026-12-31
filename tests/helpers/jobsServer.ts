// What the server says about big jobs, for the app's tests. The real one (backend/milo/spendCore.ts) when this branch has it, so that a word or a kind
// that changes there is seen here; until the two branches are together, a copy of what the tests need from docs/jobs-and-budgets.md.
import * as server from "../../backend/milo/spendCore";

const real = server as unknown as Partial<typeof copy>;
const units: Record<string, string | null> = { homework: "problems", paper: "pages", long_paper: "pages", study_set: "items", practice_exam: "questions", study_guide: null, reading: "pages", book: "pages", deck: "slides", research: null, mac_job: "actions", other: null };
type Job = { kind: string; size: number };
const copy = {
  JOBS: units as Record<string, unknown>,
  jobOf: (kind: string, size?: number): Job | null => (kind in units ? { kind, size: size ?? 1 } : null),
  jobText: (_why: string, _m: never, _j: Job, fits: number): string => `There isn't enough left of this month's AI for all of that.${fits ? ` There is enough for the first ${fits} ${units[_j.kind]}, if you want that.` : ""} It starts again February 1.`,
  JOB_LIMIT_TEXT: "This got much bigger than it should have, so I stopped it before it used up your month.",
  GIVEN_TEXT: { all: "That didn't work out, so it didn't use any of your month.", part: "That didn't work out, so I gave you back a part of what it used.", none: "" },
};
export const JOBS = real.JOBS ?? copy.JOBS, jobOf = real.jobOf ?? copy.jobOf, jobText = real.jobText ?? copy.jobText, JOB_LIMIT_TEXT = real.JOB_LIMIT_TEXT ?? copy.JOB_LIMIT_TEXT, GIVEN_TEXT = real.GIVEN_TEXT ?? copy.GIVEN_TEXT;
