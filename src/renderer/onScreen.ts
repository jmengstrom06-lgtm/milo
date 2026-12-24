// What Milo has on the screen, by the class name of its outer box. The parts that draw these boxes take the name from
// here, and so does whoever asks "is something on?" (kit/KitHost.tsx, before Milo brings something up by himself): a box
// that gets another name can't be missed. Pure.

export const ON_SCREEN = {
  /** a homework lesson */
  lesson: "notebook",
  /** a side panel: research, a quiz, the brief, one of Milo's apps */
  panel: "rp",
  radar: "rd",
  writing: "wc",
  gamePlan: "gp",
  lockIn: "lk-hud",
  lockInStart: "lk-intro",
  lockInEnd: "lk-recap",
  setup: "fr",
  apps: "kit-ring",
  /** a line of Milo's or the student's */
  bubble: "bubble-say",
} as const;

/** Drawn by App.tsx and the worksheet sweep, which write these names themselves: a question of Milo's, the "Got it"
 *  card, the chat, the ring while he listens, the check of a page, a sweep. */
const BY_APP = ["offer", "got-it", "mc", "ear-ring", "pf", "hud"];

export const somethingOn = (): boolean => !!document.querySelector([...Object.values(ON_SCREEN), ...BY_APP].map((c) => `.${c}`).join(", "));
