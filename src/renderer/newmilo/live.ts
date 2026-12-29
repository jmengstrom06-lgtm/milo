// The new look's live inputs and its on/off switch.
// App.tsx writes its real signals here on every render (mood, speaking, the job, the mic, pause, the mic level,
// where the Milo box is); the renderer reads them once per frame, so the animation never waits on React.
import { useEffect, useState } from "react";
import { START } from "../characterState";
import type { MomentSignals } from "./moments";
import type { V } from "./geometry";
import type { DivePlan } from "./dive";

export type LiveSignals = MomentSignals & {
  micLevel: number;
  /** Milo's own voice level right now (src/renderer/voice.ts speechLevel), or null */
  speechLevel: () => number | null;
  stepsDone: number;
  stepsTotal: number;
  origin: V;
  /** the move in progress (App.tsx moveTo) and when it started (performance.now() ms) */
  dive: { plan: DivePlan; t0: number } | null;
  /** read every frame: is he waiting for the student's answer right now (see characterState `awaiting`) */
  awaitingNow?: () => boolean;
  followingNow?: () => boolean;
  /** his panel is open: he looks at you, or at what is typed (-1..1 each way), or null */
  attend?: { x: number; y: number } | null;
};

export const live: LiveSignals = { ...START, moving: false, micLevel: 0, speechLevel: () => null, stepsDone: 0, stepsTotal: 0, origin: { x: 0, y: 0 }, dive: null };

export function setLive(p: Partial<LiveSignals>) {
  Object.assign(live, p);
}

/** Is the new look on? The `newMilo` pref (Settings: "New Milo look (preview)"), or MILO_NEW_LOOK=1 (the main
 *  process folds that into the prefs it hands out). Off by default. (pure) */
export const newLookOn = (p: { newMilo?: boolean } | null | undefined): boolean => !!p?.newMilo;

/** A copy of the switch this window can read at once, so the first frame already shows the right look (the
 *  real pref comes over IPC a moment later and wins). Written every time the pref is read or changed. */
const MIRROR = "milo.newLook";
export function readLookMirror(store: Pick<Storage, "getItem"> | null = typeof localStorage !== "undefined" ? localStorage : null): boolean {
  try {
    return store?.getItem(MIRROR) === "1";
  } catch {
    return false;
  }
}
function writeLookMirror(on: boolean) {
  try {
    localStorage.setItem(MIRROR, on ? "1" : "0");
  } catch {
    /* only a head start */
  }
}

/** The settings row for the switch: only while the new look is on (so Jake can turn it off). Students never see
 *  it; the hidden unlock (Cmd+Option+Shift+M) or MILO_NEW_LOOK=1 turns it on. (pure) */
export function lookRow(on: boolean, set: (on: boolean) => void): [string, string, boolean, () => void] | null {
  return on ? ["New Milo look (preview)", "Milo as a light on a line. Off: the frog", true, () => set(false)] : null;
}

/** The switch, kept in step across windows (Settings in the overlay, the hero on Home base). */
export function useNewLook(): [boolean, (on: boolean) => void] {
  const [on, setOnState] = useState(() => readLookMirror());
  const setOn = (v: boolean) => {
    writeLookMirror(v);
    setOnState(v);
  };
  useEffect(() => {
    const m = typeof window !== "undefined" ? window.milo : undefined;
    if (!m?.prefs) return;
    let alive = true;
    void m.prefs
      .get()
      .then((p) => alive && setOn(newLookOn(p)))
      .catch(() => {});
    const off = typeof m.prefs.onChange === "function" ? m.prefs.onChange((p) => setOn(newLookOn(p))) : undefined;
    return () => {
      alive = false;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (v: boolean) => {
    setOn(v);
    void window.milo?.prefs
      ?.set({ newMilo: v })
      .then((p) => setOn(newLookOn(p)))
      .catch(() => {});
  };
  return [on, set];
}
