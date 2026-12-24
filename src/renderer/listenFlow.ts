// How Milo answers being spoken to in hands-free: the chime and the "go ahead" window after "Hey Milo", how long
// the "Got it" card waits before it runs, and the one small hint when he keeps missing his name.
// Pure (the clock, the chime and the look are passed in), so every timing here is tested with a fake clock:
// tests/listening.test.ts. App.tsx wires it to the real mic, sound and character.
// (Dec 4 2026: "Hey Milo" said alone was thrown away, he went deaf for minutes, and a request took ~10 s to start.)

import { followUntilFor } from "./micPolicy";
import { lessonActionHarmless } from "../main/lessonDecider";

/** After "Hey Milo" on its own: this long to say the request, no "Milo" needed. Then he relaxes, quietly. */
export const GO_AHEAD_MS = 8000;
/** A misheard name ("My low.") opens a go-ahead window at most this often. */
export const FUZZY_EVERY_MS = 30_000;
/** A line that STARTED inside the go-ahead window may finish after it (the hands-free cap is 20 s). */
export const GO_AHEAD_LINE_MS = 30_000;

/** The card's pause before it runs on its own. Only the ROUTER decides a request is harmless (a question, look,
 *  teach, research, move, quiz): then one short beat, counted from when the card appeared. Until the router has
 *  answered, and for anything that changes something (edits a doc, fills answers, sends or submits): the long
 *  pause with a countdown, so there is time to say "cancel". The words alone never shorten it: "look at
 *  question 4" may come back as look/do, which fills answers. */
export const AUTO_GO_MS = 1000;
export const AUTO_GO_CHANGE_MS = 4000;
/** A sentence that sounded unfinished: this long after they stop, it runs anyway (a needs-OK card still asks). */
export const UNFINISHED_GO_MS = 3500;
/** A card that needs the student's OK (below) is put away after this long without one. */
export const CONFIRM_WAIT_MS = 30_000;

// Words that mean something will be changed, filled in or sent: the long pause whatever the router says.
const CHANGES =
  /\b(?:submit|turn(?:ing)? (?:it|this|that|them|my \w+) in|turn in|hand (?:it |this |that )?in|send|post|publish|e-?mail|reply|respond to|message|share|upload|delete|remove|erase|clear|pay|buy|order|purchase|book|sign up|enroll|register|drop (?:the|my) class|edit|rewrite|re-?word|revise|proofread|shorten|lengthen|fix|change|replace|correct|add|insert|paste|type|write|draft|fill|autofill|complete|finish|answer (?:it|this|that|them|these|those|all|every|the|number|question|problem)|solve (?:it|this|that|them|these|all|every|the|number|question|problem)|do (?:it|this|that|them|these|those|all|the|my|number|question|problem)|for me|save|rename|create|make|build|open|close|quit|click|press|download|install|cite|undo|redo)\b/i;
/** What the router can answer that changes nothing on its own. ("look" in "do" mode fills answers: not here.) */
const HARMLESS_KINDS = new Set(["chat", "look", "research", "move", "quiz", "screen_question", "classes", "brief", "reading", "ask", "kit_menu", "open_result", "checkwork"]);

export type RouteHint = { kind: string; mode?: string; failed?: boolean; lesson_action?: string } | null | undefined;

/** Does this request change, fill in or send something? Without the router's answer, only the words can say
 *  yes; they can never say no. (pure) */
export function changesSomething(text: string, route?: RouteHint): boolean {
  // "teach me how to do this", "how do I submit it?" ask HOW: nothing is done yet
  const t = text.replace(/\bhow (?:to|do i|do you|do we|would i|would you|can i|should i)\s+\w+/gi, " ");
  // The router read it as something INSIDE the homework lesson that is open (a question about a step, next,
  // back, a part, again, another way, stop): none of those changes anything, whatever words the question uses
  // ("why did you add 5?"). Only do mode shows answers. (Dec 8, the fake student: "Milo" ... "why do we divide?"
  // sat on a card waiting for a click.)
  if (route && !route.failed && route.kind === "lesson") return !lessonActionHarmless(route.lesson_action);
  if (CHANGES.test(t)) return true;
  if (!route || route.failed) return false;
  return !HARMLESS_KINDS.has(route.kind) || (route.kind === "look" && route.mode === "do");
}
/** The router has answered, and its answer is on the harmless list. (pure) */
export function knownHarmless(text: string, route?: RouteHint): boolean {
  return !!route && !route.failed && !changesSomething(text, route);
}

