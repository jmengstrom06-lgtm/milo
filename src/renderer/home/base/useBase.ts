// The switch for the new Home base (pref `newHome`, or MILO_HOME=1 for one run). Off: Home base is exactly as before.
import { useEffect, useState } from "react";

const MIRROR = "milo.newHome";
export const baseOn = (p: { newHome?: boolean } | null | undefined): boolean => !!p?.newHome;

export const useBase = (): boolean => useBaseSaid().on;
/** `known`: it is sure (on a brand new Mac nobody has said yet, for a moment: then neither look is shown). */
export function useBaseSaid(): { on: boolean; known: boolean } {
  const [said, setSaid] = useState(() => {
    try {
      const m = localStorage.getItem(MIRROR); // the first frame already shows the right one
      return { on: m === "1", known: m !== null };
    } catch {
      return { on: false, known: true };
    }
  });
  useEffect(() => {
    const prefs = window.milo?.prefs;
    if (!prefs) return setSaid((s) => ({ ...s, known: true }));
    let alive = true;
    const take = (p: Parameters<typeof baseOn>[0]) => {
      if (!alive) return;
      try {
        localStorage.setItem(MIRROR, baseOn(p) ? "1" : "0");
      } catch {
        /* only a head start */
      }
      setSaid({ on: baseOn(p), known: true });
    };
    void prefs.get().then(take).catch(() => alive && setSaid((s) => ({ ...s, known: true })));
    const off = typeof prefs.onChange === "function" ? prefs.onChange(take) : undefined;
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return said;
}
