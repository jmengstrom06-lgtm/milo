// What Milo's character is doing right now, as ONE state: sleeping, mic off, needs OK, speaking, listening,
// working, thinking, done or idle. App.tsx keeps the raw signals (its `mood`, `speaking`, `working`, the job, the
// mic, pause) and shows this state on the overlay (data-state) and in the test snapshot; the Rive state machine
// (src/renderer/Milo.tsx: "each mood maps 1:1 to a state") reads the same names. Pure.
//
// `applyEvent` mirrors how App.tsx moves those signals on each real event (line refs below, Dec 3 2026), so
// tests/characterState.test.ts can replay recorded event sequences and check the timeline the student sees
// (no AI, no window).
import type { Mood } from "./Milo";

export type CharState = "sleeping" | "mic_off" | "needs_ok" | "speaking" | "listening" | "working" | "thinking" | "done" | "idle";
/** The job statuses App.tsx gets from the main process (src/main/jobs.ts JobStatus). */
export type JobStatusLike = "planning" | "running" | "checking" | "done" | "needs_you" | "stuck" | "paused" | "stopped" | "failed";
export type CharSignals = {
  mood: Mood;
  speaking: boolean;
  /** Milo is using the computer (App.tsx `working`: a job planning, running or checking) */
  working: boolean;
  job: JobStatusLike | null;
  /** hands-free, push-to-talk armed or a lecture recording (App.tsx micLiveNow) */
  micLive: boolean;
  /** paused in Home base: deaf and quiet */
  paused: boolean;
  /** he asked something and is waiting for the answer, which needs no "Milo" ("teach it, or do it?", "Ready for
   *  part B?", a yes or no, the follow-up window after he answers). He must LOOK like he's listening then. */
  awaiting?: boolean;
  /** the follow-up window after he answered (a follow-up needs no "Milo"): listening only once he is resting, never
   *  over thinking or work while the request is still being handled */
  following?: boolean;
};
export const START: CharSignals = { mood: "sitting", speaking: false, working: false, job: null, micLive: false, paused: false };

/** Moods that mean "doing something with the screen or a page" (the work poses). */
const WORK_MOODS: Mood[] = ["looking", "pointing", "writing", "studying", "knocking"];
const ACTIVE: JobStatusLike[] = ["planning", "running", "checking"];

/** The one state the character shows, highest priority first. (pure)
 *  Paused always sleeps (never "speaking" or "listening" while paused). While he talks, he is speaking, even
 *  when the line is a question. A job waiting for the student's OK shows "needs OK" until they answer, whatever
 *  the pose was. Done (happy) only when nothing is waiting. Mic off only shows when nothing else is going on. */
export function characterState(s: CharSignals): CharState {
  if (s.paused) return "sleeping";
  if (s.speaking) return "speaking";
  if (s.job === "needs_you") return "needs_ok";
  if (s.mood === "listening") return "listening";
  // Waiting for their answer: listening, over the screen-work poses (Dec 7: after "Ready for part B?" he stayed in
  // the pointing pose, so it never looked like he could hear "next"). A real job running still shows work.
  if (s.awaiting && s.micLive && !s.working && !(s.job && ACTIVE.includes(s.job))) return "listening";
  if (s.working || (s.job && ACTIVE.includes(s.job)) || WORK_MOODS.includes(s.mood)) return "working";
  if (s.mood === "thinking") return "thinking";
  if (s.mood === "happy" || s.mood === "celebrating") return "done";
  if (!s.micLive) return "mic_off";
  if (s.following) return "listening";
  return "idle";
}

/** A real event in App.tsx, as recorded in the session log (bb lines) or by the test hooks. */
export type CharEvent =
  | { t: "hearing" } // ears heard speech start (ears onState "hearing", App ~4483) or an answer window opened (~1131)
  | { t: "heard_nothing" } // ears timeout / the answer window closed with no answer (~4486, ~1123)
  | { t: "route"; kind: "look" | "chat" | "classes" | "draft" | "sweep" } // a request starts (look ~596, chat/classes ~1159/1314, sweep ~705)
  | { t: "answer"; ok: boolean } // the answer is ready (look ~617, chat ~1164: ok happy, else thinking)
  | { t: "say_start" } // TTS started (say ~515/520)
  | { t: "say_end" } // TTS finished or hushed (~525, ~532)
  | { t: "barge_in" } // the student talked over him (~4512)
  | { t: "job"; status: JobStatusLike } // window.milo.onJob (~1283)
  | { t: "mic"; on: boolean } // controlRef mic_off / mic_on (~4959)
  | { t: "pause"; on: boolean } // Home base pause (ears onPause)
  | { t: "nudge" } // Milo speaks first (showNudge: happy, then says it)
  | { t: "rest" }; // idle wander / back home (~464, ~485)

/** The signals after one event, the way App.tsx sets them. (pure) */
export function applyEvent(s: CharSignals, e: CharEvent): CharSignals {
  switch (e.t) {
    case "hearing":
      return s.paused ? s : { ...s, mood: "listening" };
    case "heard_nothing":
      return { ...s, mood: s.mood === "listening" ? "idle" : s.mood };
    case "route":
      return { ...s, mood: e.kind === "look" ? "looking" : e.kind === "sweep" ? "writing" : "thinking" };
    case "answer":
      return { ...s, mood: e.ok ? "happy" : "thinking" };
    case "say_start":
      return s.paused ? s : { ...s, speaking: true };
    case "say_end":
      return { ...s, speaking: false };
    case "barge_in":
      return { ...s, speaking: false, mood: "listening" };
    case "job": {
      const working = ACTIVE.includes(e.status);
      // done: happy (~1295); back to work after a "yes" (needs_you -> active only): looking, not the stale ear (~1289)
      const resumed = s.job === "needs_you" && working;
      return { ...s, job: e.status, working, mood: e.status === "done" ? "happy" : resumed && s.mood === "listening" ? "looking" : s.mood };
    }
    case "mic":
      return { ...s, micLive: e.on };
    case "pause":
      return { ...s, paused: e.on, speaking: e.on ? false : s.speaking, micLive: e.on ? false : s.micLive };
    case "nudge":
      return { ...s, mood: "happy" };
    case "rest":
      return { ...s, mood: "idle" };
  }
}

/** Replay events from a start: the states the student saw, one per change. (pure) */
export function timeline(events: CharEvent[], start: CharSignals = START): CharState[] {
  const out: CharState[] = [characterState(start)];
  let s = start;
  for (const e of events) {
    s = applyEvent(s, e);
    const st = characterState(s);
    if (st !== out[out.length - 1]) out.push(st);
  }
  return out;
}

export type HomeMoodIn = { paused: boolean; online: boolean; dueErr: boolean; working: boolean; exam: boolean; dueLoaded: boolean; dueThisWeek: number };
/** Home base's hero frog (src/renderer/home/HomeApp.tsx): asleep when paused or offline, worried when D2L can't be
 *  read, thinking while working, focused before an exam, happy with nothing due this week, else waving. (pure) */
export function homeMood(h: HomeMoodIn): "sleep" | "worried" | "think" | "focus" | "happy" | "wave" {
  if (h.paused || !h.online) return "sleep";
  if (h.dueErr) return "worried";
  if (h.working) return "think";
  if (h.exam) return "focus";
  if (h.dueLoaded && h.dueThisWeek === 0) return "happy";
  return "wave";
}
