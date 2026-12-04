// The new Milo's motion: turns a moment plus live signals into one frame to draw (the line's N points, how
// visible each one is, the orb, the rim light, his glow trail, stitches and ripples). Shapes morph with
// critically damped springs; with reduced motion they cross-fade instead. Pure (no DOM, no WebGL), so the
// tests can step it frame by frame.
import {
  arcLengths,
  blendCurves,
  centripetal,
  CHECK,
  CHECK_DROP_DIR,
  CHECK_REST,
  CHECK_VERTEX_INDEX,
  eclipsePose,
  flat,
  restOn,
  INK_ORB_SCALE,
  listenPose,
  mirror,
  N,
  offerPose,
  ORB_R,
  FLAT_Y,
  READ_Y,
  readPose,
  REST_OFFSET,
  restPose,
  sleepPose,
  speakPose,
  stitchAt,
  thinkPose,
  v,
  weavePose,
  type Pose,
  type V,
} from "./geometry";
import type { Moment } from "./moments";
import { phaseAt, phaseEnds, type DivePlan } from "./dive";
import { springStep, type Spring } from "./spring";

export type MotionInput = {
  moment: Moment;
  /** the student's voice level from the mic (0..1) */
  micLevel: number;
  /** Milo's own voice level from the speaker (0..1), or null when unknown (a syllable envelope is used) */
  speechLevel: number | null;
  /** finished and total steps of the job (the Weave's stitches) */
  stepsDone: number;
  stepsTotal: number;
  /** where the Milo box is on screen (CSS px): the Dive's surface line and the trail stay put in the world */
  origin: V;
  reduced: boolean;
  /** a move in progress (App.tsx's moveTo): its plan and how many seconds since it started */
  dive?: { plan: DivePlan; elapsed: number } | null;
};

export type Sprite = { x: number; y: number; r: number; ry?: number; a: number; kind: "trail" | "stitch" | "reflect" };
export type LineDraw = { P: V[]; alpha: number[]; width: number };
export type Frame = {
  moment: Moment;
  line: LineDraw;
  /** the previous shape fading out (the Ink's first instant, and every change with reduced motion) */
  ghost: (LineDraw & { a: number }) | null;
  orb: { x: number; y: number; scale: number; bright: number; warmth: number; ember: number; alpha: number };
  rim: { gain: number; sigma: number; corona: number };
  /** a ring of light running out along the line from arc length s0 (px) to radius r */
  ripple: { s0: number; r: number; a: number } | null;
  sprites: Sprite[];
  /** the soft glow behind the line on dark screens (0..1) */
  glowBehind: number;
};

// ---- timings (seconds) ----
export const MORPH_OMEGA = 7.5; // about 630ms to settle: calm
const ORB_OMEGA = 8.5;
const RETARGET_OMEGA = 14; // a move retargeted mid-way: quick, smooth
// the Dive
/** the surface line sits where the Think line does, under the box centre */
export const DIVE_Y = FLAT_Y;
const SURFACE_HALF = 40; // the short surface he settles on
const WINDOW = 105; // the surface line drawn around the crest (each side), so no segment gets too long
const CREST = 7; // the crest's height while he travels
const CREST_W = 18; // and its width
const DEEP = 10; // how far below the surface he goes
export const INK_DRAW = 0.45;
const INK_HOVER = 24;
const GRAVITY = 1600;
const BOUNCE = 3.2;
export const INK_LAND = INK_DRAW + Math.sqrt((2 * INK_HOVER) / GRAVITY);
export const INK_SETTLE = INK_LAND + 2 * Math.sqrt((2 * BOUNCE) / GRAVITY);
export const RIPPLE_TIME = 1.0;
export const CROSSFADE = 0.3;
const TRAIL_KEEP = 0.45;
const MAX_TRAIL = 110;
const STITCH_FLY = 0.45;
const MIRRORED: Moment[] = ["rest", "sleep", "listen", "offering", "eclipse", "dive"];

