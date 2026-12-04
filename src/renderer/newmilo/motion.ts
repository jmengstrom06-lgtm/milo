// The new Milo's motion: turns a moment plus live signals into one frame to draw (the line's N points, how
// visible each one is, the orb, the rim light, the trail, dust, stitches and ripples). Shapes morph with
// critically damped springs; with reduced motion they cross-fade instead. Pure (no DOM, no WebGL), so the
// tests can step it frame by frame.
import {
  arcLengths,
  blendCurves,
  centripetal,
  fair,
  CHECK,
  CHECK_DROP_DIR,
  CHECK_REST,
  CHECK_VERTEX_INDEX,
  eclipsePose,
  INK_ORB_SCALE,
  listenPose,
  mirror,
  N,
  offerPose,
  ORB_R,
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
  /** where the Milo box is on screen (CSS px): the Signature's ink and the trail stay put in the world */
  origin: V;
  reduced: boolean;
};

export type Sprite = { x: number; y: number; r: number; ry?: number; a: number; kind: "trail" | "dust" | "stitch" | "reflect" };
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
const SIG_OMEGA = 12; // into the pen stroke (moves are quick)
export const FLOURISH = 0.42;
const FLOURISH_R = 11;
const BEHIND = 95; // px of written line kept behind him
const AHEAD = 16; // px written just ahead of him
const INK_AGE = 0.32; // written line fades behind him
const DUST_AFTER = 0.16;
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
const MAX_DUST = 420;
const STITCH_FLY = 0.45;
const MIRRORED: Moment[] = ["rest", "sleep", "listen", "offering", "eclipse"];

