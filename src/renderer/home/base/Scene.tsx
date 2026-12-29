// The living part of Home base: the Horizon, and Milo on it. It sits behind the page and never takes the mouse. The page
// tells it where the message box is (Milo's line is just above it at home, and is its top edge in a chat), what he is
// doing, and whether he is out on the student's screen.
import { useEffect, useRef, type MutableRefObject } from "react";
import { createFigure, type BlockRenderer } from "../../blockmilo/figure";
import { createFlat } from "../../blockmilo/flat";
import { BlockMotion, isCalm, type BlockInput } from "../../blockmilo/pose";
import type { Moment } from "../../newmilo/moments";
import type { SeaWord } from "./data";
import { createSea, type Sea } from "./sea";

export type SceneState = {
  /** home: big, on his line above the box. perch: small, on the box's top edge (chat, a class). corner: no box on this page. */
  mode: "home" | "perch" | "corner";
  /** an empty class page: Home's place for him, under another part of the sky */
  inClass?: boolean;
  moment: Moment;
  progress: number;
  /** he is out on the student's screen, working */
  away: boolean;
  /** he is holding what he brought back */
  carry: boolean;
  words: SeaWord[];
  /** which words shine: a class id, a tool group, or none */
  lit: string | null;
  /** he looks at the message box (the Deploy card is open, or the student is typing) */
  reading: boolean;
};

/** One body unit in px for this window height; he is about 2.3 units tall. */
export const unitFor = (h: number, w: number) => Math.max(38, Math.min(60, h * 0.071)) * (w < 560 ? 0.86 : 1);
/** How far his line is above the message box at home. */
export const dropFor = (h: number) => Math.max(40, Math.min(92, h * 0.1));

const FW = 360;
const FH = 330;
const FEET = 318;
type Spot = { x: number; y: number; u: number };