type Params = { bright: number; scale: number; warmth: number; ember: number; rimGain: number; rimSigma: number; corona: number; glowBehind: number; width: number };
const BASE: Record<Moment, Params> = {
  rest: { bright: 1, scale: 1, warmth: 0, ember: 0, rimGain: 1, rimSigma: 26, corona: 0, glowBehind: 1, width: 1 },
  sleep: { bright: 0.34, scale: 0.84, warmth: 0.1, ember: 0, rimGain: 0.35, rimSigma: 20, corona: 0, glowBehind: 0.6, width: 1 },
  listen: { bright: 1.28, scale: 1.08, warmth: 0, ember: 0, rimGain: 1.1, rimSigma: 28, corona: 0, glowBehind: 1, width: 1 },
  think: { bright: 0.88, scale: 0.96, warmth: 0, ember: 0, rimGain: 0.95, rimSigma: 30, corona: 0, glowBehind: 1, width: 1 },
  dive: { bright: 1.05, scale: 1, warmth: 0, ember: 0, rimGain: 1.1, rimSigma: 30, corona: 0, glowBehind: 0.9, width: 1 },
  weave: { bright: 0.95, scale: 0.95, warmth: 0, ember: 0, rimGain: 0.9, rimSigma: 26, corona: 0, glowBehind: 1, width: 1 },
  read: { bright: 1, scale: 0.92, warmth: 0.15, ember: 0, rimGain: 1, rimSigma: 24, corona: 0, glowBehind: 0.7, width: 0.45 },
  ink: { bright: 0.95, scale: INK_ORB_SCALE, warmth: 0, ember: 0, rimGain: 1.1, rimSigma: 28, corona: 0, glowBehind: 1, width: 1 },
  resonance: { bright: 0.92, scale: 1, warmth: 0, ember: 0, rimGain: 1, rimSigma: 28, corona: 0, glowBehind: 1, width: 1 },
  offering: { bright: 1.05, scale: 1.1, warmth: 1, ember: 0, rimGain: 1, rimSigma: 28, corona: 0, glowBehind: 1, width: 1 },
  eclipse: { bright: 0.14, scale: 0.74, warmth: 0.6, ember: 1, rimGain: 0, rimSigma: 20, corona: 1, glowBehind: 0.45, width: 1 },
};

/** A heartbeat (lub-dub, about 55 per minute): 0..1. */
export function heartbeat(t: number): number {
  const p = t % 1.1;
  return Math.exp(-(((p - 0.08) / 0.07) ** 2)) + 0.6 * Math.exp(-(((p - 0.33) / 0.08) ** 2));
}
/** A stand-in for his voice when the speaker level is unknown: syllables at a talking pace. 0..1 */
export function syllables(t: number): number {
  return Math.min(1, Math.abs(Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1)) * (0.6 + 0.4 * Math.sin(t * 1.3)) * 1.3);
}

/** Drop items in place (no new array every frame). */
function keep<T>(a: T[], ok: (x: T) => boolean) {
  let j = 0;
  for (let i = 0; i < a.length; i++) if (ok(a[i])) a[j++] = a[i];
  a.length = j;
}
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const smooth01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

type Stitch = { born: number; from: V };

export class MiloMotion {
  t = 0;
  moment: Moment;
  private prev: Moment;
  private since = 0;
  private facing: 1 | -1 = 1;
  /** the line on screen when the moment changed, and how much of it still shows (a spring from 1 to 0) */
  private morphFrom: V[] | null = null;
  private morphW: Spring = { x: 0, v: 0 };
  private orbOff: Spring[] = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
  private omega = MORPH_OMEGA;
  private shown: V[] = [];
  private shownAlpha: number[] = Array(N).fill(1);
  private shownWidth = 1;
  private orbShown: V = v(0, 0);
  private params: Params;
  private ghost: { line: LineDraw; t0: number; dur: number } | null = null;
  private fadeIn = 1;
  // moving
  private dir: V = v(1, 0);
  private vel: V = v(0, 0);
  private lastOrigin: V | null = null;
  private trail: { x: number; y: number; t: number; a: number }[] = [];
  private orbAlphaShown = 1;
  private diving = false;
  private diveId = -1;
  private diveStart: V[] = [];
  private diveStartAlpha: number[] = [];
  private diveStartOrb: V = v(0, 0);
  // weave and ink
  private stitches: Stitch[] = [];
  private inkStitches: V[] = [];
  private level = 0;

