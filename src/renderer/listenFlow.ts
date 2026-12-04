// How Milo answers being spoken to in hands-free: the chime and the "go ahead" window after "Hey Milo", how long
// the "Got it" card waits before it runs, and the one small hint when he keeps missing his name.
// Pure (the clock, the chime and the look are passed in), so every timing here is tested with a fake clock:
// tests/listening.test.ts. App.tsx wires it to the real mic, sound and character.
// (Dec 4 2026: "Hey Milo" said alone was thrown away, he went deaf for minutes, and a request took ~10 s to start.)

import { followUntilFor } from "./micPolicy";

/** After "Hey Milo" on its own: this long to say the request, no "Milo" needed. Then he relaxes, quietly. */
export const GO_AHEAD_MS = 8000;
/** A line that STARTED inside the go-ahead window may finish after it (the hands-free cap is 20 s). */
export const GO_AHEAD_LINE_MS = 30_000;

/** The card's pause before it runs on its own. Clear and harmless (a question, look, teach, research, move, quiz):
 *  one short beat. Anything that changes something (edits a doc, fills answers, sends or submits): the long pause
 *  with a countdown, so there is time to say "cancel". */
export const AUTO_GO_MS = 1000;
export const AUTO_GO_CHANGE_MS = 4000;

// Words that mean something will be changed, filled in or sent. Checked first: any of these = the long pause.
const CHANGES =
  /\b(?:submit|turn(?:ing)? (?:it|this|that|them|my \w+) in|turn in|hand (?:it |this |that )?in|send|post|publish|e-?mail|reply|respond to|message|share|upload|delete|remove|erase|clear|pay|buy|order|purchase|book|sign up|enroll|register|drop (?:the|my) class|edit|rewrite|re-?word|revise|proofread|shorten|lengthen|fix|change|replace|correct|add|insert|paste|type|write|draft|fill|autofill|complete|finish|answer (?:it|this|that|them|these|those|all|every|the|number|question|problem)|solve (?:it|this|that|them|these|all|every|the|number|question|problem)|do (?:it|this|that|them|these|those|all|the|my|number|question|problem)|for me|save|rename|create|make|build|open|close|quit|click|press|download|install|cite|undo|redo)\b/i;
// Clearly just asking, looking, learning, looking something up, moving Milo or quizzing. Only these skip the wait
// before the router has answered.
const HARMLESS =
  /^(?:(?:can|could|would|will) you (?:please )?|please |i need you to |i want you to )?(?:what|what's|whats|when|when's|where|where's|who|who's|why|how|which|is|are|am|do|does|did|was|were|should|tell me|explain|teach|walk me through|show me how|help me (?:with|understand|out)|help|give me a hint|hint|look at|look up|look|read|research|search|find out|quiz me|test me|move|go to the|come|hang out|what about|how about|define|summarize|summarise)\b/i;
/** What the router can answer that changes nothing on its own. ("look" in "do" mode fills answers: not here.) */
const HARMLESS_KINDS = new Set(["chat", "look", "research", "move", "quiz", "screen_question", "classes", "brief", "reading", "ask", "kit_menu", "open_result", "checkwork"]);

export type RouteHint = { kind: string; mode?: string; failed?: boolean } | null | undefined;

/** Does this request change, fill in or send something? (pure) */
export function changesSomething(text: string, route?: RouteHint): boolean {
  // "teach me how to do this", "how do I submit it?" ask HOW: nothing is done yet
  const t = text.replace(/\bhow (?:to|do i|do you|do we|would i|would you|can i|should i)\s+\w+/gi, " ");
  if (CHANGES.test(t)) return true;
  if (!route || route.failed) return false;
  return !HARMLESS_KINDS.has(route.kind) || (route.kind === "look" && route.mode === "do");
}

/** How long the card waits before running on its own. `route` = the router's answer, once it is back. (pure) */
export function autoGoMs(text: string, route?: RouteHint): number {
  if (changesSomething(text, route)) return AUTO_GO_CHANGE_MS;
  if (route && !route.failed) return AUTO_GO_MS; // the router says it's harmless
  return HARMLESS.test(text.trim()) ? AUTO_GO_MS : AUTO_GO_CHANGE_MS; // not sure yet: wait (shortens when the router answers)
}

export type Card = { text: string; started: number; unfinished: boolean; first?: number; smart?: boolean };
export type CardStep = { do: "hold" | "wait" | "cancel" | "run" | "count"; progress: number; secondsLeft: number; slow: boolean };

/** One tick of the card's countdown (every 80 ms). Holds while the student is still talking (not forever: a TV
 *  must never stall a command), waits on an unfinished sentence, otherwise counts down and runs. Mutates
 *  card.first / card.started exactly as the countdown always has. (pure apart from that) */