export default function Scene({ state, box, hop, onGone }: { state: SceneState; box: MutableRefObject<HTMLElement | null>; hop: MutableRefObject<(() => void) | null>; /** he has left the page, or is stepping back in */ onGone: (gone: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const seaRef = useRef<HTMLCanvasElement>(null);
  const figRef = useRef<HTMLCanvasElement>(null);
  const flatRef = useRef<HTMLCanvasElement>(null);
  const s = useRef(state);
  s.current = state;
  const tell = useRef(onGone);
  tell.current = onGone;
  const sea = useRef<Sea | null>(null);

  useEffect(() => {
    const el = root.current!;
    sea.current = createSea(seaRef.current!);
    let fig: BlockRenderer | null = createFigure(figRef.current!);
    let figEl = figRef.current!;
    const goFlat = () => {
      figRef.current!.style.display = "none";
      flatRef.current!.style.display = "";
      figEl = flatRef.current!;
      fig = createFlat(figEl);
      fig?.resize(FW, FH, Math.min(2, window.devicePixelRatio || 1));
    };
    if (!fig) goFlat();
    const motion = new BlockMotion(s.current.moment);
    hop.current = () => motion.hop(3.1);
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let W = 1;
    let H = 1;
    let left = 0;
    let top = 0;
    const size = () => {
      const r = el.getBoundingClientRect();
      if (!r.width) return; // (put away while a room with a friend is open)
      W = r.width;
      H = r.height;
      left = r.left;
      top = r.top;
      sea.current?.resize(W, H);
      fig?.resize(FW, FH, Math.min(2, window.devicePixelRatio || 1));
    };
    size();
    // the graphics card was reset (a Mac that switches cards): the sky is made again when it is back
    const canvas = seaRef.current!;
    const lost = (e: Event) => e.preventDefault();
    const back = () => {
      sea.current = createSea(canvas);
      size();
      sea.current?.words(s.current.words);
      sea.current?.light(s.current.lit);
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", back);
    const ro = new ResizeObserver(size);
    ro.observe(el);
    void document.fonts.load('500 18px "Instrument Sans"').finally(() => sea.current?.words(s.current.words));

    const mouse = { x: -999, y: -999, at: -1e9 };
    const onMove = (e: PointerEvent) => {
      mouse.x = e.clientX - left;
      mouse.y = e.clientY - top;
      mouse.at = performance.now();
    };
    window.addEventListener("pointermove", onMove);

    /** where he belongs right now */
    const seat = (): Spot => {
      const u = unitFor(H, W);
      const b = box.current?.getBoundingClientRect();
      if (s.current.mode === "corner" || !b?.width) return { x: W - 70, y: H - 34, u: u * 0.46 };
      if (s.current.mode === "perch") return { x: b.right - left - 52, y: b.top - top, u: u * 0.46 };
      return { x: b.left - left + b.width / 2, y: b.top - top - dropFor(H), u };
    };
    const me: Spot & { out: number } = { ...seat(), out: s.current.away ? 1 : 0 };
    let line = me.y;
    let glow = 1;
    let dim = 0;
    let ripple = 0;
    let skyNow = s.current.mode === "home" ? 1 : 0.26;
    let mode = s.current.mode;
    let leap: { t: number; ms: number; from: Spot; dir: number; hi: number } | null = null;
    let raf = 0;
    let last = performance.now();
    const t0 = last;
    let told: boolean | null = null;
    let settled = last;

    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      if (!el.offsetParent) return void (last = now); // put away: nothing to draw
      const p = s.current;
      const to = seat();
      if (p.mode !== mode) {
        // another page: he jumps to his new place
        mode = p.mode;
        settled = now;
        if (!p.away && !still.matches) leap = { t: now, ms: 620, from: { x: me.x, y: me.y, u: me.u }, dir: Math.abs(to.x - me.x) < 20 ? 0 : Math.sign(to.x - me.x), hi: 0.55 };
      }
      const goal = p.away ? 1 : 0;
      const walking = me.out !== goal && !still.matches;
      const near = now - mouse.at < 5000;
      const busy = !!leap || walking || Math.abs(line - to.y) > 0.5 || sea.current?.busy() || now - settled < 1200 || near;
      // calm: about 30 a second; behind another window: 12
      const gap = still.matches && !busy ? 250 : !document.hasFocus() ? 80 : !busy && isCalm(p.moment) ? 32 : busy ? 0 : 24;
      if (now - last < gap) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const ease = still.matches ? 1 : 1 - Math.exp(-dt * 6);
      line += (to.y - line) * ease;

      let pose: BlockInput["leap"] = null;
      let walk = 0;
      if (still.matches || !document.hasFocus()) me.out = goal; // (the student is in another app: no walk to wait for)
      else if (me.out !== goal) {
        // off to the right edge and gone; back the same way, with what he brought
        const trip = Math.max(1, W - to.x + 120);
        me.out = goal ? Math.min(1, me.out + (dt * 460) / trip) : Math.max(0, me.out - (dt * 460) / trip);
        walk = goal ? 1 : -1;
      }
      if (leap) {
        const k = Math.min(1, (now - leap.t) / leap.ms);
        const fly = Math.max(0, Math.min(1, (k - 0.18) / 0.64));
        const e = fly < 0.5 ? 4 * fly * fly * fly : 1 - Math.pow(-2 * fly + 2, 3) / 2;
        me.x = leap.from.x + (to.x - leap.from.x) * e;
        me.y = leap.from.y + (to.y - leap.from.y) * e;
        me.u = leap.from.u + (to.u - leap.from.u) * e;
        pose = { phase: k < 0.18 ? "crouch" : k < 0.82 ? "air" : "land", u: fly, dir: leap.dir, height: leap.hi };
        if (k >= 1) leap = null;
      } else {
        me.x = to.x + me.out * (W - to.x + 120);
        me.y = Math.abs(to.y - line) < 40 ? line : to.y;
        me.u += (to.u - me.u) * ease;
      }

      const look = walk ? null : p.reading ? { x: -0.15, y: -0.85 } : near ? { x: Math.max(-1, Math.min(1, (mouse.x - me.x) / 420)), y: Math.max(-1, Math.min(1, (me.y - me.u - mouse.y) / 300)) } : null;
      const b = motion.update(dt, { moment: p.moment, progress: p.progress, look, walk, leap: pose, carry: p.carry, reduced: still.matches });
      const gone = me.out >= 1;
      if (gone !== told) tell.current((told = gone));
      figEl.style.visibility = gone ? "hidden" : "visible";
      if (fig && !gone) {
        fig.draw(b, { ox: FW / 2, oy: FEET, unit: me.u });
        figEl.style.transform = `translate(${(me.x - FW / 2).toFixed(1)}px,${(me.y - FEET).toFixed(1)}px)`;
        figEl.classList.toggle("bx-dry", mode !== "home" || !!leap); // his reflection is only for the water
        if (fig.lost()) goFlat();
      }
      glow += ((gone ? 0.35 : 0.8 + b.glow * 0.55) - glow) * ease;
      dim += ((mode === "home" ? 0 : 1) - dim) * ease;
      ripple += ((p.moment === "resonance" || p.moment === "listen" ? 0.7 : 0) - ripple) * ease;
      skyNow += ((mode === "home" ? 1 : 0.26) - skyNow) * ease;
      sea.current?.draw({ sky: skyNow, nebula: mode !== "home" ? null : p.inClass ? 1 : 0, t: still.matches ? 20 : (now - t0) / 1000 + 20, horizon: line, x: Math.min(me.x, W + 100), glow, dim, ripple, mouse, dt });
      el.dataset.moment = p.moment;
      el.dataset.away = gone ? "1" : "0";
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", back);
      window.removeEventListener("pointermove", onMove);
      hop.current = null;
      sea.current?.dispose();
      sea.current = null;
      fig?.dispose();
    };
  }, [box, hop]);

  useEffect(() => sea.current?.words(state.words), [state.words]);
  useEffect(() => sea.current?.light(state.lit), [state.lit]);
  return (
    <div ref={root} className="bx-scene" aria-hidden="true">
      <canvas ref={seaRef} className="bx-sea" />
      <canvas ref={figRef} className="bx-fig" />
      <canvas ref={flatRef} className="bx-fig" style={{ display: "none" }} />
    </div>
  );
}
