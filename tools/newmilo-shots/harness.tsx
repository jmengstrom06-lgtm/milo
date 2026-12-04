// A bare page that mounts the new Milo (src/renderer/newmilo/NewMilo.tsx) for the render check
// (tools/newmilo-shots/shots.ts). No app, no window.milo, no network: the test drives it through window.__nm.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import NewMilo from "../../src/renderer/newmilo/NewMilo";
import { live, setLive } from "../../src/renderer/newmilo/live";
import type { Moment } from "../../src/renderer/newmilo/moments";

type S = { moment: Moment; theme: "dark" | "light" };
let setS: (s: S) => void = () => {};
/** Shots only: drawn 2x bigger (at full resolution, not stretched) so Milo fills most of the frame. */
const ZOOM = 2;
const box = { x: 120, y: 48 };
/** The live signals' "where the box is", in Milo's own units (what App.tsx's pos is at zoom 1). */
const origin = () => ({ x: box.x / ZOOM, y: box.y / ZOOM });

function Stage() {
  const [s, set] = useState<S>({ moment: "rest", theme: "dark" });
  setS = set;
  document.body.style.background = s.theme === "dark" ? "#120d1b" : "#ffffff";
  return (
    <div id="stage" style={{ position: "relative", width: 480, height: 340, overflow: "hidden" }}>
      <div id="box" style={{ position: "absolute", left: box.x, top: box.y, width: 120 * ZOOM, height: 140 * ZOOM }}>
        <NewMilo moment={s.moment} theme={s.theme} scale={ZOOM} />
      </div>
    </div>
  );
}

const w = window as unknown as { __nm: unknown };
w.__nm = {
  set: (moment: Moment, theme: "dark" | "light") => setS({ moment, theme }),
  live: (p: Partial<typeof live>) => setLive(p),
  speech: (on: boolean) => setLive({ speechLevel: on ? () => null : () => 0 }),
  /** move the Milo box from x0 to x1 over ms (like App.tsx moveTo), writing its place to the live signals */
  move: (x0: number, x1: number, ms: number) =>
    new Promise<void>((done) => {
      const el = document.getElementById("box")!;
      const t0 = performance.now();
      const tick = (now: number) => {
        const k = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - k, 3);
        box.x = x0 + (x1 - x0) * e;
        el.style.left = box.x + "px";
        setLive({ origin: origin() });
        if (k < 1) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    }),
  place: (x: number) => {
    box.x = x;
    document.getElementById("box")!.style.left = x + "px";
    setLive({ origin: origin() });
  },
  probe: () => (document.querySelector(".newmilo canvas") as HTMLCanvasElement & { __miloProbe?: () => number })?.__miloProbe?.() ?? -1,
  renderer: () => (document.querySelector(".newmilo") as HTMLElement)?.dataset.renderer,
};
setLive({ origin: origin() });
createRoot(document.getElementById("root")!).render(<Stage />);
