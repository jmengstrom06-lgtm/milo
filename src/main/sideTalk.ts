// The plain words of a short line heard with no "Milo", and side talk (L2). Pure, no Node: the on-device gate
// (wakeGate.ts) and the live-words road in the renderer (lessonParts.controlLine) use this one rule.

/** "Milo" as a word, anywhere in the line ("hey Milo", "Milo's"). Strict on purpose: a near miss ("my low",
 *  "mylo", "mila") is a "no", so the room's talk is never sent on a guess. Any line that carries a request needs
 *  this exact match. (pure) */
const WAKE = /\bmilo(?:'s)?\b/i;
export const tidy = (text: string) => text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
export const heardWake = (text: string) => WAKE.test(tidy(text));

/** What whisper adds around a very short clip, and the fillers people say: never a request of their own. */
export const PADDING = new Set("thank you thanks bye okay ok please um uh so yeah oh well and the a now hey hi alright right just".split(" "));

/** A short line as the on-device check wrote it, made plain: no brackets or punctuation, lower case, the fillers
 *  whisper puts around a short clip taken off. (pure) */
export function plainLine(text: string): string {
  const t = tidy(String(text ?? "")).toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  return t.replace(/^(?:(?:ok|okay|um|uh|alright|all right|so|and|now|please) )+/, "").replace(/(?: (?:please|now|thanks|thank you))+$/, "");
}

/** The same phrase said (or written by whisper) back to back, once: "hold on hold on hold on" -> "hold on". (pure) */
export function collapseRepeats(t: string): string {
  const w = t.split(" ").filter(Boolean);
  for (let n = 1; n <= Math.min(6, Math.floor(w.length / 2)); n++) {
    if (w.length % n) continue;
    const head = w.slice(0, n).join(" ");
    let same = true;
    for (let i = n; i < w.length && same; i += n) same = w.slice(i, i + n).join(" ") === head;
    if (same) return head;
  }
  // a stuck run cut off mid-phrase at the end ("start over start over ... start"): drop the stray tail
  for (let n = 1; n <= 6 && n * 2 < w.length; n++) {
    const head = w.slice(0, n).join(" ");
    let i = n;
    while (i + n <= w.length && w.slice(i, i + n).join(" ") === head) i += n;
    if (i >= n * 2 && w.length - i < n && w.slice(i).every((x, k) => x === w[k])) return head;
  }
  return w.join(" ");
}

/** Dec 7, Jake's Mac: whisper pads a very short clip (a "thank you" on the end, the phrase twice, a stray word
 *  before it). The phrase at the start or the end of a short line when everything else is only padding (or its
 *  own words again), longest first. (pure) */
export function* paddedPhrases(w: string[]): Generator<string> {
  for (let n = Math.min(5, w.length - 1); n >= 1; n--)
    for (const [phrase, rest] of [[w.slice(0, n), w.slice(n)], [w.slice(w.length - n), w.slice(0, w.length - n)]])
      if (rest.length <= 4 && rest.every((x) => PADDING.has(x) || phrase.includes(x))) yield phrase.join(" ");
}

/** L2 (Dec 12, Jake: "I want Milo to be accurate and more private"): everyday words people say to someone else.
 *  With no "Milo" they are a control only while he waits on his own question ("Ready for part B?"). Day 1 (job 1a,
 *  F4): "what was that", "back up", "start over", "yeah" said to a roommate moved the lesson. Commands that name
 *  the lesson ("next part", "go to part C", "go back", "repeat that") and "stop" / "hold on" are not in it. (pure) */
const EVERYDAY = /^(?:what was that|what did you say|come again|again|huh|what|back up|start over|let'?s start over|go on|(?:(?:yes|yeah|yep|yup|sure|ok|okay|alright|all right) )*(?:yes|yeah|yep|yup|sure|ok|okay|alright|all right|sounds good))$/;
export const everyday = (phrase: string) => EVERYDAY.test(phrase);

/** Side talk: a line with no "Milo" that is only everyday words (with whisper's padding around them), during a
 *  lesson, while he is NOT waiting on an answer. Never a control, and never handed to the lesson. (pure) */
export function sideTalk(text: string, ctx: { lesson: boolean; waiting: boolean } | null | undefined): boolean {
  if (!ctx?.lesson || ctx.waiting || heardWake(text)) return false;
  const t = collapseRepeats(plainLine(text));
  if (!t) return false;
  if (everyday(t)) return true;
  // (the everyday phrase at the start or the end of the line, and everything else only padding: "what was that thank you")
  const w = t.split(" ");
  if (w.length > 7) return false;
  for (const phrase of paddedPhrases(w)) if (everyday(phrase)) return true;
  return false;
}