  constructor(start: Moment = "rest") {
    this.moment = start;
    this.prev = start;
    this.params = { ...BASE[start] };
    const p = this.pose(start, 0, { moment: start, micLevel: 0, speechLevel: null, stepsDone: 0, stepsTotal: 0, origin: v(0, 0), reduced: false });
    this.shown = p.P.map((q) => v(q.x, q.y));
    this.orbShown = v(p.M.x, p.M.y);
  }

  /** The target pose of a moment (before springs), facing applied. */
  pose(m: Moment, ts: number, inp: MotionInput): Pose & { alpha?: number[]; orbAlpha?: number } {
    const flip = (p: Pose): Pose => (this.facing < 0 && MIRRORED.includes(m) ? { ...p, P: mirror(p.P), M: v(-p.M.x, p.M.y) } : p);
    switch (m) {
      case "rest":
        return flip(restPose(this.t, inp.reduced));
      case "sleep":
        return flip(sleepPose());
      case "listen":
        return flip(listenPose());
      case "think":
        return thinkPose(this.t, inp.reduced);
      case "resonance":
        return speakPose(this.t, this.level, inp.reduced);
      case "offering":
        return flip(offerPose());
      case "eclipse":
        return flip(eclipsePose());
      case "weave":
        return weavePose(this.t, inp.reduced);
      case "read": {
        const r = readPose(ts);
        const alpha = r.P.map((_, i) => (i >= r.k ? 1 : Math.exp(-((r.k - i) * 128) / (N * 24))));
        return { ...r, alpha, orbAlpha: r.fadeIn };
      }
      case "ink":
        return this.inkPose(ts, inp.reduced);
      case "dive":
        // (a move without a plan: he simply stays on his J; App.tsx always sends one)
        return flip(restPose(this.t, inp.reduced));
    }
  }

  private inkPose(ts: number, reduced: boolean): Pose & { alpha: number[] } {
    const p = reduced ? 1 : ease(ts / INK_DRAW);
    const edge = N / 40; // soft pen tip, in points
    const alpha = CHECK.map((_, i) => clamp01((p * (N - 1) + edge - i) / edge));
    let M: V;
    if (reduced || ts >= INK_SETTLE) M = CHECK_REST;
    else if (ts < INK_DRAW) M = v(CHECK_REST.x - CHECK_DROP_DIR.x * INK_HOVER, CHECK_REST.y - CHECK_DROP_DIR.y * INK_HOVER);
    else {
      // fall into the V, then one small bounce
      const tf = INK_LAND - INK_DRAW;
      const tt = ts - INK_DRAW;
      let h: number;
      if (tt < tf) h = INK_HOVER - 0.5 * GRAVITY * tt * tt;
      else {
        const b = tt - tf;
        const up = Math.sqrt(2 * GRAVITY * BOUNCE);
        h = Math.max(0, up * b - 0.5 * GRAVITY * b * b);
      }
      M = v(CHECK_REST.x - CHECK_DROP_DIR.x * h, CHECK_REST.y - CHECK_DROP_DIR.y * h);
    }
    return { P: CHECK, M, k: -1, lift: 0, alpha };
  }

  /** His J (facing the way he went), for the glide and the fade. */
  private restHere(reduced: boolean): Pose {
    const r = restPose(this.t, reduced);
    return this.facing < 0 ? { ...r, P: mirror(r.P), M: v(-r.M.x, r.M.y) } : r;
  }