/** A whole line that only opens or closes ONE app, or one of Milo's own things ("open messages", "close study").
 *  Nothing else in it, so it is as quick to undo as it is to do. */
const ONE_APP =
  /^(?:(?:hey |ok |okay )?milo[,.]? )?(?:please |can you |could you )?(?:open|close)(?: up)?(?: the| my)? (?:messages|spotify|apple music|music|safari|chrome|notes|calendar|mail|finder|discord|slack|zoom|word|excel|powerpoint|calculator|dictionary|photos|facetime|reminders|maps|podcasts|outlook|teams|system settings|settings|study|sketch|sheet|planner|pocket|notebook|research|chat|plan|radar)(?: app| panel| window)?(?: please)?[.!?]*$/i;
const oneApp = (text: string, route?: RouteHint) => !!route && !route.failed && ["task", "close", "kit"].includes(route.kind) && ONE_APP.test(text.trim());

/** How long the card waits before running on its own. `route` = the router's answer, once it is back. (pure) */
export function autoGoMs(text: string, route?: RouteHint): number {
  return knownHarmless(text, route) || oneApp(text, route) ? AUTO_GO_MS : AUTO_GO_CHANGE_MS;
}

/** needsOk: the request came in the go-ahead window (no "Milo" in it, so it could be anyone near the mic). It
 *  runs on its own only if the router says it's harmless; anything else waits for a click on Go, or for "go"
 *  in a line with the wake word. */
export type Card = { text: string; started: number; unfinished: boolean; first?: number; smart?: boolean; needsOk?: boolean; sure?: boolean };
export type CardStep = { do: "hold" | "wait" | "confirm" | "cancel" | "run" | "count"; progress: number; secondsLeft: number; slow: boolean };

/** One tick of the card's countdown (every 80 ms). Holds while the student is still talking (not forever: a TV
 *  must never stall a command), waits on an unfinished sentence, otherwise counts down and runs. Mutates
 *  card.first / card.started exactly as the countdown always has. (pure apart from that) */
export function cardStep(card: Card, o: { now: number; stillTalking: boolean; route?: RouteHint }): CardStep {
  card.first = card.first ?? o.now;
  // (the one-app shortcut is only for the student's own line: an unsure one keeps the long pause)
  const total = card.sure === true || !oneApp(card.text, o.route) ? autoGoMs(card.text, o.route) : AUTO_GO_CHANGE_MS;
  const slow = total > AUTO_GO_MS;
  if (o.stillTalking && o.now - card.first < (card.smart ? 4000 : 8000)) {
    card.started = o.now;
    return { do: "hold", progress: 0, secondsLeft: Math.ceil(total / 1000), slow };
  }
  const waited = o.now - card.started;
  if (card.needsOk && !knownHarmless(card.text, o.route)) {
    // the router hasn't answered yet (it may still say harmless), or it's a changing request: no countdown
    const asking = !!o.route || CHANGES.test(card.text);
    return { do: waited > CONFIRM_WAIT_MS ? "cancel" : asking ? "confirm" : "wait", progress: 0, secondsLeft: 0, slow: true };
  }
  // A sentence that sounded cut off ("look up the"): they get a longer beat to finish it, then it runs on its own
  // with the ring counting down (Dec 7: it used to wait for a click, then cancel itself after 15 s).
  if (card.unfinished) {
    // a cut-off request that would change something ("turn in the", "delete the"): never on its own, it asks
    if (CHANGES.test(card.text)) return { do: waited > CONFIRM_WAIT_MS ? "cancel" : "confirm", progress: 0, secondsLeft: 0, slow: true };
    const t = Math.max(total, UNFINISHED_GO_MS); // never sooner than the same words said as a finished sentence
    if (waited >= t) return { do: "run", progress: 1, secondsLeft: 0, slow: true };
    return { do: "count", progress: waited / t, secondsLeft: Math.ceil((t - waited) / 1000), slow: true };
  }
  if (waited >= total) return { do: "run", progress: 1, secondsLeft: 0, slow };
  return { do: "count", progress: waited / total, secondsLeft: Math.ceil((total - waited) / 1000), slow };
}
/** May this spoken "go" / "yes" run the card? A card that needs the student's OK only takes it from a line that
 *  is surely theirs: the wake word heard on this Mac, or push-to-talk. (pure) */
