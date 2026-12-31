// What keeps Milo cheap to run without losing anything he can do (docs/cost-plan.md). Every saving has its own switch, so one that
// turns out to make an answer worse goes off alone: MILO_SAVE_<NAME>=0, or MILO_SAVE=0 for all of them.
// Nothing here reaches a student before the paid test day in January has shown the answers are as good.

export const SAVINGS = ["ROUTE", "HANDOFF", "EFFORT", "CACHE", "REUSE", "SORT", "WATCH", "LECTURE_LOCAL", "LECTURE_NOTES"] as const;
export type Saving = (typeof SAVINGS)[number];
/** Is this saving on? Read each time, so a test or a bench can compare both ways in one run. */
export const saves = (s: Saving): boolean => process.env.MILO_SAVE !== "0" && process.env[`MILO_SAVE_${s}`] !== "0";

/** What an AI call was for: `what` on a request. Only a label, for the cost of each thing Milo does. The server keeps it with the
 *  call's cost and never sends it on, and no limit looks at it (anyone can claim anything). */
export const WHATS = ["chat", "router", "homework", "screen", "paper", "study", "make", "lookup", "classes", "files", "lecture", "room", "other"] as const;
export type What = (typeof WHATS)[number];
export const whatOf = (v: unknown): What => ((WHATS as readonly unknown[]).includes(v) ? (v as What) : "other");