  /** One frame of a move (the Dive, a short glide, or the reduced-motion fade), in the box's own coordinates. */
  private diveFrame(dv: { plan: DivePlan; elapsed: number }, inp: MotionInput): { P: V[]; alpha: number[]; M: V; orbAlpha: number; flare: number; ripple: Frame["ripple"]; glow: Sprite[] } {
    const p = dv.plan;
    const ph = phaseAt(p, dv.elapsed);
    const T = phaseEnds(p);
    const e = ph.e;
    const o = inp.origin;
    const ones = () => Array(N).fill(1) as number[];
    if (p.kind === "fade") {
      // reduced motion: what was there fades out, his J fades in at the new spot
      const out = e < T.dive;
      const a = out ? 1 - ease(ph.u) : ease(ph.u);
      const r = this.restHere(true);
      return { P: out ? this.diveStart : r.P, alpha: (out ? this.diveStartAlpha : ones()).map((x) => x * a), M: out ? this.diveStartOrb : r.M, orbAlpha: a, flare: 0, ripple: null, glow: [] };
    }
    if (p.kind === "glide") {
      // a short hop: his J leans into the move and straightens as he arrives
      const r = this.restHere(inp.reduced);
      const lean = 0.2 * this.facing * Math.sin(Math.PI * ph.u);
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const pv = r.P[0];
      const leaned = r.P.map((q) => v(pv.x + (q.x - pv.x) * c - (q.y - pv.y) * sn, pv.y + (q.x - pv.x) * sn + (q.y - pv.y) * c));
      const w = 1 - ease(Math.min(1, e / 0.15));
      const M = restOn(leaned, r.k, r.lift);
      return { P: blendCurves(this.diveStart, leaned, w), alpha: ones(), M: v(lerp(M.x, this.diveStartOrb.x, w), lerp(M.y, this.diveStartOrb.y, w)), orbAlpha: 1, flare: 0, ripple: null, glow: [] };
    }
    // ---- the Dive ----
    const surf = (q: V) => v(q.x, q.y + DIVE_Y);
    let d = v(p.to.x - p.lineFrom.x, p.to.y - p.lineFrom.y);
    const dl = Math.hypot(d.x, d.y);
    d = dl > 1e-6 ? v(d.x / dl, d.y / dl) : v(this.facing, 0);
    let n = v(d.y, -d.x); // the surface's up side
    if (n.y > 0 || (Math.abs(n.y) < 1e-9 && n.x > 0)) n = v(-n.x, -n.y);
    const A = v(surf(p.lineFrom).x - d.x * SURFACE_HALF, surf(p.lineFrom).y - d.y * SURFACE_HALF);
    const L = dl + 2 * SURFACE_HALF;
    const along = (q: V) => (q.x - A.x) * d.x + (q.y - A.y) * d.y;
    const sc = Math.max(0, Math.min(L, along(surf(o)))); // the crest rides under the box
    const u = ph.u;
    // the crest: rises as he goes under, carries him, swells as he comes up, then relaxes
    const amp = ph.phase === "dive" ? CREST * ease(u) : ph.phase === "travel" ? CREST : ph.phase === "surface" ? (CREST + 6 * Math.sin(Math.PI * u)) * (1 - ease(u)) : 0;
    // the drawn stretch of the surface: it stretches out as he dives, drains back from the start side at the end
    let lo = Math.max(0, sc - WINDOW);
    let hi = Math.min(L, sc + WINDOW);
    let cut = 1;
    if (ph.phase === "settle" || ph.phase === "dive") {
      const k = ph.phase === "dive" ? ease(u) : 0;
      lo = lerp(sc - SURFACE_HALF, lo, k);
      hi = lerp(sc + SURFACE_HALF, hi, k);
      cut = k;
    } else if (ph.phase === "drain") {
      const k = ease(u);
      lo = lerp(lo, Math.max(0, sc - SURFACE_HALF), k);
      hi = lerp(hi, Math.min(L, sc + SURFACE_HALF), k);
      cut = 1 - k;
    }
    const line: V[] = [];
    const alpha: number[] = [];
    for (let i = 0; i < N; i++) {
      const s = lo + ((hi - lo) * i) / (N - 1);
      const h = amp * Math.exp(-(((s - sc) / CREST_W) ** 2));
      line.push(v(A.x + d.x * s + n.x * h - o.x, A.y + d.y * s + n.y * h - o.y));
      // where the drawn stretch is a window on a longer line, it fades away instead of ending
      const fadeLo = lo > 0.5 ? smooth01((s - lo) / 40) : 1;
      const fadeHi = hi < L - 0.5 ? smooth01((hi - s) / 40) : 1;
      alpha.push(1 - cut * (1 - fadeLo * fadeHi));
    }
    const settleLine = flat(DIVE_Y, SURFACE_HALF);
    let P = line;
    if (ph.phase === "settle") P = blendCurves(this.diveStart, settleLine, 1 - ease(u));
    else if (ph.phase === "dive") P = blendCurves(settleLine, line, 1 - ease(u));
    const crest = v(A.x + d.x * sc + n.x * amp - o.x, A.y + d.y * sc + n.y * amp - o.y);
    // where he is (and how much of him shows above the surface)
    const shows = (h: number) => smooth01((h + 2) / REST_OFFSET);
    let M: V;
    let orbAlpha = 1;
    if (ph.phase === "settle") {
      const set = v(0, DIVE_Y - REST_OFFSET + 2.5 * Math.sin(Math.PI * u)); // a small dip, like taking a breath
      M = v(lerp(this.diveStartOrb.x, set.x, ease(u)), lerp(this.diveStartOrb.y, set.y, ease(u)));
    } else if (ph.phase === "dive") {
      const k = ease(u);
      const h = REST_OFFSET * (1 - k) - DEEP * k;
      const nx = lerp(0, n.x, k);
      const ny = lerp(-1, n.y, k);
      const nl = Math.hypot(nx, ny) || 1;
      M = v(lerp(0, crest.x, k) + (nx / nl) * h, lerp(DIVE_Y, crest.y, k) + (ny / nl) * h);
      orbAlpha = shows(h);
    } else if (ph.phase === "travel") {
      M = v(crest.x - n.x * DEEP, crest.y - n.y * DEEP);
      orbAlpha = 0;
    } else if (ph.phase === "surface") {
      // up through the line with a gentle overshoot
      const h = REST_OFFSET + (-DEEP - REST_OFFSET) * Math.exp(-5 * u) * Math.cos(1.6 * Math.PI * u);
      M = v(crest.x + n.x * h, crest.y + n.y * h);
      orbAlpha = shows(h);
    } else M = v(crest.x + n.x * REST_OFFSET, crest.y + n.y * REST_OFFSET);
    // the rim flares where he goes in and where he comes out; a small soft ring spreads along the surface
    const tIn = T.settle + 0.54 * p.dive;
    const tOut = T.travel + 0.1 * p.surface;
    const g = (x: number) => Math.exp(-((x / 0.07) ** 2));
    const flare = (p.dive > 0 ? 2.2 * g(e - tIn) : 0) + 2.2 * g(e - tOut);
    let ripple: Frame["ripple"] = null;
    const ring = (t: number, at: number) => (t >= 0 && t < 0.6 ? { s0: at, r: 55 * Math.pow(t / 0.6, 0.8), a: 0.9 * (1 - t / 0.6) ** 2 } : null);
    if (p.dive > 0) ripple = ring(e - tIn, along(surf(p.lineFrom)) - lo) ?? ripple;
    ripple = ring(e - tOut, sc - lo) ?? ripple;
    // his trail now: a soft glow under the crest
    const gl = ph.phase === "dive" ? ease(u) : ph.phase === "travel" ? 1 : ph.phase === "surface" ? 1 - ease(u) : 0;
    const glow: Sprite[] = gl > 0.01 ? [{ kind: "trail", x: crest.x - n.x * 3, y: crest.y - n.y * 3, r: 22, a: 0.2 * gl }, { kind: "trail", x: crest.x - n.x * 2 - d.x * 14, y: crest.y - n.y * 2 - d.y * 14, r: 18, a: 0.09 * gl }] : [];
    return { P, alpha, M, orbAlpha, flare, ripple, glow };
  }