export function cardStep(card: Card, o: { now: number; stillTalking: boolean; route?: RouteHint }): CardStep {
  card.first = card.first ?? o.now;
  const total = autoGoMs(card.text, o.route);
  const slow = total > AUTO_GO_MS;
  if (o.stillTalking && o.now - card.first < (card.smart ? 4000 : 8000)) {
    card.started = o.now;
    return { do: "hold", progress: 0, secondsLeft: Math.ceil(total / 1000), slow };
  }
  if (card.unfinished) return { do: o.now - card.started > 15000 ? "cancel" : "wait", progress: 0, secondsLeft: 0, slow };
  const waited = o.now - card.started;
  if (waited >= total) return { do: "run", progress: 1, secondsLeft: 0, slow };
  return { do: "count", progress: waited / total, secondsLeft: Math.ceil((total - waited) / 1000), slow };
}

/** The hint when he keeps missing his name: 3 lines in a row dropped within a minute while the student's own
 *  voice level was there. Shown ONCE; only hearing "Milo" again re-arms it. Never knows what was said. */
export const MISS_HINT = "Didn't catch my name. Try again or press ⌘⇧Space.";
export const MISS_COUNT = 3;
export const MISS_WINDOW_MS = 60_000;
export class MissHint {
  private at: number[] = [];
  private shown = false;
  /** A hands-free line was dropped. True = show the hint now. */
  dropped(d: { now: number; level: number; userLevel: number }): boolean {
    // "Your voice level": about as loud as the student is when they talk to Milo (not the TV, not the next table).
    // Before Milo has learned that level, a clearly spoken line counts.
    const yours = d.userLevel > 0 ? d.level >= d.userLevel * 0.45 : d.level >= 0.03;
    if (!yours) return false;
    this.at = this.at.filter((t) => d.now - t < MISS_WINDOW_MS);
    this.at.push(d.now);
    if (this.at.length < MISS_COUNT || this.shown) return false;
    this.shown = true;
    this.at = [];
    return true;
  }
  /** "Milo" was heard (or the student got through another way): start over. */
  heard() {
    this.at = [];
    this.shown = false;
  }
}

export type WakeDeps = {
  now: () => number;
  /** the soft "I'm listening" sound */
  chime: () => void;
  /** the listening state (old look: the listening mood; new look: the "listen" moment) */
  listening: () => void;
  /** back to rest, quietly: only if he is still just listening */
  relax: () => void;
  /** a line surely for Milo was just heard: returns when (micPolicy lastTrustedAt) */
  trust: () => number;
  /** open the "no need to say Milo" window for this long (the app clamps it to the chain limit, as we do) */
  openWindow: (ms: number) => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
  log?: (ev: string, d: Record<string, unknown>) => void;
};

/** "Milo" was heard on this Mac: chime at once, show he's listening, and (if that was all that was said) hold a
 *  go-ahead window open for the request. One line may use the window; it can't be chained by room talk. */
export class WakeFlow {
  private until = 0;
  private lineAt = 0;
  private timer: unknown = null;
  constructor(private d: WakeDeps) {}

  /** alone = only "(hey) Milo" was said. Otherwise the rest of the line is the request and is already on its way. */
  wake(alone: boolean) {
    const now = this.d.now();
    const trustedAt = this.d.trust();
    this.d.chime();
    this.d.listening();
    this.d.log?.("wake", { alone });
    this.d.clearTimer(this.timer);
    this.timer = null;
    this.lineAt = 0;
    if (!alone) {
      this.until = 0;
      return;
    }
    this.until = followUntilFor({ now, ms: GO_AHEAD_MS, lastTrustedAt: trustedAt });
    this.d.openWindow(GO_AHEAD_MS);
    this.timer = this.d.setTimer(() => this.expire(), this.until - now);
  }
  /** Is the go-ahead window open right now? */
  open() {
    return this.d.now() < this.until;
  }
  /** The mic just started hearing a line. Inside the window, that line is the request (even if it ends later). */
  lineStarted() {
    if (this.open()) this.lineAt = this.d.now();
  }
  /** A finished line reached the app. True (once) = it is the request the window was held open for: it goes
   *  straight through, as trusted as the "Hey Milo" before it. */
  takeLine(): boolean {
    const now = this.d.now();
    const ok = this.open() || (this.lineAt > 0 && now - this.lineAt < GO_AHEAD_LINE_MS);
    if (!ok) return false;
    this.close();
    return true;
  }
  /** That line turned out to be nothing (a cough, too quiet): the window goes on as if it never started. */
  lineDropped() {
    this.lineAt = 0;
    if (this.until && !this.open() && !this.timer) this.expire();
  }
  close() {
    this.until = 0;
    this.lineAt = 0;
    this.d.clearTimer(this.timer);
    this.timer = null;
  }
  private expire() {
    this.timer = null;
    if (this.lineAt) return; // the request is being said right now: let it finish
    if (!this.until) return;
    this.until = 0;
    this.d.log?.("wake_relaxed", {});
    this.d.relax(); // nothing was said: back to rest, no words
  }
}
