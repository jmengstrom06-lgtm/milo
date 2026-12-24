// The questions Milo has open right now, and whether a line said on a mic he reopened himself answers one. Pure.
import { isBareGo, isReaction, talkSpeedAsked, wholeRepeat } from "./commands";
import { parseAnswer, parseOfferAnswer } from "./decide";
import { paceChoice, queueVoice } from "./problemQueue";
import { isResume, isStop, walkReply } from "../main/lessonDecider";
import { isReexplain, openingAnswer, parseLessonNav } from "../main/lessonParts";
import { lessonLine } from "../main/lessonLine";
import { sideTalk } from "../main/sideTalk";

/** How long each kind of question stays open for a no-name answer. */
export const ASK_MS = { said: 30e3, lesson: 20e3, walk: 90e3, offer: 90e3, google: 60e3, feed: 60e3, queue: 120e3 };
export type OpenState = {
  now: number; // when the line STARTED (part C, C7), never when its words came back
  lastSaid: string;
  saidAt: number; // when his last line finished playing (0 = never)
  saidStartAt?: number; // when his last line STARTED (a question counts as open only once that line has finished: saidAt >= saidStartAt)
  freeAsk?: number; // a free-text ask is open (paper topic, lecture class, email address): when it was asked (0 = none)
  opening: boolean; // "teach it, or do it?" is pending
  openingAt?: number; // ...asked when
  queue: { choosing: boolean; at?: number } | null; // a set of problems waits on the student (since `at`)
  lesson: { multi: boolean; waiting: boolean; about: string; free: number } | null; // free = no-name lesson lines in a row
  walkAt: number; // "Want me to walk through it?" open since (0 = no)
  workedAt: number;
  offer: { at: number; mode: "full" | "do_only" } | null;
  task: boolean; // a hands task asked something
  taskAt?: number;
  googleAt: number;
  feedAt: number;
  local: boolean; // the paper review is open: a bare yes is its accept, never taken with no name
};
export type OpenReply =
  | { q: "queue" | "stop" | "repeat" | "opening" | "walk" | "worked" | "nav" | "reexplain" | "lesson_line" }
  | { q: "speed"; dir: -1 | 0 | 1 }
  | { q: "choices"; of: "queue" | "offer" } // a bare yes / go ahead to a choice: it picks nothing, he says the choices again
  | { q: "offer"; a: "together" | "do" | "do_submit" | "teach" | "no" }
  | { q: "task" | "google" | "feed" | "said"; yes: boolean };

