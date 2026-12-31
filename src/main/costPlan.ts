// What keeps Milo cheap to run without losing anything he can do (docs/cost-plan.md). Every saving has its own switch, so one that
// turns out to make an answer worse goes off alone: MILO_SAVE_<NAME>=0, or MILO_SAVE=0 for all of them.
// Nothing here reaches a student before the paid test day in January has shown the answers are as good.

/** On or off for everyone: the one place the paid test day's result goes. (An installed app and the iPhone read no settings from
 *  outside, so this is what they have.) */
const DEFAULTS = {
  ROUTE: true, HANDOFF: true, EFFORT: true, CACHE: true, REUSE: true, SORT: true, WATCH: true, LECTURE_LOCAL: true, LECTURE_NOTES: true,
  // Round 2 (Dec 31), docs/cost-plan.md. Off: each is measured on the paid test day first, then goes on here, or never.
  PDF_WORDS: false, MATH_SMALL: false, SEARCH_SMALL: false, WATCH_SMALL: false,
  // thinking on medium where nothing is said about it, one kind of work at a time (gateway.ts, paced)
  THINK_HOMEWORK: false, THINK_SCREEN: false, THINK_PAPER: false, THINK_STUDY: false, THINK_MAKE: false, THINK_LOOKUP: false, THINK_CLASSES: false,
};
export type Saving = keyof typeof DEFAULTS;
export const SAVINGS = Object.keys(DEFAULTS) as Saving[];
/** Is this saving on? Read each time, so a test or a bench can compare both ways in one run. */
export const saves = (s: Saving): boolean => {
  const said = process.env[`MILO_SAVE_${s}`]; // ("1" switches one on that is off here)
  return process.env.MILO_SAVE !== "0" && (said === "1" || (DEFAULTS[s] && said !== "0"));
};

/** What an AI call was for: `what` on a request. Only a label, for the cost of each thing Milo does. The server keeps it with the
 *  call's cost and never sends it on, and no limit looks at it (anyone can claim anything). */
export const WHATS = ["chat", "router", "homework", "screen", "paper", "study", "make", "lookup", "classes", "files", "lecture", "room", "other"] as const;
export type What = (typeof WHATS)[number];
export const whatOf = (v: unknown): What => ((WHATS as readonly unknown[]).includes(v) ? (v as What) : "other");
/** Is this kind of work to be thought about on medium when its call says nothing? Kinds without a switch: never. */
export const thinksLess = (what: What): boolean => {
  const s = `THINK_${what.toUpperCase()}`;
  return s in DEFAULTS && saves(s as Saving);
};
