// A bare page that mounts the new Milo (src/renderer/newmilo/NewMilo.tsx) for the render check
// (tools/newmilo-shots/shots.ts). No app, no window.milo, no network: the test drives it through window.__nm.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import NewMilo from "../../src/renderer/newmilo/NewMilo";
import { live, setLive } from "../../src/renderer/newmilo/live";
import type { Moment } from "../../src/renderer/newmilo/moments";
import { divePlan, diveBoxAt, moveTime, type DivePlan } from "../../src/renderer/newmilo/dive";

type S = { moment: Moment; theme: "dark" | "light" };
let setS: (s: S) => void = () => {};
/** Shots only: drawn 2x bigger (at full resolution, not stretched) so Milo fills most of the frame. */
const ZOOM = 2;
const box = { x: 120, y: 48 };
/** The live signals' "where the box is", in Milo's own units (what App.tsx's pos is at zoom 1). */
const origin = () => ({ x: box.x / ZOOM, y: box.y / ZOOM });
/** The clock: real time, or (for still shots of a move) stepped by hand, frame by frame. */
let manual = false;
let clockMs = 0;
const clock = () => (manual ? clockMs : performance.now());
let move: { plan: DivePlan; t0: number } | null = null;
let diveIds = 0;
let current: S = { moment: "rest", theme: "dark" };
/** Like App.tsx's moveTo: the box follows the Dive's plan; the moment is "dive" until he has surfaced. */
function tickMove() {
  if (move) {
    const el = (clock() - move.t0) / 1000;
    const end = moveTime(move.plan);
    const p = diveBoxAt(move.plan, Math.min(el, end));
    box.x = p.x * ZOOM;
    box.y = p.y * ZOOM;
    const el2 = document.getElementById("box");
    if (el2) {
      el2.style.left = box.x + "px";
      el2.style.top = box.y + "px";
    }
    setLive({ origin: origin() });
    if (el >= end && current.moment === "dive") setS({ ...current, moment: "rest" });
  }
  requestAnimationFrame(tickMove);
}
requestAnimationFrame(tickMove);

function Stage() {
  const [s, set] = useState<S>({ moment: "rest", theme: "dark" });
  current = s;
  setS = (n) => {
    current = n;
    set(n);
  };
  document.body.style.background = s.theme === "dark" ? "#120d1b" : "#ffffff";
  return (
    <div id="stage" style={{ position: "relative", width: 480, height: 340, overflow: "hidden" }}>
      <div id="box" style={{ position: "absolute", left: box.x, top: box.y, width: 120 * ZOOM, height: 140 * ZOOM }}>
        <NewMilo moment={s.moment} theme={s.theme} scale={ZOOM} clock={clock} />
      </div>
    </div>
  );
}

const w = window as unknown as { __nm: unknown };
w.__nm = {
  set: (moment: Moment, theme: "dark" | "light") => setS({ moment, theme }),
  live: (p: Partial<typeof live>) => setLive(p),
  speech: (on: boolean) => setLive({ speechLevel: on ? () => null : () => 0 }),
  /** start a move (the Dive, or a glide for a short hop) to box x (stage px), like App.tsx's moveTo */
  dive: (x: number) => {
    const t0 = clock();
    const to = { x: x / ZOOM, y: box.y / ZOOM };
    const prev = move ? { plan: move.plan, elapsed: (t0 - move.t0) / 1000 } : null;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    move = { plan: divePlan(origin(), to, { id: ++diveIds, reduced, prev }), t0 };
    setLive({ dive: move });
    setS({ ...current, moment: "dive" });
    return move.plan.kind;
  },
  /** hand-stepped time: on (frozen where it is) or off (real time again) */
  manual: (on: boolean) => {
    clockMs = performance.now();
    manual = on;
  },
  /** step the hand clock forward by `secs`, one 60fps frame per real frame */
  advance: (secs: number) =>
    new Promise<void>((done) => {
      let left = Math.round(secs * 60);
      const f = () => {
        if (left-- <= 0) return done();
        clockMs += 1000 / 60;
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }),
  place: (x: number) => {
    move = null;
    setLive({ dive: null });
    box.x = x;
    document.getElementById("box")!.style.left = x + "px";
    setLive({ origin: origin() });
  },
  probe: () => (document.querySelector(".newmilo canvas") as HTMLCanvasElement & { __miloProbe?: () => number })?.__miloProbe?.() ?? -1,
  renderer: () => (document.querySelector(".newmilo") as HTMLElement)?.dataset.renderer,
};
setLive({ origin: origin() });
createRoot(document.getElementById("root")!).render(<Stage />);
