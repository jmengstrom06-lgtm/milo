// Where this month's AI stands, for a window: asked when it opens, when the student comes back to it, when `again` changes (a job is over),
// and now and then while it is looked at. Null: nobody knows (an older server, or none was ever reached).
import { useEffect, useState } from "react";
import type { Month } from "../main/monthWords";

const NOW_AND_THEN = 5 * 60_000;
export function useMonth(again: unknown = 0, M?: Partial<Pick<Window["milo"], "usage">>): Month | null {
  const [m, setM] = useState<Month | null>(null);
  useEffect(() => {
    let on = true, at = 0;
    const ask = () => {
      if (document.hidden || Date.now() - at < 5000) return;
      at = Date.now();
      void Promise.resolve((M ?? window.milo).usage?.()).then((u) => on && setM(u?.month ?? null), () => {});
    };
    ask();
    window.addEventListener("focus", ask);
    const t = window.setInterval(ask, NOW_AND_THEN);
    return () => ((on = false), window.removeEventListener("focus", ask), window.clearInterval(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);
  return m;
}
