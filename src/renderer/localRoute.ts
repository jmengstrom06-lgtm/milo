// Instant routing on the Mac for the commands students say most (Dec 4 2026: the AI router took 1.4 to 2.5 s on
// most requests, even "move to the top left"). Pure and strict: it answers only when it is sure, and says null
// otherwise so the AI router decides. A wrong local route is worse than a slow one. tests/localRoute.test.ts checks
// every answer it gives against the router bench's own labels (evals/router.cases.ts) and Jake's Dec 4 requests.
//
// It answers in the router's own shape (MiloRoute), so the "Got it" card knows at once that the request is
// harmless (its short beat) and App.tsx's applyRoute runs it exactly as if the router had said so.
// Commands that App.tsx already runs on its own words (stop, mute, quiz me, what's due, open home base, help me
// with this, "next" in a lesson) are listed here only to tell the card, so it never waits on the AI for them.

import { stripWake, HANDLE } from "./commands";
import { controlWords } from "./micPolicy";
import { whereGoes } from "./exact";
import { aevosLocal, type GoClass } from "./aevosGo";
import { asksWhatHeDoes, guideFor } from "../main/aevosGuide";

export type LocalCtx = {
  inLesson?: boolean;
  kitOpen?: boolean | string;
  researchOpen?: boolean;
  quizOpen?: boolean;
  toolOpen?: boolean | string;
  lockinOn?: boolean;
  /** the new Home (Aevos) is on: the student's classes in it */
  aevos?: { classes: GoClass[]; inHome?: boolean };
};
export type Where = "top-left" | "top-right" | "bottom-left" | "bottom-right" | "left" | "right" | "top" | "bottom" | "center" | "away";
export type LocalRoute = {
  kind: "move" | "look" | "brief" | "quiz" | "aevos" | "chat";
  where?: Where;
  mode?: "teach" | "help" | "do";
  request?: string;
  /** how App.tsx will run it: "route" = applyRoute runs this answer; "own" = App.tsx's own instant path runs the
   *  words (this answer only tells the card it is harmless) */
  via: "route" | "own";
  /** unmistakable, harmless and about Milo himself: no "Got it" card at all */
  skipCard?: boolean;
  /** what it is, for the log */
  why: string;
};

const clean = (raw: string) =>
  stripWake(String(raw ?? ""), true)
    .rest.toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9#' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:ok|okay|alright|all right|so|um|uh|hey|yo|now|and)\s+)+/, "")
    .replace(/^(?:(?:can|could|would|will) you\s+|please\s+|go ahead and\s+|i want you to\s+|i need you to\s+)+/, "")
    .replace(/\s+(?:please|now|right now|for me please|thanks|thank you)$/, "")
    .trim();

// ---- move: Milo himself, somewhere on the screen ---------------------------------------------------------------
const MOVE_VERB = /^(?:move|scoot|hop|slide|go sit|go hang out|walk|fly)(?: yourself| over| on over)?(?: to| into| over to| up to| down to)?\b/;
// Every other word must be one of these: "move to the very top left corner of my screen". Anything else ("move on",
// "move to the next question", "move it to my stats folder", "move the second paragraph") is not Milo moving.
// ("monitor" / "display" are not here: "move to my other monitor" is a window move, not Milo's corner)
const MOVE_FILLER = new Set(["the", "my", "of", "very", "direct", "far", "hand", "edge", "corner", "side", "screen", "a", "bit", "little", "up", "down", "over", "there", "please", "now", "spot", "area", "part", "in", "on", "to", "right-hand", "left-hand", "upper", "lower", "top", "bottom", "left", "right", "middle", "center", "centre", "dead", "exact", "exactly", "just", "all", "way", "back"]);
function moveWhere(rest: string): Where | null {
  const words = rest.split(/\s+/).filter(Boolean);
  if (!words.length || words.some((w) => !MOVE_FILLER.has(w))) return null;
  const has = (re: RegExp) => words.some((w) => re.test(w));
  const top = has(/^(top|upper)$/);
  const bottom = has(/^(bottom|lower)$/);
  const left = has(/^(left|left-hand)$/);
  const right = has(/^(right|right-hand)$/);
  const mid = has(/^(middle|center|centre)$/);
  if ((top && bottom) || (left && right)) return null;
  if (top && left) return "top-left";
  if (top && right) return "top-right";
  if (bottom && left) return "bottom-left";
  if (bottom && right) return "bottom-right";
  if (left) return "left";
  if (right) return "right";
  if (top) return "top";
  if (bottom) return "bottom";
  if (mid) return "center";
  return null;
}
const AWAY = /^(?:(?:move|get|go|scoot)(?: yourself)? out of (?:the|my) way|(?:move|go|scoot|hop)(?: over)? to the other side(?: of (?:the|my) screen)?|move aside|scoot over)$/;