  private enter(m: Moment, inp: MotionInput) {
    this.prev = this.moment;
    this.moment = m;
    this.since = this.t;
    const target = this.pose(m, 0, inp);
    if ((inp.reduced && !inp.dive) || m === "ink") {
      // reduced motion: a simple cross-fade (the Ink always draws itself fresh in one stroke)
      this.ghost = { line: { P: this.shown.map((p) => v(p.x, p.y)), alpha: this.shownAlpha.slice(), width: this.shownWidth }, t0: this.t, dur: inp.reduced ? CROSSFADE : 0.25 };
      this.morphFrom = null;
      this.morphW = { x: 0, v: 0 };
      if (inp.reduced) {
        this.fadeIn = 0;
        this.orbOff = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
      } else this.orbOff = [{ x: this.orbShown.x - target.M.x, v: this.orbOff[0].v }, { x: this.orbShown.y - target.M.y, v: this.orbOff[1].v }];
      if (m === "ink") this.inkStitches = this.prev === "weave" ? this.stitches.map((_, j) => stitchAt(j, Math.max(this.stitches.length, 1))) : [];
      return;
    }
    // morph: start from what is on screen now, spring to the new pose
    this.omega = MORPH_OMEGA;
    this.morphFrom = this.shown.map((p) => v(p.x, p.y));
    this.morphW = { x: 1, v: 0 };
    this.orbOff[0].x = this.orbShown.x - target.M.x;
    this.orbOff[1].x = this.orbShown.y - target.M.y;
  }