export function mayConfirm(card: Pick<Card, "needsOk">, line: { heardWake: boolean; pushToTalk: boolean }): boolean {
  return !card.needsOk || line.heardWake || line.pushToTalk;
}

// ---- the mic he reopened by himself (part C) ----------------------------------------------------------------------
/** On that mic the name counts only spelled "milo", at the start or the end of the line, or right after hey / ok. (pure) */
export function namedByRoom(text: string): boolean {
  return /^[^a-z0-9]*milo\b(?!['’]s)|\b(?:hey|ok|okay)[^a-z0-9]+milo\b(?!['’]s)|\bmilo[^a-z0-9]*$/i.test(text);
}
/** What the student said before this line: the last command, the research question, the card. */
export type Before = { text: string; at: number; sure?: boolean; unfinished?: boolean } | null | undefined;
/** The student's own sentence may be finished by a line this long after it. */
export const FINISH_MS = 6000;
/** THE rule for a line that came on a mic he reopened by himself, with no press and no name (`room`): it could be
 *  anyone. It may finish the student's own unfinished sentence, soon after it, on a card that waits for his OK (App's
 *  roomCard), and nothing else (what answers an open question goes to openQuestions.ts). `other`: the line is something
 *  by itself (an answer, a stop, an "ok"), so it finishes nothing. `at`: when the line started. Any other line: as always. (pure) */
export function roomMay(o: { room: boolean; other: boolean; at: number; command?: Before; run?: Before; research?: Before; card?: Before }) {
  const finish = (b: Before) => !o.room || (!o.other && !!b?.sure && o.at - b.at < FINISH_MS && (b.unfinished ?? /(?:\b(?:um+|uh+|uhm|er|like|so|and)[.,]*|,)$/i.test(b.text.trim())));
  return { join: finish(o.command), merge: finish(o.run), research: finish(o.research), card: finish(o.card) };
}

/** The soft chime plays only when sounds are on, Milo's voice is on, and it isn't quiet hours. Otherwise the
 *  listening state alone shows he woke. (pure) */
export function chimeAllowed(s: { sounds: boolean; voice: boolean; quiet?: boolean; quietFrom?: number; quietTo?: number; hour: number }): boolean {
  if (!s.sounds || !s.voice) return false;
  return !inQuietHours(s);
}
/** Quiet hours are on and this hour is inside them (ranges may cross midnight). (pure) */
export function inQuietHours(s: { quiet?: boolean; quietFrom?: number; quietTo?: number; hour: number }): boolean {
  if (!s.quiet || s.quietFrom == null || s.quietTo == null || s.quietFrom === s.quietTo) return false;
  return s.quietFrom < s.quietTo ? s.hour >= s.quietFrom && s.hour < s.quietTo : s.hour >= s.quietFrom || s.hour < s.quietTo;
}

/** Live words under Milo: only for a line said after a wake ("Milo" heard on this Mac in it, or said in the
 *  go-ahead window it opened), or push-to-talk. Never for a line without a wake (room talk, a follow-up). (pure) */
export function showLiveWords(l: { pushToTalk: boolean; wokeLine: boolean; goAheadLine: boolean }): boolean {
  return l.pushToTalk || l.wokeLine || l.goAheadLine;
}

/** The hint when he keeps missing his name: 3 lines in a row dropped within a minute while the student's own
 *  voice level was there. Shown ONCE; only hearing "Milo" again re-arms it. Never knows what was said. */