const words = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
const FILL = "milo hey ok okay um uh yeah yes yep yup sure please just oh so well alright";
const PACE = "one at a time by each stop after wait continue next go ahead start all nonstop non every straight through the whole them of thing let's lets do i want it";
const QUEUE = "next one question problem keep going continue go on ahead move ready stop that's thats enough it good i'm im done no more here all do the rest them nonstop non without stopping don't dont finish";
const OFFER = "let's lets do it go start together help me work through with ahead sounds good teach explain this that learn show how walk the material concepts i don't dont get understand no nope nah not now yet right today later maybe never mind nevermind i'm im thanks thank for yourself all by you can handle take care of whole entire thing assignment on your own alone finish complete slammed swamped out time and turn in submit hand first want to need";
const YESNO = "no nope nah don't dont do not cancel never mind nevermind yet now yea ya it go ahead for send add save sounds good perfect correct that's thats right confirm absolutely definitely of course thanks";
/** Every word of the line is one of the question's own words (or a filler), and the line is short. It only narrows. */
const only = (t: string, vocab: string, max: number) => {
  const w = words(t);
  const ok = new Set(`${FILL} ${vocab}`.split(" "));
  return w.length > 0 && w.length <= max && w.every((x) => ok.has(x));
};
/** The whole line asks him to stop: isStop, or "can you stop", "you can stop now", "stop doing that right now", "quit it". */
export function stopLine(text: string): boolean {
  if (isStop(text)) return true;
  const t = words(text).join(" ").replace(/^(?:(?:can|could|would|will) you (?:please )?|you can |just |please |ok |okay )+/, "");
  return /^(?:stop|quit it|cut it out|knock it off)(?: (?:it|that|talking|doing that|now|right now|please|already))*$/.test(t) || /^(?:that's|thats|that is) enough(?: now| already| please)*$/.test(t) || /^(?:shut up|be quiet|quiet|hush)(?: please| now)*$/.test(t);
}
/** Thanks / okay / got it / a reaction: not a missed name. Dropped with no hint. */
export function quietDrop(text: string): boolean {
  const t = words(text).join(" ");
  return isReaction(text) || /^(?:(?:ok|okay|oh|alright|cool|great|nice|awesome|perfect|yeah|yep|yes|no|nope|sure|got it|gotcha|i got it|makes sense|that makes sense|i see|right|true|sounds good|will do|thanks|thank you|thanks milo|thank you milo|thank you so much|thanks a lot|bye|good night|hm+|mm+|uh huh|mhm)(?: |$))+$/.test(t);
}
/** A bare yes-like line (yes, ok, sure, do it ...): the words a room says. While a free-text ask is open it is never the answer. */
export function yesLike(text: string): boolean {
  return yesNo(text) === "yes";
}
/** His question is one a yes can't answer: a choice ("teach it, or do it?") or a which / what / when. */
function choiceAsk(said: string): boolean {
  const q = said.slice(0, said.lastIndexOf("?") + 1).trim().split(/[.!?]\s+/).pop() ?? "";
  return /\bor\b(?! not\b)/i.test(q) || /(?:^|[,:;]\s*|^(?:so|and|ok|okay|sorry|but)\s+)(?:what|which|who|whose|whom|when|where|why|how)\b/i.test(q);
}
const has = (t: string, re: RegExp) => re.test(words(t).join(" "));
/** The line without the "um", "uh", "well" in front of it. */
export const plain = (text: string) => text.trim().replace(/^(?:(?:u+h+|u+m+|uhm|er+|hm+|well|oh|so|like)\b[\s,.]*)+(?=[a-z0-9])/i, "");
/** The whole line is a clear yes or no (E5, E6: "yes please", "ok go", "uh yes", "um no thanks"). */
export function yesNo(text: string): "yes" | "no" | null {
  const t = plain(text);
  return only(t, YESNO, 5) ? parseAnswer(t) : null;
}
/** When his last line was asked. A little less, so that a question set just before he says it counts as this line's. */
export const lastLineAt = (s: Pick<OpenState, "saidAt" | "saidStartAt">) => (s.saidStartAt ? s.saidStartAt - 100 : s.saidAt - 1000); // (no start noted: about a second)
/** His last line is the lesson's own "Ready for part B?" (lessonParts.ts readyLine). */
export const navAsked = (lastSaid: string) => /\bready\b[^.?!]*\?\s*$/i.test(lastSaid);
/** Which open question this line answers, or null. The newest question it could be about wins (part C, C8). */
export function openReply(text: string, s: OpenState): OpenReply | null {
  const t = plain(text);
  const n = words(t).length;
  if (!n) return null;
  const fresh = (at: number, ms: number) => at > 0 && s.now >= at && s.now - at < ms;
  const L = s.lesson;
  // Only a line that began after he finished asking answers anything (C7). Stop, slower and "repeat that" are no answers.
  const asked = s.saidAt >= (s.saidStartAt ?? 0) && s.now >= s.saidAt;
  const lineAt = lastLineAt(s);
  // (each question this line could be about, with when it was asked; null = it takes no such answer)
  const found: { at: number; r: OpenReply | null }[] = [];
  const add = (at: number, r: OpenReply | null) => void (asked && at <= s.now && found.push({ at, r }));
  const yn = yesNo(t);
  const yes = yn === "yes";
  const bare = yes || isBareGo(t); // ("start" / "let's go": no pick either)

  if (s.queue && fresh(s.saidAt, ASK_MS.queue)) {
    const at = s.queue.at ?? lineAt;
    if (s.queue.choosing && bare) add(at, { q: "choices", of: "queue" });
    else if (s.queue.choosing ? paceChoice(t) && only(t, PACE, 8) : yes || (queueVoice(t) && only(t, QUEUE, 6))) add(at, { q: "queue" });
    else if (yn) add(at, null);
  }
  if (stopLine(t)) return found[0]?.r ?? { q: "stop" };
  const dir = talkSpeedAsked(t);
  if (dir !== null) return { q: "speed", dir };
  if (s.opening) {
    if (n <= 6 && openingAnswer(t)) add(s.openingAt || s.now, { q: "opening" });
    else if (yn) add(s.openingAt || s.now, null);
  }
  const walk = (at: number) => fresh(at, ASK_MS.walk) && (!!yn || !!walkReply(t, true));
  if (L && walk(s.walkAt)) add(s.walkAt, { q: "walk" });
  if (L && walk(s.workedAt)) add(s.workedAt, { q: "worked" });
  const nav = !!L?.multi && !!parseLessonNav(yes ? "yes" : t, { waiting: L.waiting });
  if (nav) add(navAsked(s.lastSaid) ? lineAt : 1, { q: "nav" });
  if (wholeRepeat(t) && s.lastSaid) return found.find((f) => f.r?.q === "nav")?.r ?? { q: "repeat" };
  if (L && !nav && !yn && fresh(s.saidAt, ASK_MS.lesson) && !sideTalk(t, { lesson: true, waiting: L.waiting }) && lessonLine(t, L.about)) {
    if (isReexplain(t)) add(lineAt, { q: "reexplain" });
    else if (isResume(t) || L.free < 2) add(lineAt, { q: "lesson_line" });
  }
  if (s.offer?.mode === "full" && fresh(s.offer.at, ASK_MS.offer)) {
    const a = parseOfferAnswer(yn === "no" ? "no" : t);
    if (bare && only(t, OFFER, 8) && (!a || a === "together")) add(s.offer.at, { q: "choices", of: "offer" });
    else if (a && (yn || only(t, OFFER, 8))) add(s.offer.at, a === "together" && !has(t, /\b(?:together|help|with)\b/) ? { q: "choices", of: "offer" } : { q: "offer", a });
  }
  if (!yn) return newest(found)?.r ?? null;
  if (s.task) add(s.taskAt || s.now, { q: "task", yes });
  if (fresh(s.googleAt, ASK_MS.google)) add(s.googleAt, { q: "google", yes });
  if (fresh(s.feedAt, ASK_MS.feed)) add(s.feedAt, { q: "feed", yes });
  // (a yes is never the answer to a free-text ask, a choice or a "which": those take none. A "no" still goes on.)
  if (s.freeAsk) add(s.freeAsk, null);
  const said: OpenReply | null = !s.local && n <= 3 && /\?\s*$/.test(s.lastSaid) && fresh(s.saidAt, ASK_MS.said) ? { q: "said", yes } : null;
  if (said) add(lineAt, yes && choiceAsk(s.lastSaid) ? null : said);
  const last = newest(found);
  return last ? last.r ?? (yes ? null : said) : null;
}
const newest = <T extends { at: number }>(xs: T[]) => xs.reduce<T | null>((a, b) => (a && a.at >= b.at ? a : b), null);
/** A line that was refused, but is WHOLLY a yes, a no or a pick of a question he asked in the last minute (C9, D3):
 *  when the newest such question was asked (0 = none). The student may be answering: never met with silence. */
export function answerLike(text: string, s: OpenState): number {
  const t = plain(text);
  if (!words(t).length || words(t).length > 5) return 0;
  const yn = !!yesNo(t);
  const pick = has(t, /\b(?:first|second|third|fourth|fifth|last|other|top|bottom|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,3})\b/) && only(t.replace(/\b\d{1,3}\b/g, "one"), PICK, 5);
  const q = s.queue;
  const offer = only(t, OFFER, 5) && !!parseOfferAnswer(t);
  const line = lastLineAt(s);
  const asks: [at: number, fits: boolean, done?: number][] = [
    // (a line said over his question counts too)
    [s.lastSaid.includes("?") ? line : 0, yn || (pick && choiceAsk(s.lastSaid)), s.now < s.saidAt ? line : s.saidAt],
    [q ? q.at ?? line : 0, yn || (q?.choosing ? pick || isBareGo(t) || (only(t, PACE, 5) && !!paceChoice(t)) : only(t, QUEUE, 5) && !!queueVoice(t))],
    [s.opening ? s.openingAt ?? line : 0, yn || pick || !!openingAnswer(t)],
    [s.offer?.mode === "full" ? s.offer.at : 0, yn || offer || isBareGo(t)],
    ...[s.walkAt, s.workedAt, s.task ? s.taskAt ?? line : 0, s.googleAt, s.feedAt, s.freeAsk ?? 0].map((at): [number, boolean] => [at, yn]),
  ];
  return Math.max(0, ...asks.filter(([at, fits, done = at]) => fits && at > 0 && s.now >= at && s.now - done < 60e3).map(([at]) => at));
}
const PICK = "the number problem question part option first second third fourth fifth last other top bottom one two three four five six seven eight nine ten";
/** The paper review is up and the whole line is its yes ("accept", "looks good", "keep them all"). */
export function paperYes(text: string): boolean {
  return only(text, `${YESNO} accept looks great keep them all those apply put in`, 6) && (parseAnswer(text) === "yes" || has(text, /\b(?:accept|keep|apply|put|looks|great)\b/));
}
