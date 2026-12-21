// The questions Milo has open right now, and whether a line said on a mic he reopened himself answers one. Pure.
import { isReaction, talkSpeedAsked, wholeRepeat } from "./commands";
import { parseAnswer, parseOfferAnswer } from "./decide";
import { paceChoice, queueVoice } from "./problemQueue";
import { isResume, isStop, walkReply } from "../main/lessonDecider";
import { isReexplain, openingAnswer, parseLessonNav } from "../main/lessonParts";
import { lessonLine } from "../main/lessonLine";
import { sideTalk } from "../main/sideTalk";

/** How long each kind of question stays open for a no-name answer. */
export const ASK_MS = { said: 30e3, lesson: 20e3, walk: 90e3, offer: 90e3, google: 60e3, feed: 60e3, queue: 120e3 };
export type OpenState = {
  now: number;
  lastSaid: string;
  saidAt: number; // when his last line finished playing (0 = never)
  saidStartAt?: number; // when his last line STARTED (a question counts as open only once that line has finished: saidAt >= saidStartAt)
  freeAsk?: number; // a free-text ask is open (paper topic, lecture class, email address): when it was asked (0 = none)
  opening: boolean; // "teach it, or do it?" is pending
  queue: { choosing: boolean } | null; // a set of problems waits on the student
  lesson: { multi: boolean; waiting: boolean; about: string; free: number } | null; // free = no-name lesson lines in a row
  walkAt: number; // "Want me to walk through it?" open since (0 = no)
  workedAt: number;
  offer: { at: number; mode: "full" | "do_only" } | null;
  task: boolean; // a hands task asked something
  googleAt: number;
  feedAt: number;
  local: boolean; // the paper review is open: a bare yes is its accept, never taken with no name
};
export type OpenReply =
  | { q: "queue" | "stop" | "repeat" | "opening" | "walk" | "worked" | "nav" | "reexplain" | "lesson_line" }
  | { q: "speed"; dir: -1 | 0 | 1 }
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
  return only(text, YESNO, 5) && parseAnswer(text) === "yes";
}
/** Which open question this line answers, or null. First match wins. */
export function openReply(text: string, s: OpenState): OpenReply | null {
  const t = text.trim();
  const n = words(t).length;
  if (!n) return null;
  const fresh = (at: number, ms: number) => at > 0 && s.now >= at && s.now - at < ms;
  const L = s.lesson;
  const finished = s.saidAt >= (s.saidStartAt ?? 0); // (a line that arrives while he is still asking is no answer to it)
  if (s.queue && finished && fresh(s.saidAt, ASK_MS.queue) && (s.queue.choosing ? !!paceChoice(t) && only(t, PACE, 8) : !!queueVoice(t) && only(t, QUEUE, 6))) return { q: "queue" };
  if (stopLine(t)) return { q: "stop" };
  const dir = talkSpeedAsked(t);
  if (dir !== null) return { q: "speed", dir };
  if (s.opening && n <= 6 && openingAnswer(t)) return { q: "opening" };
  if (L && walkReply(t, fresh(s.walkAt, ASK_MS.walk))) return { q: "walk" };
  if (L && walkReply(t, fresh(s.workedAt, ASK_MS.walk))) return { q: "worked" };
  if (L?.multi && parseLessonNav(t, { waiting: L.waiting })) return { q: "nav" };
  if (wholeRepeat(t) && s.lastSaid) return { q: "repeat" };
  if (L && finished && fresh(s.saidAt, ASK_MS.lesson) && !sideTalk(t, { lesson: true, waiting: L.waiting }) && lessonLine(t, L.about)) {
    if (isReexplain(t)) return { q: "reexplain" };
    if (isResume(t) || L.free < 2) return { q: "lesson_line" };
  }
  if (s.offer?.mode === "full" && fresh(s.offer.at, ASK_MS.offer)) {
    const a = parseOfferAnswer(t);
    if (a && only(t, OFFER, 8)) return { q: "offer", a };
  }
  const yn = only(t, YESNO, 5) ? parseAnswer(t) : null;
  if (!yn) return null;
  const yes = yn === "yes";
  if (s.task) return { q: "task", yes };
  if (fresh(s.googleAt, ASK_MS.google)) return { q: "google", yes };
  if (fresh(s.feedAt, ASK_MS.feed)) return { q: "feed", yes };
  // (a free-text ask is open: a yes-like word is never its answer and never rides row 14. A "no" still does.)
  if (!s.local && n <= 3 && finished && !(s.freeAsk && yes) && /\?\s*$/.test(s.lastSaid.trim()) && fresh(s.saidAt, ASK_MS.said)) return { q: "said", yes };
  return null;
}
