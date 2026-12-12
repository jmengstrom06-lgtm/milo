// The lesson decider: the ONE door for anything said, typed or clicked while a homework lesson is open.
// (claude/milo-master-brain-spec.md, part 3. Dec 8 overnight.)
//
// Before this file the decision was spread over App.tsx: the on-Mac parsers, the keyword guess, the AI router's
// answer and a fallback for a router that did not answer each took their own road. The independent review found
// roads that broke the standard:
//   - the router slow or down: the keyword guess ran, so "why do we divide in part a?" became a move to part A,
//     and a question that guessed "look" threw the lesson away for a new one;
//   - the router calling a question a move (or a look): nothing in code said no;
//   - a move the lesson could not make (no such part) fell through and was answered as a question;
//   - "do it for me" from a line that might be anyone near the mic started do mode (a new picture of the screen);
//   - "stop" threw the place away, so "keep going" answered "There's nothing to pick back up".
// Now: what was said + the lesson's state + the router's answer (or none) go in, ONE action comes out.
// The AI reads the wording. Code holds the rules:
//   1. A question is never a move. A move is never a question.
//   2. Nothing said about the lesson leaves it, replaces it or restarts it.
//   3. "Stop" always stops, and keeps the place for "keep going".
//   4. Do mode starts only from a line that is surely the student's.
// Pure: no screen, no AI, no clock. The fake student (tests/fakeStudent.test.ts) plays against it.

import { isQuestion, numberWords, samePart, sameProblemAgain } from "./lessonKeeper";
import { isReexplain, navMove, parseLessonNav, partIndex, type LessonPlan, type Nav } from "./lessonParts";

/** What the decider needs to know about the lesson that is open. */
export type LessonState = {
  plan: LessonPlan;
  /** the part he is on (index into plan.parts) */
  cur: number;
  /** he asked "Ready for part B?" and is waiting */
  waiting: boolean;
  /** there is a place to pick up from (he was stopped or interrupted) */
  canResume: boolean;
};
/** How the line reached Milo. trusted = surely the student's: "Milo" heard on this Mac, push-to-talk, typed, a
 *  click. Not trusted = a line in a window he opened (it could be anyone near the mic). */
export type How = {
  trusted: boolean;
  /** He already has this problem's printed text, so a part can be done from it with NO new picture of the screen
   *  (Dec 8). Then "do it" needs no sure line: it shows work on a problem already on his notebook, and it is
   *  undone with "go back". A new picture of the screen still needs a sure line. */
  fromText?: boolean;
};
/** The router's answer as the decider sees it. null = it did not answer (slow, offline, failed). */
export type RouteSeen = { kind: string; lesson_action?: string; part?: string; mode?: string } | null;

export type LessonDo =
  | { do: "stop" }
  | { do: "resume" }
  | { do: "nav"; nav: Nav }
  | { do: "explain_again" }
  | { do: "question" }
  | { do: "do_it"; part: string } // part = the label to do ("" = the part he is on)
  | { do: "say"; say: string } // he says one line and the lesson stays as it is
  | { do: "leave" }; // not about this lesson: the usual road (another problem, research, close...)

/** His line when "do it" came from a line that may not be the student's. */
export const DO_NEEDS_NAME = "To have me do it, say “Milo, do it”, or tap Do it.";
/** His line when the router did not answer and the Mac can't be sure what was meant. */
export const MISSED = "Sorry, I missed that. Say it one more time?";
/** His line when someone talked over him in hands-free and the line was not for him (no "Milo" in it). Nothing
 *  was sent anywhere; he only says how to reach him, so a lesson never just goes quiet. */
export const BARGE_HINT = "I stopped. Say Milo, then your question, or Milo, keep going.";
/** His line when there is nothing to pick back up. */
export const NOTHING_TO_RESUME = "We're at a stopping point. Say next, or ask me anything about it.";

const norm = (t: string) =>
  String(t ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay|yo) )?(?:milo|mylo) /, "")
    .replace(/^(?:(?:ok|okay|alright|all right|um|uh|so|and|now|please|no|oh) )+/, "")
    .replace(/ (?:please|now|milo|for a second|a second|a sec|for a sec)$/, "")
    .trim();

