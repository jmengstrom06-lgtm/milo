// What a Copy button says: "Copied" only when it was, and plainly when it wasn't. For a moment, then it is itself again.
import { useState } from "react";

export const COPIED = "Copied", NOT_COPIED = "I couldn't copy it.";
/** [what to say now ("" = nothing), do the copy]. `go` copies: it throws, or gives false, when it didn't. */
export function useCopy(): [string, (go: () => unknown) => Promise<boolean>] {
  const [said, setSaid] = useState(""), [timer] = useState(() => ({ id: 0 })); // (a box that stays the same on every render)
  const copy = async (go: () => unknown) => {
    let ok = false;
    try {
      ok = (await go()) !== false;
    } catch {
      /* the clipboard said no */
    }
    setSaid(ok ? COPIED : NOT_COPIED);
    window.clearTimeout(timer.id);
    timer.id = window.setTimeout(() => setSaid(""), ok ? 1800 : 4000);
    return ok;
  };
  return [said, copy];
}