// ---- look at one problem ------------------------------------------------------------------------------------
const NUM = "(?:\\d{1,3}[a-z]?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)";
const PROBLEM = `(?:problem|question|number|exercise|#|q) ?${NUM}(?: part [a-f])?`;
const WHERE_TAIL = "(?: (?:on|in) (?:my|the) (?:screen|page|homework|worksheet))?(?: in the background)?";
// "look at problem 37", "look at number 4 and teach me it", "teach me problem 37", "do question 3 for me"
// (never "check number 4": that means check MY answer; never "read number 2": reading it out is not a lesson)
const LOOK_AT = new RegExp(`^(?:look at|go to|jump to|pull up|find) ${PROBLEM}${WHERE_TAIL}(?:[ ,.]+(?:and |then )?(teach me(?: how to do)?(?: it| this| that| this one)?|explain it|walk me through it|help me(?: with it| with this one)?|give me a hint|do (?:it|this|that|this one)(?: one)? for me|solve it(?: for me)?))?${WHERE_TAIL}$`);
const VERB_FIRST = new RegExp(`^(teach me(?: how to do)?|explain|walk me through|help me with|give me a hint (?:on|for)|do|solve)(?: the)? ${PROBLEM}(?: for me)?${WHERE_TAIL}$`);
// "teach me this page", "explain this worksheet", "help me understand this problem"
const THIS_PAGE = /^(teach me|explain|walk me through|help me understand)(?: what'?s on)? (?:this|the) (page|worksheet|problem|question|screen)$/;
const MODE_OF = (raw: string): "teach" | "help" | "do" => {
  const t = raw.replace(/\bhow to do\b/g, " ");
  if (/\b(teach|explain|walk me)\b/.test(t)) return "teach";
  if (/\b(do (?:it|this|that|this one|question|problem|number|#)|for me|solve)\b/.test(t)) return "do";
  if (/\b(hint|help me)\b/.test(t)) return "help";
  return "teach";
};

/** The instant route for these words, or null (the AI router decides). (pure) */
export function localRoute(raw: string, ctx: LocalCtx = {}): LocalRoute | null {
  // moving around in Aevos, however many steps are in the line (src/renderer/aevosGo.ts). App.tsx takes it before the router.
  if (ctx.aevos && aevosLocal(raw, ctx.aevos.classes, ctx.aevos)) return { kind: "aevos", via: "own", skipCard: true, why: "aevos" };
  // a question about him or Aevos: answered from the guide (src/main/aevosGuide.ts), at once and with no AI
  if (ctx.aevos && (guideFor(raw) || asksWhatHeDoes(raw))) return { kind: "chat", via: "own", skipCard: true, why: "guide" };
  const t = clean(raw);
  if (!t || t.split(" ").length > 16) return null;
  // several things in one breath ("move to the bottom left and open your notes"): the router splits those
  if (/\b(?:and then|then|after that|and (?:open|close|make|start|show|go|teach|do|look|quiz))\b/.test(t) && !LOOK_AT.test(t)) return null;

  // Milo himself. ("Commands about Milo's own position are 'move' even when a box is open.")
  if (AWAY.test(t)) return { kind: "move", where: "away", via: "route", skipCard: true, why: "move_away" };
  const mv = t.match(MOVE_VERB);
  if (mv) {
    const where = moveWhere(t.slice(mv[0].length).trim());
    if (where) return { kind: "move", where, via: "route", skipCard: true, why: "move" };
    return null;
  }

  const somethingOpen = !!(ctx.kitOpen || ctx.researchOpen || ctx.quizOpen || ctx.toolOpen || ctx.lockinOn);
  // with one of Milo's apps, research or a quiz up, "next" / "teach me this" may belong to it: the router knows
  if (somethingOpen || ctx.inLesson) return null;

  // one problem on the screen
  // (teach and hint change nothing on screen: no card, he starts looking at once. Do mode fills in answers: it keeps
  // the card's long pause, so there is time to say "cancel".)
  if (LOOK_AT.test(t) || VERB_FIRST.test(t)) {
    const mode = MODE_OF(t);
    return { kind: "look", mode, request: t, via: "route", skipCard: mode !== "do", why: "look_problem" };
  }
  if (THIS_PAGE.test(t)) return { kind: "look", mode: "teach", request: t, via: "route", skipCard: true, why: "look_page" };

  // App.tsx runs these on their own words; the card just needs to know they're harmless
  if (HANDLE.test(t)) return { kind: "look", mode: "help", via: "own", skipCard: true, why: "handle" };
  const w = whereGoes(t);
  if (w === "radar:list") return { kind: "brief", via: "own", skipCard: true, why: "whats_due" };
  if (w === "instant:quiz") return { kind: "quiz", via: "own", why: "quiz" };
  return null;
}

/** "Mute", "stop listening", "quit": answered before anything else (micPolicy.controlWords). Re-exported so the
 *  routing tests can time the whole local path in one place. */
export const localControl = (raw: string) => controlWords(raw);

/** Will this request probably need a picture of the screen? (Then the screenshot is taken while the card counts
 *  down.) Only a guess to save time: nothing is sent anywhere until the look itself runs. (pure) */
export function likelyScreen(raw: string, ctx: LocalCtx = {}): boolean {
  const r = localRoute(raw, ctx);
  if (r) return r.kind === "look";
  const t = clean(raw);
  return /\b(?:this|on (?:my|the) screen|this page|problem|question|homework|worksheet|number \d+|look at)\b/.test(t) && !/\b(?:email|doc|paper|essay|due|grade|class|weather|news)\b/.test(t);
}

/** May the do-mode picture and locate call (they send the screen to the cloud) start while the card counts down?
 *  Only for a line surely the student's (push-to-talk, "Milo" confirmed on this Mac, typed) and never before they OK
 *  a card that needs it: a go-ahead line could be anyone near the mic. Like the early chat answer. (pure) */
export function earlyLookOk(s: { trusted: boolean; needsOk: boolean }): boolean {
  return s.trusted && !s.needsOk;
}