/** "Stop" / "wait" / "hold on" / "be quiet": a whole short line and nothing else. (pure) */
export function isStop(text: string): boolean {
  const t = norm(text);
  return /^(?:stop|stop it|stop talking|stop stop|stop there|pause|pause it|quiet|be quiet|hold on|hold up|wait|wait wait|one sec|one second|hang on|shh+|shush|that's enough|enough)$/.test(t);
}
/** "Keep going" / "continue" / "go on": pick up where he stopped. (pure) */
export function isResume(text: string): boolean {
  const t = norm(text);
  return /^(?:keep going|keep on going|keep it going|continue|go on|go ahead|carry on|resume|keep going from there|pick (?:it )?back up|where were we|you can (?:keep going|continue|go on)|back to (?:the |my )?(?:homework|lesson|problem)|back to it|let'?s keep going|let'?s continue)$/.test(t);
}
/** "Do it for me" / "just give me the answer" / "solve part b for me": he should DO it. (pure) */
export function isDoIt(text: string): boolean {
  const t = norm(text);
  if (isQuestion(text)) return false;
  return /\b(?:do|solve|finish|answer|complete|work out)\b.*\bfor me\b|\b(?:just )?(?:give|tell) me the answer\b|^(?:just )?(?:do|solve) (?:it|this|that|this one|the problem)$|\bdo it and show my work\b/.test(t);
}
/** Another problem or page is named ("problem 39", "the next problem"): not this lesson. (pure) */
export function namesOther(text: string, plan: LessonPlan): boolean {
  const t = numberWords(norm(text)); // ("problem thirty nine" is another problem; "problem thirty eight" is this one)
  if (/\b(?:next|other|another|previous|different) (?:problem|question|exercise|page|one)\b/.test(t)) return true;
  for (const m of t.matchAll(/(?:\b(?:number|problem|question|exercise)|#)\s*(\d+[a-z]?)\b/g)) if (m[1] !== plan.problem.toLowerCase()) return true;
  return false;
}

const multi = (st: LessonState) => st.plan.parts.length > 1;
/** A move, checked against the lesson: one that can't be made is said, never guessed and never a question. */
function move(st: LessonState, nav: Nav): LessonDo {
  const mv = navMove(st.plan, st.cur, nav);
  return "go" in mv ? { do: "nav", nav } : { do: "say", say: mv.say };
}

/** What a line surely means, decided on this Mac with no AI. null = the wording needs the router.
 *  (The same parsers the app has always used for exact controls; this is only the one place they are asked.) */
export function decideOnMac(text: string, st: LessonState): LessonDo | null {
  if (isStop(text)) return { do: "stop" };
  if (isReexplain(text)) return { do: "explain_again" };
  // (only whole-line controls: "next", "go back to a". A line that merely mentions a part is not one.)
  const nav = multi(st) ? parseLessonNav(text, { waiting: st.waiting }) : null;
  if (nav) return move(st, nav);
  if (isResume(text)) return st.canResume ? { do: "resume" } : st.waiting ? move(st, { kind: "next" }) : { do: "say", say: NOTHING_TO_RESUME };
  return null;
}

/** The one decision. `route` = the router's answer for this line (null = none came). */
export function decideLesson(text: string, st: LessonState, route: RouteSeen, how: How): LessonDo {
  const local = decideOnMac(text, st);
  if (local) return local;
  const question = isQuestion(text);
  const other = namesOther(text, st.plan);
  const doIt = (label: string): LessonDo => {
    if (!how.trusted && !how.fromText) return { do: "say", say: DO_NEEDS_NAME };
    const at = label ? partIndex(st.plan, label.toUpperCase()) : -1;
    if (label && at < 0) return move(st, { kind: "part", label: label.toUpperCase(), only: false }); // (no such part: he says which parts there are)
    return { do: "do_it", part: at >= 0 ? st.plan.parts[at].label : "" };
  };
  const partOf = (raw: string | undefined) => {
    const nav = raw ? parseLessonNav(`part ${String(raw).trim().replace(/^part\s+/i, "")}`, {}) : null;
    return nav?.kind === "part" ? nav.label : "";
  };

  // ---- the router did not answer: decide here, safely. Never a move from a guess, never a new look. ----
  if (!route) {
    if (other) return { do: "leave" };
    if (question) return { do: "question" };
    if (isDoIt(text)) return doIt(samePart(text, st.plan)?.label ?? "");
    const p = samePart(text, st.plan); // ("teach me part a": exact, read on the Mac)
    if (p) return move(st, { kind: "part", label: p.label, only: p.only });
    if (sameProblemAgain(text, st.plan)) return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
    return { do: "say", say: MISSED }; // (not a guess: he asks, and the lesson stays as it is)
  }

  // ---- the router says it is about the lesson: its pick, held to the rules ----
  if (route.kind === "lesson") {
    const a = String(route.lesson_action ?? "question");
    if (a === "stop") return isQuestion(text) ? { do: "question" } : { do: "stop" };
    if (a === "explain_again") return { do: "explain_again" };
    // ("do part b for me" is never a move to part B that keeps teaching: Dec 7, said twice)
    if (!question && isDoIt(text) && a !== "explain_again") return doIt(partOf(route.part) || (samePart(text, st.plan)?.label ?? ""));
    if (a === "do_it") return question ? { do: "question" } : doIt(partOf(route.part) || (samePart(text, st.plan)?.label ?? ""));
    if (a === "next" || a === "back" || a === "repeat" || a === "part" || a === "restart") {
      if (question) return { do: "question" }; // RULE 1: the AI may not turn a question into a move
      if (a === "part") {
        const label = partOf(route.part);
        return label ? move(st, { kind: "part", label, only: /\b(?:just|only)\b/.test(norm(text)) }) : { do: "question" };
      }
      if (a === "restart") return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
      return move(st, { kind: a });
    }
    return { do: "question" };
  }

  // ---- the router says it is something else ----
  // (only the roads that could swallow a line about the lesson are second-guessed; research, a task, classes,
  // close, move... are the student's own business and go their usual way)
  const soft = ["chat", "look", "screen_question", "in_app", "kit", "ask"].includes(route.kind);
  if (other || !soft) return { do: "leave" };
  // RULE 2: a question about the lesson never leaves it (a new look, the chat log, another app)
  if (question) return { do: "question" };
  const p = samePart(text, st.plan);
  const again = sameProblemAgain(text, st.plan);
  if (isDoIt(text) || (route.kind === "look" && route.mode === "do" && (p || again))) return doIt(p?.label ?? "");
  // a look at THIS problem is the lesson that is open, never a new one
  if (p) return move(st, { kind: "part", label: p.label, only: p.only });
  if (again) return move(st, multi(st) ? { kind: "part", label: st.plan.parts[0].label, only: false } : { kind: "repeat" });
  return { do: "leave" };
}

/** Where "keep going" picks up after a "stop". He was saying line `step` (an index into the lesson's lines, -1 =
 *  none yet): that line is said again from its start, because they asked him to go on and half a line means
 *  nothing. He was waiting on "Ready for part B?": part B. Nothing was running: no place. (pure) */
export function resumeSpot(plan: LessonPlan, s: { running: boolean; step: number; waiting: number | null }): { part: number; fromStep?: number } | null {
  if (s.waiting !== null && s.waiting >= 0 && s.waiting < plan.parts.length) return { part: s.waiting };
  if (!s.running || s.step < 0) return null;
  const part = plan.parts.findIndex((p) => p.steps.includes(s.step));
  return part >= 0 ? { part, fromStep: s.step } : null;
}

/** After a question is answered: what he says next so the lesson is never left hanging. (pure) */
export function afterQuestion(st: { canResume: boolean; waiting: boolean; nextLabel: string }): string {
  if (st.canResume) return "Say keep going when you're ready.";
  if (st.waiting) return st.nextLabel ? `Ready for part ${st.nextLabel}?` : "Ready to go on?";
  return "";
}

/** What goes with a question asked during a lesson (after the question itself, on a new line): the problem, the
 *  part he is on, the topic and the line he said last, so it is answered about that step. (pure; App.tsx's lesson
 *  case and the headless harness) */
export function lessonQuestionNote(at: { problem: string; part: string; topic: string; lastSaid: string }): string {
  const about = `${at.problem ? `problem ${at.problem}` : "the problem on screen"}${at.part ? `, part ${at.part}` : ""}`;
  return `(Asked during a homework lesson on ${about}: "${at.topic}". You just said: "${at.lastSaid.slice(0, 240)}". Answer exactly this, about that step, with the problem's own numbers, in two or three short sentences. No greeting, no new topic. Their words came through speech recognition: if they make no sense for this step (for example "I'd be denied" for "why do we divide"), they were misheard. Then work out the question about this step that sounds most like them, say "I think you asked" and that question in a few words, and answer that.)`;
}

/** Is the router's answer for a lesson line harmless enough to run with no OK? Everything inside the lesson is,
 *  except do mode (it shows answers). (pure) */
export function lessonActionHarmless(action: string | undefined): boolean {
  return action !== "do_it";
}
