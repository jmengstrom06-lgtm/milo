// The new Milo on screen: a see-through WebGL2 canvas laid over the Milo box, drawn at full Retina resolution,
// 60 frames a second, paused when the window is hidden. The box itself (and its click and file-drop handlers in
// App.tsx) stays exactly where and what it was; the canvas never takes the mouse.
import { useEffect, useRef, useState } from "react";
import { momentFor, type Moment } from "./moments";
import { MiloMotion, type Frame } from "./motion";
import { createCanvas2D, createWebGL, type MiloRenderer, type Theme, type View } from "./render";
import { live, type LiveSignals } from "./live";
import { totalTime } from "./dive";

/** Calm moments draw at about 30fps (and everything does with reduced motion); the rest at 60. */
const CALM: Moment[] = ["rest", "sleep", "eclipse"];
const CALM_MS = 1000 / 30 - 2;
/** After a change, keep 60fps this long so the morph into a calm pose stays smooth. */
const MORPH_MS = 1000;

/** The canvas around the Milo box (CSS px at scale 1), and where the box centre sits in it. Room for the glow,
 *  the Dive's surface line and the Read's underline. */
export const CANVAS_W = 300;
export const CANVAS_H = 300;
const OX = 150;
const OY = 160;

type Props = {
  /** the Milo box the character fills (the overlay's is 120 x 140) */
  boxW?: number;
  boxH?: number;
  /** 1 = overlay size */
  scale?: number;
  /** live signals; default: the overlay's (written by App.tsx) */
  signals?: () => LiveSignals;
  /** signals that win over the live ones (props App passes straight down) */
  override?: Partial<LiveSignals>;
  /** show this moment whatever the signals say (Home base, the render check) */
  moment?: Moment;
  /** the screen behind him: dark or light. "auto" follows the Mac's appearance (the overlay can't see the desktop) */
  theme?: Theme | "auto";
  title?: string;
  /** the time in ms (default performance.now): the render check steps it frame by frame */
  clock?: () => number;
  /** the moment he acts out changed (the session log: did his body match what he was doing) */
  onMoment?: (m: Moment) => void;
};

function usePrefersReduced(): () => boolean {
  const q = useRef<MediaQueryList | null>(null);
  if (!q.current && typeof matchMedia === "function") q.current = matchMedia("(prefers-reduced-motion: reduce)");
  return () => !!q.current?.matches;
}

export default function NewMilo({ boxW = 120, boxH = 140, scale = 1, signals, override, moment, theme = "auto", title, clock, onMoment }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"gl" | "2d">("gl");
  const resize = useRef<() => void>(() => {});
  const props = useRef({ signals, override, moment, theme, scale, clock, onMoment });
  props.current = { signals, override, moment, theme, scale, clock, onMoment };
  const reduced = usePrefersReduced();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let r: MiloRenderer | null = mode === "gl" ? createWebGL(canvas) : createCanvas2D(canvas);
    if (!r && mode === "gl") return void setMode("2d");
    if (!r) return;
    const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    const first = props.current.moment ?? momentFor({ ...(props.current.signals?.() ?? live), ...props.current.override });
    const motion = new MiloMotion(first);
    let frame: Frame | null = null;
    let raf = 0;
    let last = props.current.clock ? props.current.clock() : performance.now();
    let n = 0;
    let shown = true;
    let lastMoment = "";
    let lastLogged = "";
    let pendingLog = "";
    let pendingAt = 0;
    const view = (): View => {
      const t = props.current.theme;
      return { ox: OX, oy: OY, theme: t === "auto" ? (dark?.matches === false ? "light" : "dark") : t };
    };
    const size = () => {
      const s = props.current.scale;
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      r!.resize(CANVAS_W, CANVAS_H, dpr * s);
    };
    size();
    resize.current = size;
    const s = { ...live } as LiveSignals; // one scratch object, refilled every frame
    let changedAt = 0;
    let lastM = "";
    const step = (real: number) => {
      raf = requestAnimationFrame(step);
      const now = props.current.clock ? props.current.clock() : real;
      // pause when the window is hidden or occluded, or the box itself is hidden (first run)
      if (n++ % 30 === 0) shown = canvas.checkVisibility ? canvas.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions) : true;
      if (document.visibilityState === "hidden" || !shown) {
        last = now;
        return;
      }
      const p = props.current;
      Object.assign(s, p.signals?.() ?? live, p.override);
      s.awaiting = s.awaitingNow?.() ?? s.awaiting ?? false;
      s.following = s.followingNow?.() ?? s.following ?? false;
      const m = p.moment ?? momentFor(s);
      if (m !== pendingLog) {
        pendingLog = m;
        pendingAt = now;
      } else if (m !== lastLogged && !p.moment && p.onMoment && now - pendingAt >= 150) {
        lastLogged = m; // (held 150 ms: a blink between sentences is not logged)
        p.onMoment(m);
      }
      if (m !== lastM) {
        lastM = m;
        changedAt = now;
      }
      // cap GPU work: calm moments (and reduced motion) at about 30fps, the rest at 60
      const moving = !!s.dive && now - s.dive.t0 < totalTime(s.dive.plan) * 1000 + MORPH_MS;
      if ((reduced() || (CALM.includes(m) && now - changedAt > MORPH_MS && !moving)) && now - last < CALM_MS) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      frame = motion.update(dt, { moment: m, micLevel: s.micLevel, speechLevel: s.speechLevel(), stepsDone: s.stepsDone, stepsTotal: s.stepsTotal, origin: s.origin, reduced: reduced(), dive: s.dive ? { plan: s.dive.plan, elapsed: (now - s.dive.t0) / 1000 } : null });
      r!.draw(frame, view());
      if (frame.moment !== lastMoment && root.current) root.current.dataset.moment = lastMoment = frame.moment;
      if (r!.lost()) {
        cancelAnimationFrame(raf);
        setMode("2d");
      }
    };
    raf = requestAnimationFrame(step);
    const onDpr = () => size();
    window.addEventListener("resize", onDpr);
    // the smoke test and the render check: draw now and count the pixels that show
    (canvas as HTMLCanvasElement & { __miloProbe?: () => number }).__miloProbe = () => (frame ? r!.probe(frame, view()) : 0);
    if (root.current) root.current.dataset.renderer = r.kind;
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onDpr);
      resize.current = () => {};
      r?.dispose();
      r = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // a new scale re-sizes the canvas's pixels now, not at the next window resize
  useEffect(() => resize.current(), [scale]);
  // keep the canvas's CSS size in step with the scale (its pixels are set by the renderer)
  const s = scale;
  return (
    <div
      ref={root}
      className="milo milo--newlook newmilo"
      role="img"
      aria-label={title ?? "Milo"}
      style={{ position: "relative", width: boxW * s, height: boxH * s, flex: "none" }}
    >
      <canvas
        key={mode}
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: "absolute", left: (boxW / 2) * s - OX * s, top: (boxH / 2) * s - OY * s, width: CANVAS_W * s, height: CANVAS_H * s, pointerEvents: "none" }}
      />
    </div>
  );
}
