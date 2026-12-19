// How the sort bench scores one case. Pure (no AI, no imports) so a free unit test can pin it.
// Jake, Dec 19: asking is the right answer when a case is genuinely unsure; a confident wrong answer is the real failure.
//   a) a normal answer passes only if it equals the wanted kind.
//   b) an ask passes (ASK-OK) only if the wanted kind is one of its two choices, the case is NOT rule-sure, and the run
//      has not asked more than `maxAsks` times already (an ask that fails still uses up an ask: it was asked).
//   c) a rule-sure case (ruleSort decides it with no AI) never asks: any ask there fails.

/** What the sorter gave back for a case: a kind, or the two kinds it asked the student to choose between. */
export type SortGot = string | { ask: readonly string[] };
export type SortScore = { pass: boolean; askOk: boolean; why: string };
export const MAX_SORT_ASKS = 1;

/** The text the bench hands the sorter for a case (and so the text ruleSort must be run on). */
export const benchSortText = (name: string, text: string) => `Assignment: ${name}\n\n${text}`;

export function scoreSortCase(i: { wanted: string | undefined; got: SortGot; ruleSure: boolean; asksSoFar: number; maxAsks: number }): SortScore {
  const { wanted, got, ruleSure, asksSoFar, maxAsks } = i;
  if (!wanted) return { pass: false, askOk: false, why: "no wanted kind" };
  if (typeof got === "string") return got === wanted ? { pass: true, askOk: false, why: "" } : { pass: false, askOk: false, why: "wrong kind" };
  if (ruleSure) return { pass: false, askOk: false, why: "asked on a case the rules are sure of" };
  if (got.ask.length !== 2) return { pass: false, askOk: false, why: "an ask must have exactly two choices" };
  if (!got.ask.includes(wanted)) return { pass: false, askOk: false, why: `the right kind is not one of the two choices` };
  if (!(asksSoFar < maxAsks)) return { pass: false, askOk: false, why: `too many asks in one run (allowed ${maxAsks})` };
  return { pass: true, askOk: true, why: "" };
}
