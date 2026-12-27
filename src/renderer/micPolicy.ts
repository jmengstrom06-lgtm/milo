// When Milo's mic may be on, and the words that always turn it (or Milo) off. Pure, so it's tested.
// (Dec 3 2026: hands-free was on by default and kept hearing a whole class; the student couldn't make Milo stop.)

/** Hands-free ("Hey Milo") is off until the student turns it on. Older versions stored nothing for "on by
 *  default": that now means off. */
export function handsFreeWanted(stored: string | null): boolean {
  return stored === "on";
}

/** Hands-free turns itself off after this long without anyone saying "Milo" (a class, a long study session). */
export const HANDS_FREE_IDLE_MS = 10 * 60_000;

export function shouldAutoPause(s: { handsFree: boolean; mode: string; lastAddressedAt: number; now: number; limitMs?: number }): boolean {
  return s.handsFree && s.mode === "always" && s.now - s.lastAddressedAt >= (s.limitMs ?? HANDS_FREE_IDLE_MS);
}

export type Control = "quit" | "mic_off" | "mic_on";

/** "Milo, quit", "close Milo", "stop listening", "mute": answered at once, before anything else, even mid-task.
 *  (Wake word already removed. "Quit Chrome" is not Milo: it opens that app's own quit.) */
export function controlWords(raw: string): Control | null {
  const t = raw
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^(?:hey |ok(?:ay)? |hi |yo )?(?:milo|mylo|my low)\b[\s,.!?:-]*/, "")
    .replace(/[.!?,]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^(?:please |can you |could you |will you |just |go ahead and )+/, "")
    .replace(/ (?:please|now|right now|for now|already)$/, "")
    .trim();
  if (!t) return null;
  if (/^(?:quit|shut down|turn off|shut off|power off)(?: (?:milo|yourself|the milo app|the app))?$/.test(t)) return "quit";
  if (/^(?:quit|close|exit) (?:out of )?(?:milo|yourself|the milo app)(?: app)?$/.test(t)) return "quit";
  if (/^(?:stop|quit|end) (?:listening|recording)(?: to (?:me|us|everything|the room))?$|^(?:mute(?: yourself| the mic| your mic| mic)?|mic off|turn (?:off )?(?:the |your )?mic(?: off)?|(?:turn|switch) off (?:hands[- ]?free|listening|hey milo)|hands[- ]?free off|don'?t listen|stop hearing)$/.test(t))
    return "mic_off";
  if (/^(?:start listening|listen again|unmute(?: yourself)?|mic on|turn (?:on )?(?:the |your )?mic(?: on)?|(?:turn|switch) on (?:hands[- ]?free|listening|hey milo)|hands[- ]?free on)$/.test(t)) return "mic_on";
  return null;
}

/** Older versions turned hands-free on by default. This version starts everyone with it OFF once (they can turn
 *  it back on); after that the student's own choice is kept. */
export const HANDS_FREE_MIGRATION = "2";
export function migrateHandsFree(s: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }) {
  if (s.getItem("milo.handsFreeV") === HANDS_FREE_MIGRATION) return false;
  s.removeItem("milo.handsFree");
  s.setItem("milo.handsFreeV", HANDS_FREE_MIGRATION);
  return true;
}

/** A follow-up window ("no need to say Milo") only counts this long after the last line the student surely aimed
 *  at Milo (the wake word heard on this Mac, push-to-talk, typed, a click). Lines inside a window can't keep it
 *  going forever: room talk can never chain windows. */
export const FOLLOW_CHAIN_MS = 30_000;
export function followOpen(s: { now: number; until: number; lastTrustedAt: number }): boolean {
  return s.now < s.until && s.now - s.lastTrustedAt <= FOLLOW_CHAIN_MS;
}
/** When a trusted line (re)opens a window: it ends at `ms` from now, never past the chain limit. */
export function followUntilFor(s: { now: number; ms: number; lastTrustedAt: number }): number {
  return Math.min(s.now + s.ms, s.lastTrustedAt + FOLLOW_CHAIN_MS);
}
/** How long an answer window (Milo asked; no "Milo" needed) may hear the room. Hands-free: never past the chain
 *  limit of the last line surely for Milo (0 = no window: the answer must say "Milo"). Otherwise the full time. */
export function expectMsFor(s: { now: number; ms: number; lastTrustedAt: number; mode: string }): number {
  if (s.mode !== "always") return s.ms;
  return Math.max(0, Math.min(s.ms, s.lastTrustedAt + FOLLOW_CHAIN_MS - s.now));
}

/** The speech service marks a second voice cutting in with " -- ". A long line with two or more of those is a conversation in
 *  the room, not a request (Dec 26: one that mentioned "a math problem" started the homework run). Pure. */
export const roomTalk = (text: string): boolean => text.split(/\s+/).length > 35 && (text.match(/ -- /g) ?? []).length >= 2;
