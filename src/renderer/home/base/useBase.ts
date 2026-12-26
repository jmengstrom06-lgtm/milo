// The switch for the new Home base (pref `newHome`, or MILO_HOME=1 for one run). Off: Home base is exactly as before.
import { useEffect, useState } from "react";

const MIRROR = "milo.newHome";
export const baseOn = (p: { newHome?: boolean } | null | undefined): boolean => !!p?.newHome;

export function useBase(): boolean {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(MIRROR) === "1"; // the first frame already shows the right one
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const prefs = window.milo?.prefs;
    if (!prefs) return;
    let alive = true;
    const take = (p: Parameters<typeof baseOn>[0]) => {
      if (!alive) return;
      try {
        localStorage.setItem(MIRROR, baseOn(p) ? "1" : "0");
      } catch {
        /* only a head start */
      }
      setOn(baseOn(p));
    };
    void prefs.get().then(take).catch(() => {});
    const off = typeof prefs.onChange === "function" ? prefs.onChange(take) : undefined;
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return on;
}
