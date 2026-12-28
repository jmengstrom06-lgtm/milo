// Each student's own Milo, side by side: they face each other once both lists are shown. Drawn flat and slowly; nothing here
// asks an AI for anything.
import { useEffect, useRef } from "react";
import { createFlat } from "../../blockmilo/flat";
import { BlockMotion } from "../../blockmilo/pose";
import type { Moment } from "../../newmilo/moments";

export type Side = { name: string; says: string; moment: Moment; here: boolean };
const W = 150, H = 96, UNIT = 34;

function One({ side, flip, facing }: { side: Side; /** the one on the right is turned around, so they face each other */ flip?: boolean; facing: boolean }) {
  const el = useRef<HTMLCanvasElement>(null);
  const now = useRef({ side, facing });
  now.current = { side, facing };
  useEffect(() => {
    const fig = createFlat(el.current!), motion = new BlockMotion(now.current.side.moment), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!fig) return;
    fig.resize(W, H, Math.min(2, window.devicePixelRatio || 1));
    let raf = 0, last = performance.now();
    const draw = (dt: number) => {
      const s = now.current;
      fig.draw(motion.update(dt, { moment: s.side.moment, look: s.facing ? { x: 0.9, y: 0 } : null, reduced: still }), { ox: W / 2, oy: H - 8, unit: UNIT });
    };
    const step = (t: number) => {
      raf = requestAnimationFrame(step);
      if (t - last < (document.hasFocus() ? 40 : 120)) return;
      draw(Math.min(0.12, (t - last) / 1000));
      last = t;
    };
    draw(0.016);
    raf = requestAnimationFrame(step);
    return () => (cancelAnimationFrame(raf), fig.dispose());
  }, []);
  return (
    <figure data-here={side.here ? "" : undefined}>
      <canvas ref={el} data-flip={flip ? "" : undefined} style={{ width: W, height: H }} aria-hidden="true" />
      <figcaption>
        <b>{side.name}</b>
        <small>{side.says}</small>
      </figcaption>
    </figure>
  );
}
export default function TwoMilos({ mine, theirs, facing }: { mine: Side; theirs: Side; facing: boolean }) {
  return (
    <div className="bx-twomilos">
      <One side={mine} facing={facing} />
      <One side={theirs} flip facing={facing} />
    </div>
  );
}
/** One small Milo, for the open screen and the bar under it. */
export function MiloFigure({ moment, w, h, unit }: { moment: Moment; w: number; h: number; unit: number }) {
  const el = useRef<HTMLCanvasElement>(null), now = useRef(moment);
  now.current = moment;
  useEffect(() => {
    const fig = createFlat(el.current!), motion = new BlockMotion(now.current), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!fig) return;
    fig.resize(w, h, Math.min(2, window.devicePixelRatio || 1));
    let raf = 0, last = performance.now();
    const step = (t: number) => {
      raf = requestAnimationFrame(step);
      if (t - last < (document.hasFocus() ? 50 : 160)) return;
      fig.draw(motion.update(Math.min(0.16, (t - last) / 1000), { moment: now.current, look: null, reduced: still }), { ox: w / 2, oy: h - 6, unit });
      last = t;
    };
    raf = requestAnimationFrame(step);
    return () => (cancelAnimationFrame(raf), fig.dispose());
  }, [w, h, unit]);
  return <canvas ref={el} style={{ width: w, height: h }} aria-hidden="true" />;
}
