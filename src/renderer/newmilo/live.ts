// The new look's live inputs and its on/off switch.
// App.tsx writes its real signals here on every render (mood, speaking, the job, the mic, pause, the mic level,
// where the Milo box is); the renderer reads them once per frame, so the animation never waits on React.
import { useEffect, useState } from "react";
import { START } from "../characterState";
import type { MomentSignals } from "./moments";
import type { V } from "./geometry";

export type LiveSignals = MomentSignals & {
  micLevel: number;
  /** Milo's own voice level right now (src/renderer/voice.ts speechLevel), or null */
  speechLevel: () => number | null;
  stepsDone: number;
  stepsTotal: number;
  origin: V;
};

export const live: LiveSignals = { ...START, moving: false, micLevel: 0, speechLevel: () => null, stepsDone: 0, stepsTotal: 0, origin: { x: 0, y: 0 } };

export function setLive(p: Partial<LiveSignals>) {
  Object.assign(live, p);
}

/** Is the new look on? The `newMilo` pref (Settings: "New Milo look (preview)"), or MILO_NEW_LOOK=1 (the main
 *  process folds that into the prefs it hands out). Off by default. (pure) */
export const newLookOn = (p: { newMilo?: boolean } | null | undefined): boolean => !!p?.newMilo;

/** The switch, kept in step across windows (Settings in the overlay, the hero on Home base). */
export function useNewLook(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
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