type Params = { bright: number; scale: number; warmth: number; ember: number; rimGain: number; rimSigma: number; corona: number; glowBehind: number; width: number };
const BASE: Record<Moment, Params> = {
  rest: { bright: 1, scale: 1, warmth: 0, ember: 0, rimGain: 1, rimSigma: 26, corona: 0, glowBehind: 1, width: 1 },
  sleep: { bright: 0.34, scale: 0.84, warmth: 0.1, ember: 0, rimGain: 0.35, rimSigma: 20, corona: 0, glowBehind: 0.6, width: 1 },
  listen: { bright: 1.28, scale: 1.08, warmth: 0, ember: 0, rimGain: 1.1, rimSigma: 28, corona: 0, glowBehind: 1, width: 1 },
  think: { bright: 0.88, scale: 0.96, warmth: 0, ember: 0, rimGain: 0.95, rimSigma: 30, corona: 0, glowBehind: 1, width: 1 },
  signature: { bright: 1.1, scale: 1, warmth: 0, ember: 0, rimGain: 1.15, rimSigma: 30, corona: 0, glowBehind: 0.8, width: 0.85 },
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

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

/** Resample a polyline and a value carried along it to n points by arc length. */
export function resampleWith(raw: V[], vals: number[], n = N): { P: V[]; a: number[] } {
  if (raw.length < 2) return { P: Array.from({ length: n }, () => v(raw[0]?.x ?? 0, raw[0]?.y ?? 0)), a: Array(n).fill(vals[0] ?? 0) };
  const L = arcLengths(raw);
  const tot = L[L.length - 1];
  const P: V[] = [];
  const a: number[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = (tot * i) / (n - 1);
    while (j < L.length - 2 && L[j + 1] < d) j++;
    const f = clamp01((d - L[j]) / (L[j + 1] - L[j] || 1));
    P.push(v(lerp(raw[j].x, raw[j + 1].x, f), lerp(raw[j].y, raw[j + 1].y, f)));
    a.push(lerp(vals[j], vals[j + 1], f));
  }
  return { P, a };
}

type Ink = { x: number; y: number; t: number; dusted: boolean };
type Dust = { x: number; y: number; vx: number; vy: number; born: number; life: number; r: number };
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
  // signature
  private ink: Ink[] = [];
  private dir: V = v(1, 0);
  private vel: V = v(0, 0);
  private lastOrigin: V | null = null;
  private dust: Dust[] = [];
  private trail: { x: number; y: number; t: number }[] = [];
  // weave and ink
  private stitches: Stitch[] = [];
  private inkStitches: V[] = [];
  private level = 0;
  private rand = mulberry(7);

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
      case "signature":
        return this.signaturePose(ts, inp);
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

  /** Where the orb is during the Signature (with the loop flourish), and "up" relative to his travel. */
  /** (`pen`: where the pen touches the line. The loop is the orb's flourish only: the line he writes is his
   *  travel, so it is one smooth stroke with no cusp where the loop and the travel would cancel.) */
  private sigOrb(ts: number, reduced: boolean): { M: V; u: V; lift: number; pen: V } {
    const d = this.dir;
    // "up" relative to the way he travels, always toward the top of the screen
    let u = v(d.y, -d.x);
    if (u.y > 0 || (Math.abs(u.y) < 1e-6 && u.x > 0)) u = v(-u.x, -u.y);
    let off = v(0, 0);
    let lift = 0;
    if (!reduced && ts < FLOURISH) {
      const th = 2 * Math.PI * ease(ts / FLOURISH);
      off = v(d.x * FLOURISH_R * Math.sin(th) + u.x * FLOURISH_R * (1 - Math.cos(th)), d.y * FLOURISH_R * Math.sin(th) + u.y * FLOURISH_R * (1 - Math.cos(th)));
      lift = 5 * Math.sin((Math.PI * ts) / FLOURISH);
    }
    return { M: v(off.x, 4 + off.y - lift), u, lift, pen: v(-u.x * REST_OFFSET, 4 - lift - u.y * REST_OFFSET) };
  }

  private signaturePose(ts: number, inp: MotionInput): Pose & { alpha: number[] } {
    const d = this.dir;
    const { M, lift, pen: tip } = this.sigOrb(ts, inp.reduced);
    // the line: what he has written behind him (in the world, so it stays put as he travels), then a little ahead
    const o = inp.origin;
    const raw: V[] = [];
    const vals: number[] = [];
    let len = 0;
    let last = tip;
    for (let i = this.ink.length - 1; i >= 0 && len < BEHIND; i--) {
      const q = v(this.ink[i].x - o.x, this.ink[i].y - o.y);
      len += Math.hypot(q.x - last.x, q.y - last.y);
      last = q;
      raw.unshift(q);
      vals.unshift(Math.exp(-(this.t - this.ink[i].t) / INK_AGE) * clamp01((BEHIND - len) / 30));
    }
    raw.push(tip);
    vals.push(1);
    // a pen line is smooth: take the frame-to-frame wobble out of what was laid down
    for (let pass = 0; pass < 3; pass++)
      for (let i = 1; i < raw.length - 1; i++) raw[i] = v((raw[i - 1].x + 2 * raw[i].x + raw[i + 1].x) / 4, (raw[i - 1].y + 2 * raw[i].y + raw[i + 1].y) / 4);
    // just ahead of him: the pen leaves the tip the way the ink was already going and eases round to his
    // heading, so the stroke never turns a corner where old ink meets new
    const before = raw.length > 1 ? raw[raw.length - 2] : null;
    const bl = before ? Math.hypot(tip.x - before.x, tip.y - before.y) : 0;
    const t0 = before && bl > 0.3 ? v((tip.x - before.x) / bl, (tip.y - before.y) / bl) : d;
    let pen = v(tip.x, tip.y);
    for (let s = 1; s <= AHEAD; s += 1) {
      const f = smooth01(s / AHEAD);
      let hx = t0.x + (d.x - t0.x) * f;
      let hy = t0.y + (d.y - t0.y) * f;
      const hl = Math.hypot(hx, hy);
      if (hl < 1e-3) (hx = d.x), (hy = d.y);
      else (hx /= hl), (hy /= hl);
      pen = v(pen.x + hx, pen.y + hy);
      raw.push(pen);
      vals.push(1 - 0.75 * (s / AHEAD) ** 2);
    }
    // one flowing stroke through it all: a centripetal curve, evenly resampled, then faired
    const c = centripetal(raw, 8, vals);
    const r = resampleWith(c.P, c.a);
    return { P: fair(r.P, 30), M, k: -1, lift, alpha: r.a };
  }

  private enter(m: Moment, inp: MotionInput) {
    this.prev = this.moment;
    this.moment = m;
    this.since = this.t;
    if (m === "signature") {
      this.ink = [];
      this.lastOrigin = null;
    }
    const target = this.pose(m, 0, inp);
    if (inp.reduced || m === "ink") {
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
    this.omega = m === "signature" ? SIG_OMEGA : MORPH_OMEGA;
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
    if (inp.moment !== this.moment) this.enter(inp.moment, inp);
    const ts = this.t - this.since;
    const m = this.moment;
    const tgt = this.pose(m, ts, inp);

    // springs settle the old shape away and the orb onto his new spot
    this.morphW = springStep(this.morphW, this.omega, dt);
    this.orbOff = [springStep(this.orbOff[0], ORB_OMEGA, dt), springStep(this.orbOff[1], ORB_OMEGA, dt)];
    if (this.morphFrom && this.morphW.x < 1e-4) this.morphFrom = null;
    const P = this.morphFrom ? blendCurves(this.morphFrom, tgt.P, this.morphW.x) : tgt.P;
    const orb = v(tgt.M.x + this.orbOff[0].x, tgt.M.y + this.orbOff[1].x);

    // scalar looks ease toward the moment's own
    const k = 1 - Math.exp(-dt / 0.28);
    const B = BASE[m];
    const pr = this.params;
    for (const key of Object.keys(B) as (keyof Params)[]) pr[key] += (B[key] - pr[key]) * k;
    if (inp.reduced) this.fadeIn = Math.min(1, this.fadeIn + dt / CROSSFADE);
    else this.fadeIn = 1;

    const alpha = (tgt.alpha ?? Array(N).fill(1)).map((a) => a * this.fadeIn);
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

    const sprites = this.sprites(m, ts, inp);
    if (m === "read") {
      const r = readPose(ts);
      // the content he passes over catches a faint warm light, like a passing lamp (above him, never on him)
      sprites.push({ kind: "reflect", x: orb.x, y: READ_Y - 40, r: 34, ry: 11, a: 0.2 * r.fadeIn * this.fadeIn });
    }

    return {
      moment: m,
      line: { P, alpha, width: pr.width },
      ghost,
      orb: { x: orb.x, y: orb.y, scale, bright, warmth: pr.warmth, ember: pr.ember, alpha: (tgt.orbAlpha ?? 1) * (inp.reduced ? Math.max(0.15, this.fadeIn) : 1) },
      rim: { gain: rimGain, sigma: rimSigma, corona: pr.corona },
      ripple,
      sprites,
      glowBehind: pr.glowBehind,
    };
  }

  /** World bookkeeping every frame: travel direction, the written ink, dust, the trail, stitches. */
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
    if (this.lastOrigin && Math.hypot(o.x - this.lastOrigin.x, o.y - this.lastOrigin.y) >= 150) {
      this.trail = [];
      this.ink = [];
    }
    this.lastOrigin = v(o.x, o.y);
    // the pen: while he travels, his ink is laid down in the world
    if (this.moment === "signature") {
      const ts = this.t - this.since;
      const { pen } = this.sigOrb(ts, inp.reduced);
      const w = v(o.x + pen.x, o.y + pen.y);
      const last = this.ink[this.ink.length - 1];
      if (!last || Math.hypot(w.x - last.x, w.y - last.y) > 0.75) this.ink.push({ x: w.x, y: w.y, t: this.t, dusted: false });
    }
    // the line behind him dissolves into soft light dust
    this.ink.forEach((q, i) => {
      if (q.dusted || this.t - q.t <= DUST_AFTER) return;
      q.dusted = true;
      if (inp.reduced) return;
      // a soft haze, not beads: faint, wide motes laid evenly along the stretch since the last bit (however far
      // he went in one frame), scattered a little along and across it
      const p = this.ink[i - 1] ?? q;
      const seg = Math.hypot(q.x - p.x, q.y - p.y);
      const n = Math.min(16, Math.max(2, Math.ceil(seg)));
      for (let k = 0; k < n && this.dust.length < MAX_DUST; k++) {
        const f = (k + this.rand()) / n;
        this.dust.push({ x: lerp(p.x, q.x, f) + (this.rand() - 0.5) * 8, y: lerp(p.y, q.y, f) + (this.rand() - 0.5) * 5, vx: (this.rand() - 0.5) * 14, vy: -3 - this.rand() * 12, born: this.t - this.rand() * 0.15, life: 0.45 + this.rand() * 0.55, r: 4 + this.rand() * 4 });
      }
    });
    keep(this.ink, (q) => this.t - q.t < 1.2);
    keep(this.dust, (p) => this.t - p.born < p.life);
    for (const p of this.dust) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy *= Math.exp(-dt * 1.5);
    }
    // trail: where the orb has been in the world
    this.trail.push({ x: o.x + this.orbShown.x, y: o.y + this.orbShown.y, t: this.t });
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
      tr = c.P.map((p, i) => ({ x: p.x, y: p.y, t: c.a[i] }));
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
        if (strength <= 0) continue;
        const n = Math.max(1, Math.ceil(seg / step));
        for (let j = 0; j < n && made < MAX_TRAIL; j++, made++) {
          const f = j / n;
          const age = this.t - lerp(a.t, b.t, f);
          out.push({ kind: "trail", x: lerp(a.x, b.x, f) - o.x, y: lerp(a.y, b.y, f) - o.y, r: ORB_R * (1.4 - 0.7 * (age / TRAIL_KEEP)), a: 0.085 * strength * Math.exp(-age / 0.13) });
        }
      }
    }
    for (const p of this.dust) {
      const f = (this.t - p.born) / p.life;
      out.push({ kind: "dust", x: p.x - o.x, y: p.y - o.y, r: p.r * (1 + 0.8 * f), a: 0.032 * Math.sin(Math.PI * Math.min(1, f * 1.4 + 0.15)) * (1 - f) });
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
