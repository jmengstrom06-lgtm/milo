// Which moment the new Milo acts out, from the app's real signals. Built on characterState.ts (the one state
// machine both looks share), plus the two things only the new look needs: whether he is relocating on screen
// (the Signature) and whether the work is a job with steps (the Weave) or reading the screen (the Read). Pure.
import { characterState, type CharSignals, type JobStatusLike } from "../characterState";
import type { FrogMood } from "../home/MiloFrog";

export type Moment =
  | "rest" // perched on an upside-down J
  | "sleep" // tucked in the hook of a J
  | "listen" // lifted on a J, rim brightens with the student's voice
  | "think" // ripples run through a flat line, he surfs in the middle
  | "signature" // relocating: loop flourish, writes the line ahead of himself
  | "weave" // working a job: figure-eights, a stitch of light per finished step
  | "read" // reading the screen: glides along a fine underline
  | "ink" // task done: the check, a drop, one ripple
  | "resonance" // speaking: the string under him vibrates with his voice
  | "offering" // needs the student's OK: cupped and amber, heartbeat
  | "eclipse"; // mic off: a lid over him, an ember with a corona

export const MOMENTS: Moment[] = ["rest", "sleep", "listen", "think", "signature", "weave", "read", "ink", "resonance", "offering", "eclipse"];

export type MomentSignals = CharSignals & {
  /** he is relocating on screen (App's moveTo: mood walking or jumping) */
  moving?: boolean;
  /** the student turned the mic off on purpose (App.tsx micOff: ⌘⇧0, the mic pill, "stop listening", "mute") */
  muted?: boolean;
};

const ACTIVE: JobStatusLike[] = ["planning", "running", "checking"];
const READING = ["looking", "pointing", "knocking"];

/** The moment for these signals. (pure)
 *  Sleeping (paused) wins over everything; a move shows the Signature while he travels; otherwise the
 *  character state decides. Working is the Weave while a job runs (its steps become stitches) and the Read when
 *  he looks at the screen. Unsure, celebrating and error have no moment of their own yet: celebrating is the
 *  Ink (done), a stuck or failed job falls to whatever the mood shows (thinking or rest). Mic off is the Eclipse
 *  only after an explicit mute; with hands-free just off he is at rest. */
export function momentFor(s: MomentSignals): Moment {
  const st = characterState(s);
  if (st === "sleeping") return "sleep";
  if (s.moving || s.mood === "walking" || s.mood === "jumping") return "signature";
  switch (st) {
    case "speaking":
      return "resonance";
    case "needs_ok":
      return "offering";
    case "listening":
      return "listen";
    case "working":
      if (s.job && ACTIVE.includes(s.job)) return "weave";
      return READING.includes(s.mood) ? "read" : "weave";
    case "thinking":
      return "think";
    case "done":
      return "ink";
    case "mic_off":
      // the new look's own rule (characterState.ts stays the shared file): only an explicit mute is the Eclipse.
      // Hands-free merely being off (the default) is rest, the perched J.
      return s.muted ? "eclipse" : "rest";
    default:
      return "rest";
  }
}

/** Home base's hero moods as moments (Home has no mic or move signals). (pure) */
export function homeMoment(m: FrogMood): Moment {
  switch (m) {
    case "sleep":
      return "sleep";
    case "think":
    case "worried": // unsure comes later: nearest is thinking
    case "sad":
      return "think";
    case "write":
      return "weave";
    case "focus":
      return "read";
    case "listen":
      return "listen";
    case "celebrate":
      return "ink";
    default:
      return "rest"; // idle, happy, wave
  }
}

/** Job progress as stitches: one per finished step (a plan has at most 12). (pure) */
export function stitchCount(steps: { status: string }[] | null | undefined): { done: number; total: number } {
  if (!steps?.length) return { done: 0, total: 0 };
  const total = Math.min(12, steps.length);
  return { done: Math.min(total, steps.filter((s) => s.status === "done").length), total };
}
