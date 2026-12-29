// Milo on screen: the black block, in the same box and driven by the same live signals as the light look
// (newmilo/NewMilo.tsx), so App.tsx and Home base don't know which body he has. The canvas never takes the mouse.
import { useEffect, useRef, useState } from "react";
import { phaseAt, totalTime, type DivePlan } from "../newmilo/dive";
import { live, type LiveSignals } from "../newmilo/live";
import { momentFor, type Moment } from "../newmilo/moments";
import { createFigure, type BlockRenderer, type BlockView } from "./figure";
import { createFlat } from "./flat";
import { BlockMotion, isCalm, type BlockInput, type BlockPose } from "./pose";

/** The canvas around the Milo box (CSS px at scale 1) and where his feet are in it: room for a leap and the glow. */
export const CANVAS_W = 300;
export const CANVAS_H = 300;
export const VIEW: BlockView = { ox: 150, oy: 226, unit: 48 };
/** settled and calm: about 24 frames a second is plenty for a breath and a blink */
const CALM_MS = 1000 / 24 - 2;
const SETTLE_MS = 1200;

/** The app's move plan (made for the light's dive) as a leap: crouch, fly, land. (pure) */
export function leapFor(plan: DivePlan, elapsed: number): NonNullable<BlockInput["leap"]> | null {
  if (plan.kind !== "dive") return null;
  const { phase, u } = phaseAt(plan, elapsed);
  if (phase === "done" || phase === "drain") return null;
  const dx = plan.to.x - plan.from.x;
  const dir = Math.abs(dx) < 8 ? 0 : Math.sign(dx);
  const height = Math.min(0.95, 0.35 + Math.hypot(dx, plan.to.y - plan.from.y) / 1400);
  if (phase === "settle") return { phase: "crouch", u, dir, height };
  if (phase === "surface") return { phase: "land", u, dir, height };
  if (phase === "dive") return { phase: "crouch", u: 1, dir, height };
  return { phase: "air", u, dir, height };
}

type Props = {
  scale?: number;
  boxW?: number;
  boxH?: number;
  override?: Partial<LiveSignals>;
  /** show this moment whatever the signals say (Home base, the render check) */
  moment?: Moment;
  title?: string;
  flat?: boolean;
  clock?: () => number;
  onMoment?: (m: Moment) => void;
};

export default function BlockMilo({ scale = 1, boxW = 120, boxH = 140, override, moment, title, flat = false, clock, onMoment }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"3d" | "flat">(flat ? "flat" : "3d");
  const props = useRef({ override, moment, scale, clock, onMoment });
  props.current = { override, moment, scale, clock, onMoment };
  const resize = useRef<() => void>(() => {});

  useEffect(() => setMode(flat ? "flat" : "3d"), [flat]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r: BlockRenderer | null = mode === "3d" ? createFigure(canvas) : createFlat(canvas);
    if (!r) return mode === "3d" ? void setMode("flat") : undefined;
    const reducedQ = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const now0 = () => props.current.clock?.() ?? performance.now();
    const signals = (): LiveSignals => ({ ...live, ...props.current.override });
    const motion = new BlockMotion(props.current.moment ?? momentFor(signals()));
    let pose: BlockPose | null = null;
    let raf = 0;
    let last = now0();
    let n = 0;
    let shown = true;
    let lastM = "";
    let changedAt = last;
    let logged = "";
    const size = () => {
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      r.resize(CANVAS_W, CANVAS_H, dpr * props.current.scale);
    };
    size();
    resize.current = size;
    const step = (real: number) => {
      raf = requestAnimationFrame(step);
      const now = props.current.clock ? props.current.clock() : real;
      if (n++ % 30 === 0) shown = canvas.checkVisibility ? canvas.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions) : true;
      if (document.visibilityState === "hidden" || !shown) {
        last = now;
        return;
      }
      const p = props.current;
      const s = signals();
      s.awaiting = s.awaitingNow?.() ?? s.awaiting ?? false;
      s.following = s.followingNow?.() ?? s.following ?? false;
      const m = p.moment ?? momentFor(s);
      if (m !== lastM) {
        lastM = m;
        changedAt = now;
      }
      if (!p.moment && p.onMoment && m !== logged && now - changedAt >= 150) {
        logged = m; // held 150 ms: a blink between sentences is not logged
        p.onMoment(m);
      }
      const el = s.dive && !p.moment ? (now - s.dive.t0) / 1000 : Infinity;
      const moving = !!s.dive && el >= 0 && el < totalTime(s.dive.plan);
      const reduced = !!reducedQ?.matches;
      if (!moving && now - last < CALM_MS && (reduced || (isCalm(m) && !s.attend && now - changedAt > SETTLE_MS))) return;
      const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
      last = now;
      pose = motion.update(dt, {
        moment: m,
        micLevel: s.micLevel,
        speechLevel: s.speechLevel(),
        progress: s.stepsTotal ? s.stepsDone / s.stepsTotal : 0,
        leap: moving ? leapFor(s.dive!.plan, el) : null,
        reduced,
        look: m === "rest" ? s.attend : null,
        attend: !!s.attend,
      });
      r.draw(pose, VIEW);
      if (root.current && root.current.dataset.moment !== m) root.current.dataset.moment = m;
      if (r.lost()) {
        cancelAnimationFrame(raf);
        setMode("flat");
      }
    };
    raf = requestAnimationFrame(step);
    const onSize = () => size();
    window.addEventListener("resize", onSize);
    (canvas as HTMLCanvasElement & { __miloProbe?: () => number }).__miloProbe = () => (pose ? r.probe(pose, VIEW) : 0);
    if (root.current) root.current.dataset.renderer = r.kind;
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onSize);
      resize.current = () => {};
      r.dispose();
    };
  }, [mode]);
  useEffect(() => resize.current(), [scale]);

  const s = scale;
  // his feet stand on the bottom edge of the box
  return (
    <div ref={root} className="milo milo--newlook newmilo blockmilo" role="img" aria-label={title ?? "Milo"} style={{ position: "relative", width: boxW * s, height: boxH * s, flex: "none" }}>
      <canvas
        key={mode}
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: "absolute", left: (boxW / 2 - VIEW.ox) * s, top: (boxH - 4 - VIEW.oy) * s, width: CANVAS_W * s, height: CANVAS_H * s, pointerEvents: "none" }}
      />
    </div>
  );
}