  /** Advance by dt seconds and return what to draw. */
  update(dt: number, inp: MotionInput): Frame {
    dt = Math.max(0, Math.min(dt, 0.1));
    this.t += dt;
    // voice level: quick to rise, slower to fall
    const want = inp.moment === "resonance" ? (inp.speechLevel ?? syllables(this.t)) : inp.moment === "listen" ? inp.micLevel : 0;
    this.level += (clamp01(want) - this.level) * (1 - Math.exp(-dt / (want > this.level ? 0.04 : 0.12)));
    this.track(dt, inp);
    const entered = inp.moment !== this.moment;
    if (entered) this.enter(inp.moment, inp);
    // a move in progress takes over the drawing until its line has drained back under him
    const dv = inp.dive && phaseAt(inp.dive.plan, inp.dive.elapsed).phase !== "done" ? inp.dive : null;
    if (dv) {
      if (!this.diving) {
        this.diving = true;
        this.diveStart = this.shown.map((p) => v(p.x, p.y));
        this.diveStartAlpha = this.shownAlpha.slice();
        this.diveStartOrb = v(this.orbShown.x, this.orbShown.y);
        this.morphFrom = null;
        this.orbOff = [{ x: 0, v: 0 }, { x: 0, v: 0 }];
        this.ghost = null;
        this.fadeIn = 1;
        this.trail = []; // from here his trail is the glow under the crest
      } else if (dv.plan.id !== this.diveId) {
        // retargeted mid-move: carry on from what is on screen, quickly and smoothly
        this.morphFrom = this.shown.map((p) => v(p.x, p.y));
        this.morphW = { x: 1, v: 0 };
        this.omega = RETARGET_OMEGA;
      } else if (entered) this.morphFrom = null; // the moment changed under a move: the move keeps drawing
      if (dv.plan.id !== this.diveId) {
        const dx = dv.plan.to.x - dv.plan.from.x;
        if (Math.abs(dx) > 4) this.facing = dx < 0 ? -1 : 1;
      }
      this.diveId = dv.plan.id;
    } else if (this.diving) {
      // the move is over: from the drained surface line into the moment's own pose (his J curls up under him)
      this.diving = false;
      this.morphFrom = this.shown.map((p) => v(p.x, p.y));
      this.morphW = { x: 1, v: 0 };
      this.omega = MORPH_OMEGA;
      const tg = this.pose(this.moment, this.t - this.since, inp);
      this.orbOff = [{ x: this.orbShown.x - tg.M.x, v: 0 }, { x: this.orbShown.y - tg.M.y, v: 0 }];
    }
    const ts = this.t - this.since;
    const m = this.moment;
    const tgt = this.pose(m, ts, inp);

    // springs settle the old shape away and the orb onto his new spot
    this.morphW = springStep(this.morphW, this.omega, dt);
    this.orbOff = [springStep(this.orbOff[0], ORB_OMEGA, dt), springStep(this.orbOff[1], ORB_OMEGA, dt)];
    if (this.morphFrom && this.morphW.x < 1e-4) this.morphFrom = null;
    const df = dv ? this.diveFrame(dv, inp) : null;
    const base = df ? df.P : tgt.P;
    const P = this.morphFrom ? blendCurves(this.morphFrom, base, this.morphW.x) : base;
    const orb = df ? df.M : v(tgt.M.x + this.orbOff[0].x, tgt.M.y + this.orbOff[1].x);

    // scalar looks ease toward the moment's own
    const k = 1 - Math.exp(-dt / 0.28);
    const B = BASE[m];
    const pr = this.params;
    for (const key of Object.keys(B) as (keyof Params)[]) pr[key] += (B[key] - pr[key]) * k;
    if (inp.reduced) this.fadeIn = Math.min(1, this.fadeIn + dt / CROSSFADE);
    else this.fadeIn = 1;

    const alpha = df ? df.alpha : (tgt.alpha ?? Array(N).fill(1)).map((a) => a * this.fadeIn);
    this.shown = P;
    this.shownAlpha = alpha;
    this.shownWidth = pr.width;
    this.orbShown = orb;

    // what changes with the moment, live
    const inW = clamp01(ts / 0.35);
    let bright = pr.bright;
    let scale = pr.scale;
    let rimGain = pr.rimGain;
    let rimSigma = pr.rimSigma;
    if (m === "listen") {
      rimGain += 1.6 * this.level * inW;
      rimSigma += 14 * this.level * inW;
    }
    if (m === "resonance") {
      bright += 0.55 * this.level * inW;
      scale += 0.12 * this.level * inW;
      rimGain += 0.5 * this.level * inW;
    }
    if (m === "offering") {
      const b = heartbeat(this.t) * inW * (inp.reduced ? 0.4 : 1);
      bright += 0.3 * b;
      scale += 0.05 * b;
    }
    if (m === "sleep") bright += 0.07 * Math.sin((2 * Math.PI * this.t) / 5.5); // breathing slowly
    if (df) rimGain += df.flare;

    // ripple: one ring along the line when he lands in the check
    let ripple: Frame["ripple"] = null;
    if (m === "ink") {
      const tr = ts - (inp.reduced ? 0 : INK_LAND);
      if (tr >= 0 && tr < RIPPLE_TIME) {
        const s = arcLengths(CHECK);
        ripple = { s0: s[CHECK_VERTEX_INDEX], r: 130 * Math.pow(tr / RIPPLE_TIME, 0.8), a: (inp.reduced ? 0.25 : 1.2) * (1 - tr / RIPPLE_TIME) ** 2 };
      }
    }

    // ghost (cross-fade out)
    let ghost: Frame["ghost"] = null;
    if (this.ghost) {
      const g = 1 - (this.t - this.ghost.t0) / this.ghost.dur;
      if (g <= 0) this.ghost = null;
      else ghost = { ...this.ghost.line, a: g };
    }

    if (df?.ripple) ripple = df.ripple;
    const sprites = this.sprites(m, ts, inp);
    if (df) sprites.push(...df.glow);
    if (m === "read") {
      const r = readPose(ts);
      // the content he passes over catches a faint warm light, like a passing lamp (above him, never on him)
      sprites.push({ kind: "reflect", x: orb.x, y: READ_Y - 40, r: 34, ry: 11, a: 0.2 * r.fadeIn * this.fadeIn });
    }

    const orbAlpha = df ? df.orbAlpha : (tgt.orbAlpha ?? 1) * (inp.reduced ? Math.max(0.15, this.fadeIn) : 1);
    // during a move his trail is the glow under the crest, not the path of his orb
    this.orbAlphaShown = df ? 0 : orbAlpha;
    return {
      moment: m,
      line: { P, alpha, width: pr.width },
      ghost,
      orb: { x: orb.x, y: orb.y, scale, bright, warmth: pr.warmth, ember: pr.ember, alpha: orbAlpha },
      rim: { gain: rimGain * (df ? 1 : (tgt.orbAlpha ?? 1)), sigma: rimSigma, corona: pr.corona },
      ripple,
      sprites,
      glowBehind: pr.glowBehind,
    };
  }

