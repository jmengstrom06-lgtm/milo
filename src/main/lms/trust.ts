// When a scan can be believed, shared by the deadline radar (renderer/radar.ts) and the class store merge
// (lms/merge.ts), so both follow the same rules. Pure.

/** A remembered turn-in status is trusted this long after the LMS confirmed it; after that it's unknown again. */
export const DONE_TRUSTED_MS = 30 * 60e3;

/** Turn-in status right now: what the LMS said, if it said so within DONE_TRUSTED_MS; otherwise unknown. (pure) */
export const doneNow = (x: { done?: boolean | null; doneAt?: number }, now: number): boolean | undefined =>
  x.done != null && x.doneAt != null && now - x.doneAt <= DONE_TRUSTED_MS ? x.done : undefined;

/** A list that comes back empty, or far smaller than before (under half of 4 or more), is a failed read, not news:
 *  it never drops anything. (pure) */
export const scanLooksComplete = (before: number, got: number): boolean => got > 0 && !(before >= 4 && got < before * 0.5);
