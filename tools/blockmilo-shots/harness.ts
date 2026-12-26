// Draws the black block Milo in every moment, both bodies, for shots.ts. Uses the app's own figure, flat body and motion.
import { createFigure, type BlockRenderer } from "../../src/renderer/blockmilo/figure";
import { createFlat } from "../../src/renderer/blockmilo/flat";
import { BlockMotion, type BlockInput } from "../../src/renderer/blockmilo/pose";
import { CANVAS_H, CANVAS_W, VIEW } from "../../src/renderer/blockmilo/BlockMilo";

const make = (kind: "3d" | "flat") => {
  const c = document.createElement("canvas");
  c.style.cssText = `width:${CANVAS_W}px;height:${CANVAS_H}px;position:absolute;left:0;top:0`;
  document.getElementById(kind)!.append(c);
  const r = kind === "3d" ? createFigure(c) : createFlat(c);
  if (!r) throw new Error(`no ${kind} renderer`);
  r.resize(CANVAS_W, CANVAS_H, 2);
  return r;
};
const bodies: Record<string, BlockRenderer> = { "3d": make("3d"), flat: make("flat") };
const calm = () => 0.5;
(window as any).__bm = {
  kinds: () => Object.values(bodies).map((b) => b.kind),
  /** settle into a moment for `secs`, then draw it; returns the pixels each body covers */
  act(input: BlockInput, secs: number) {
    const m = new BlockMotion("rest", calm);
    let p = m.update(0, input);
    for (let t = 0; t < secs; t += 1 / 60) p = m.update(1 / 60, input);
    p = { ...p, eyeL: Math.max(p.eyeL, input.moment === "sleep" ? 0 : 0.2), eyeR: Math.max(p.eyeR, input.moment === "sleep" ? 0 : 0.16) }; // never caught mid-blink
    return Object.fromEntries(Object.entries(bodies).map(([k, b]) => [k, b.probe(p, VIEW)]));
  },
  /** how long one frame takes to hand to the graphics card, ms (average of n) */
  cost(n: number) {
    const m = new BlockMotion("weave", calm);
    return Object.fromEntries(
      Object.entries(bodies).map(([k, b]) => {
        const t = performance.now();
        for (let i = 0; i < n; i++) b.draw(m.update(1 / 60, { moment: "weave" }), VIEW);
        return [k, (performance.now() - t) / n];
      }),
    );
  },
};