  /** World bookkeeping every frame: travel direction, the trail, stitches. */
  private track(dt: number, inp: MotionInput) {
    const o = inp.origin;
    // a jump (the box put somewhere new, not travelled) is not a move
    if (this.lastOrigin && dt > 0 && Math.hypot(o.x - this.lastOrigin.x, o.y - this.lastOrigin.y) < 150) {
      const raw = v((o.x - this.lastOrigin.x) / dt, (o.y - this.lastOrigin.y) / dt);
      const k = 1 - Math.exp(-dt / 0.08);
      this.vel = v(this.vel.x + (raw.x - this.vel.x) * k, this.vel.y + (raw.y - this.vel.y) * k);
      const sp = Math.hypot(this.vel.x, this.vel.y);
      if (sp > 20) {
        this.dir = v(this.vel.x / sp, this.vel.y / sp);
        if (Math.abs(this.dir.x) > 0.3) this.facing = this.dir.x < 0 ? -1 : 1;
      }
    }
    if (this.lastOrigin && Math.hypot(o.x - this.lastOrigin.x, o.y - this.lastOrigin.y) >= 150) this.trail = [];
    this.lastOrigin = v(o.x, o.y);
    // trail: where the orb has been in the world
    this.trail.push({ x: o.x + this.orbShown.x, y: o.y + this.orbShown.y, t: this.t, a: this.orbAlphaShown });
    keep(this.trail, (q) => this.t - q.t < TRAIL_KEEP);
    // stitches follow the job's finished steps
    const want = Math.max(0, Math.min(12, Math.floor(inp.stepsDone)));
    if (want < this.stitches.length) this.stitches = this.stitches.slice(0, want);
    while (this.stitches.length < want) this.stitches.push({ born: this.t, from: v(this.orbShown.x, this.orbShown.y) });
  }