export const MISS_HINT = "Didn't catch my name. Try again or press ⌘⇧Space.";
export const MISS_COUNT = 3;
export const MISS_WINDOW_MS = 60_000;
export class MissHint {
  private at: number[] = [];
  private shown = false;
  /** A hands-free line held for the wake word was dropped. True = show the hint now. */
  dropped(d: { now: number; level: number; userLevel: number; gated?: boolean }): boolean {
    if (d.gated === false) return false; // (a line inside a window he opened: not a missed name)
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
  private fuzzyAt = 0;
  private unproven = false;
  constructor(private d: WakeDeps) {}

  /** alone = only "(hey) Milo" was said. Otherwise the rest of the line is the request and is already on its way. */
  /** fuzzy = the name was only a mishearing ("My low."): a guess. He still chimes and holds the window for one
   *  line, but nothing is trusted: lastTrustedAt doesn't move and no follow window is opened or extended. */
  /** unproven = the wake engine was sure, but whisper on this Mac hasn't backed it yet. He chimes and listens at
   *  once and holds the window for one line (so the request isn't lost), but like a guess it earns no trust and no
   *  follow window until proven() says the exact name was heard. (Not rationed like a guess: this IS his fast ear.) */
  wake(alone: boolean, fuzzy = false, unproven = false) {
    const now = this.d.now();
    if (fuzzy) {
      // room talk that keeps sounding like the name can't open windows back to back: one guess per 30 s
      if (this.fuzzyAt && now - this.fuzzyAt < FUZZY_EVERY_MS) return void this.d.log?.("wake_guess_skipped", {});
      this.fuzzyAt = now;
    }
    const guess = fuzzy || unproven;
    const trustedAt = guess ? 0 : this.d.trust();
    this.d.chime();
    this.d.listening();
    this.d.log?.("wake", unproven ? { alone, fuzzy, unproven } : { alone, fuzzy });
    this.d.clearTimer(this.timer);
    this.timer = null;
    this.lineAt = 0;
    this.unproven = false;
    if (!alone) {
      this.until = 0;
      return;
    }
    this.unproven = unproven;
    this.until = guess ? now + GO_AHEAD_MS : followUntilFor({ now, ms: GO_AHEAD_MS, lastTrustedAt: trustedAt });
    if (!guess) this.d.openWindow(GO_AHEAD_MS);
    this.timer = this.d.setTimer(() => this.expire(), this.until - now);
  }
  /** Whisper on this Mac heard the exact name behind the unproven wake: now it is the student's (trust, and the
   *  follow window for what is left of the 8 s). Too late (the window was used, closed or ran out): nothing. */
  proven() {
    if (!this.unproven) return;
    this.unproven = false;
    const left = this.until - this.d.now();
    if (left <= 0 && !this.lineAt) return;
    this.d.trust();
    if (left > 0) this.d.openWindow(left);
    this.d.log?.("wake_proven", {});
  }
  /** Whisper on this Mac listened to the unproven wake and heard no name at all (a false wake: the TV, a lecture).
   *  (Or whisper was busy, missing, failed or too late: any non-confirmation.) The window it opened closes now and he
   *  relaxes. The mic (src/renderer/ears.ts) held that wake's audio on this Mac and deletes it: nothing was sent. */
  refuse() {
    if (!this.unproven || (!this.until && !this.lineAt)) return;
    this.d.log?.("wake_refused", {});
    this.cancel();
  }
  /** Is the go-ahead window open right now? */
  open() {
    return this.d.now() < this.until;
  }
  /** The window is open, or the line being said started inside it (the request). */
  inLine() {
    return this.open() || (this.lineAt > 0 && this.d.now() - this.lineAt < GO_AHEAD_LINE_MS);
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
    if (!ok) {
      this.lineAt = 0;
      return false;
    }
    this.close();
    return true;
  }
  /** That line turned out to be nothing (a cough, too quiet, no words): it doesn't use the window up, and it
   *  can't stand in for a later line. If the 8 s ran out while it was being said, he relaxes now. */
  lineDropped() {
    this.lineAt = 0;
    if (!this.until || this.open()) return;
    this.d.clearTimer(this.timer);
    this.expire();
  }
  /** The mic went off, was muted, hands-free ended or Milo is quitting: no window survives that. */
  cancel() {
    const was = this.until > 0 || this.lineAt > 0;
    this.close();
    if (was) this.d.relax();
  }
  close() {
    this.until = 0;
    this.lineAt = 0;
    this.unproven = false;
    this.d.clearTimer(this.timer);
    this.timer = null;
  }
  private expire() {
    this.timer = null;
    if (this.lineAt) {
      // the request is being said right now: let it finish (but never wait on a line that went nowhere)
      const left = this.lineAt + GO_AHEAD_LINE_MS - this.d.now();
      if (left > 0) {
        this.timer = this.d.setTimer(() => this.expire(), left);
        return;
      }
      this.lineAt = 0;
    }
    if (!this.until) return;
    this.until = 0;
    this.d.log?.("wake_relaxed", {});
    this.d.relax(); // nothing was said: back to rest, no words
  }
}
