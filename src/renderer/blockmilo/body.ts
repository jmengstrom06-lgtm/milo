// Which body the new Milo look wears in this window. The pref (src/main/prefs.ts `miloBody`) decides; a copy in
// localStorage lets the first frame already show the right one. "light" (as before) unless someone chose the block.
import { useEffect, useState } from "react";

export type MiloBody = "light" | "block" | "flat";
export const bodyOf = (p: { miloBody?: unknown } | null | undefined): MiloBody => (p?.miloBody === "block" || p?.miloBody === "flat" ? p.miloBody : "light");

const MIRROR = "milo.body";
function readMirror(): MiloBody {
  try {
    return bodyOf({ miloBody: localStorage.getItem(MIRROR) });
  } catch {
    return "light";
  }
}

export function useMiloBody(): MiloBody {
  const [body, setBody] = useState<MiloBody>(readMirror);
  useEffect(() => {
    const prefs = typeof window !== "undefined" ? window.milo?.prefs : undefined;
    if (!prefs) return;
    let alive = true;
    const take = (p: Parameters<typeof bodyOf>[0]) => {
      if (!alive) return;
      const b = bodyOf(p);
      try {
        localStorage.setItem(MIRROR, b);
      } catch {
        /* only a head start */
      }
      setBody(b);
    };
    void prefs.get().then(take).catch(() => {});
    const off = typeof prefs.onChange === "function" ? prefs.onChange(take) : undefined;
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return body;
}