  private sprites(m: Moment, ts: number, inp: MotionInput): Sprite[] {
    const out: Sprite[] = [];
    const o = inp.origin;
    // trail: soft gaussians along the recent path, only when he moves fast enough to leave one
    // the path is a smooth curve through where he has been (frames can be far apart on a fast move)
    let tr = this.trail;
    if (tr.length > 2) {
      const c = centripetal(tr.map((q) => v(q.x, q.y)), 4, tr.map((q) => q.t));
      const al = centripetal(tr.map((q) => v(q.x, q.y)), 4, tr.map((q) => q.a)).a;
      tr = c.P.map((p, i) => ({ x: p.x, y: p.y, t: c.a[i], a: al[i] }));
    }
    if (tr.length > 1) {
      let made = 0;
      const step = 2.5;
      for (let i = tr.length - 1; i > 0 && made < MAX_TRAIL; i--) {
        const a = tr[i];
        const b = tr[i - 1];
        const seg = Math.hypot(a.x - b.x, a.y - b.y);
        const sp = seg / Math.max(1e-3, a.t - b.t);
        const strength = clamp01((sp - 30) / 260) * (inp.reduced ? 0.4 : 1);
        if (strength <= 0 || Math.max(a.a, b.a) < 0.01) continue;
        const n = Math.max(1, Math.ceil(seg / step));
        for (let j = 0; j < n && made < MAX_TRAIL; j++, made++) {
          const f = j / n;
          const age = this.t - lerp(a.t, b.t, f);
          out.push({ kind: "trail", x: lerp(a.x, b.x, f) - o.x, y: lerp(a.y, b.y, f) - o.y, r: ORB_R * (1.4 - 0.7 * (age / TRAIL_KEEP)), a: 0.085 * strength * Math.exp(-age / 0.13) * clamp01(lerp(a.a, b.a, f)) });
        }
      }
    }
    if (m === "weave") {
      const count = Math.max(this.stitches.length, Math.min(12, inp.stepsTotal));
      this.stitches.forEach((s, j) => {
        const to = stitchAt(j, count);
        const f = ease((this.t - s.born) / STITCH_FLY);
        const flash = f >= 1 ? 1 + 1.4 * Math.exp(-(this.t - s.born - STITCH_FLY) / 0.25) : 0.8;
        out.push({ kind: "stitch", x: lerp(s.from.x, to.x, f), y: lerp(s.from.y, to.y, f) - 0.5, r: 2.3, a: flash });
      });
    }
    if (m === "ink" && this.inkStitches.length && ts < 0.8) {
      // the stitches flow together into the check, then become its light
      const s = arcLengths(CHECK);
      const tot = s[s.length - 1];
      const n = this.inkStitches.length;
      this.inkStitches.forEach((p, j) => {
        const f = ease(ts / 0.5);
        const want = (tot * (j + 0.5)) / n;
        let k = 0;
        while (k < N - 1 && s[k] < want) k++;
        out.push({ kind: "stitch", x: lerp(p.x, CHECK[k].x, f), y: lerp(p.y, CHECK[k].y, f), r: 2.3, a: 1.4 * (1 - ts / 0.8) });
      });
    }
    return out;
  }

  /** How many stitches are showing (for tests). */
  get stitchCount(): number {
    return this.stitches.length;
  }
}
