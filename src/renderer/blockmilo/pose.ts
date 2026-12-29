// Milo's body as numbers: the black block with purple eyes and one missing corner (approved by Jake, Dec 25 2026).
// `BlockMotion` turns the app's moments (newmilo/moments.ts, the same ones the light look uses) into one pose per
// frame: sit, tilt, eyes, arms, steps, the light in his corner. Both bodies (figure.ts in 3D, flat.ts in 2D) only
// draw a pose, so they can never act differently. Pure: no DOM, no WebGL, no clock of its own.
import type { Moment } from "../newmilo/moments";

export type BlockPose = {
  /** 0 standing, 1 sitting with his legs out */
  sit: number;
  /** turn, radians: 0 faces you, negative shows his lit corner, PI/2 faces right */
  yaw: number;
  nod: number;
  roll: number;
  /** body height, 1 = normal (squash and stretch) */
  sq: number;
  /** feet off the ground, in body units */
  hop: number;
  /** walk cycle: phase and how strongly he steps (0..1) */
  step: number;
  walk: number;
  sway: number;
  bob: number;
  /** holding a page out in front (0..1) */
  hold: number;
  /** one arm up: he needs your OK (0..1) */
  raise: number;
  /** typing: how far each hand is down (0..1) */
  typeL: number;
  typeR: number;
  eyeL: number;
  eyeR: number;
  lookX: number;
  lookY: number;
  /** the light in the missing corner, 0 off .. about 1.4 */
  glow: number;
};

export type BlockInput = {
  moment: Moment;
  /** the student's voice, 0..1 */
  micLevel?: number;
  /** his own voice, 0..1, or null when he isn't talking */
  speechLevel?: number | null;
  /** job progress, 0..1: his corner fills with light as steps finish */
  progress?: number;
  /** where to look, -1..1 each way; null = he looks around by himself */
  look?: { x: number; y: number } | null;
  /** walking: -1 left, 1 right, 0 no */
  walk?: number;
  /** a leap in progress: 0..1 through the air, and which way */
  leap?: { phase: "crouch" | "air" | "land"; u: number; dir: number; height: number } | null;
  /** he has something in his hands */
  carry?: boolean;
  /** his panel is open: at rest he gets up and pays attention */
  attend?: boolean;
  /** still pictures only (reduced motion) */
  reduced?: boolean;
};

type Goal = { sit: number; yaw: number; nod: number; roll: number; sq: number; open: number; glow: number; raise: number; type: number };
const STAND: Goal = { sit: 0, yaw: -0.34, nod: 0, roll: 0, sq: 1, open: 0.8, glow: 0.5, raise: 0, type: 0 };

/** What each moment looks like once he has settled into it. Every moment has its own picture. (pure) */
export const GOALS: Record<Moment, Goal> = {
  rest: { ...STAND, sit: 1, open: 0.46, glow: 0.3, nod: 0.03 },
  sleep: { ...STAND, sit: 1, open: 0.07, glow: 0.07, nod: 0.13, sq: 0.95 },
  listen: { ...STAND, yaw: -0.18, roll: 0.09, open: 1.18, glow: 0.8, sq: 1.02, nod: 0.03 },
  think: { ...STAND, yaw: -0.42, roll: -0.05, open: 0.74, glow: 0.55, nod: -0.05 },
  dive: { ...STAND, open: 0.95, glow: 0.7 },
  weave: { ...STAND, yaw: -0.22, open: 0.6, glow: 0.25, nod: 0.1, type: 1 },
  read: { ...STAND, yaw: -0.12, open: 0.9, glow: 0.5, nod: 0.05, sq: 1.01 },
  ink: { ...STAND, yaw: -0.2, open: 0.3, glow: 1.15, sq: 1.01 },
  resonance: { ...STAND, yaw: -0.2, open: 0.86, glow: 0.55 },
  offering: { ...STAND, yaw: -0.1, open: 1.06, glow: 0.85, raise: 1, nod: 0.04 },
  eclipse: { ...STAND, sit: 1, open: 0.36, glow: 0, nod: 0.06 },
};

/** At rest with his panel open: up on his feet, eyes wide, his light on. */
const ATTEND: Goal = { ...STAND, yaw: -0.2, open: 1.04, glow: 0.8, sq: 1.01 };

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** A moment that can draw at a lower frame rate once he has settled. */
export const isCalm = (m: Moment) => m === "rest" || m === "sleep" || m === "eclipse";

type SpringKey = "sit" | "yaw" | "nod" | "roll" | "sq" | "open" | "glow" | "raise" | "type" | "walk" | "hold" | "lookX" | "lookY";
/** stiffness and damping per part: heavy body, quick eyes */
const FEEL: Record<SpringKey, [number, number]> = {
  sit: [80, 14],
  yaw: [70, 14],
  nod: [70, 13],
  roll: [80, 11],
  sq: [200, 12],
  open: [170, 23],
  glow: [60, 13],
  raise: [90, 13],
  type: [90, 15],
  walk: [130, 21],
  hold: [130, 16],
  lookX: [150, 20],
  lookY: [150, 20],
};
const KEYS = Object.keys(FEEL) as SpringKey[];
const SUB = 1 / 120;

export class BlockMotion {
  private at: Record<SpringKey, number>;
  private vel: Record<SpringKey, number>;
  private t = 0;
  private stepAt = 0;
  private hopY = 0;
  private hopV = 0;
  private blinkIn = 1.6;
  private blinkT = 0;
  private gazeIn = 0.8;
  private gaze = { x: 0, y: 0 };
  private last: Moment;
  private rnd: () => number;

  constructor(first: Moment = "rest", rnd: () => number = Math.random) {
    this.last = first;
    this.rnd = rnd;
    const g = GOALS[first];
    this.at = { sit: g.sit, yaw: g.yaw, nod: g.nod, roll: g.roll, sq: g.sq, open: g.open, glow: g.glow, raise: g.raise, type: g.type, walk: 0, hold: 0, lookX: 0, lookY: 0 };
    this.vel = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<SpringKey, number>;
  }

  /** A small jump on the spot (a click, good news). */
  hop(v = 3) {
    if (this.hopY > 0) return;
    this.hopV = v;
    this.vel.sq -= 1.4;
  }

  update(dtIn: number, i: BlockInput): BlockPose {
    const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.1);
    const g = i.attend && i.moment === "rest" ? ATTEND : GOALS[i.moment];
    const still = !!i.reduced;
    if (i.moment !== this.last) {
      if (i.moment === "ink" && !still) this.hop(3);
      this.last = i.moment;
    }
    this.t += dt;
    const t = still ? 0 : this.t;
    const walking = i.walk ?? 0;
    const leap = still ? null : (i.leap ?? null);

    // where his eyes go
    let look = i.look ?? null;
    if (!look) {
      if (i.moment === "think") look = { x: Math.sin(t * 0.9) * 0.6, y: 0.8 };
      else if (i.moment === "read") look = { x: ((t * 0.55) % 1) * 1.7 - 0.85, y: -0.15 };
      else if (i.moment === "weave") look = { x: Math.sin(t * 2.2) * 0.35, y: -0.75 };
      else if (i.moment === "sleep" || still) look = { x: 0, y: 0 };
      else {
        if ((this.gazeIn -= dt) <= 0) {
          this.gazeIn = 1.4 + this.rnd() * 2.8;
          this.gaze = this.rnd() < 0.45 ? { x: 0, y: 0 } : { x: this.rnd() * 1.7 - 0.85, y: this.rnd() * 0.5 - 0.2 };
        }
        look = this.gaze;
      }
    }

    // the light in his corner says how it is going
    const mic = clamp(i.micLevel ?? 0, 0, 1);
    const voice = clamp(i.speechLevel ?? 0, 0, 1);
    let glow = g.glow;
    if (i.moment === "weave") glow += clamp(i.progress ?? 0, 0, 1) * 0.95;
    if (i.moment === "listen") glow += mic * 0.5;
    if (i.moment === "resonance") glow += voice * 0.6;
    if (i.moment === "think") glow += Math.sin(t * 3.1) * 0.22;
    if (i.moment === "offering") glow += Math.sin(t * 3.6) * 0.18;

    const goal: Record<SpringKey, number> = {
      sit: walking || leap ? 0 : g.sit,
      yaw: walking ? walking * 1.12 : leap ? leap.dir * (leap.phase === "land" ? 0.35 : 0.85) : g.yaw + clamp(look.x, -1, 1) * 0.16 * (i.look ? 1.5 : 1),
      nod: g.nod - clamp(look.y, -1, 1) * 0.05 + (leap?.phase === "air" ? 0.1 : 0),
      roll: g.roll,
      sq: g.sq + (leap ? (leap.phase === "crouch" ? -0.2 : leap.phase === "air" ? 0.08 : -0.12) : 0) + voice * 0.035,
      open: (walking || leap ? 0.9 : g.open) + mic * (i.moment === "listen" ? 0.12 : 0),
      glow,
      raise: g.raise,
      type: g.type,
      walk: walking ? 1 : 0,
      hold: i.carry ? 1 : 0,
      lookX: walking ? 0.3 * walking : look.x,
      lookY: look.y,
    };
    if (still) {
      for (const k of KEYS) {
        this.at[k] = goal[k];
        this.vel[k] = 0;
      }
    } else {
      // small fixed steps: the same motion at 30 and 120 frames a second, and a long hitch can't blow it up
      for (let left = dt; left > 1e-6; left -= SUB) {
        const h = Math.min(SUB, left);
        for (const k of KEYS) {
          const [stiff, damp] = FEEL[k];
          this.vel[k] += ((goal[k] - this.at[k]) * stiff - this.vel[k] * damp) * h;
          this.at[k] += this.vel[k] * h;
        }
        this.hopV -= 13 * h;
        this.hopY += this.hopV * h;
        if (this.hopY <= 0) {
          if (this.hopV < -1) this.vel.sq = -1.5; // he lands with weight
          this.hopY = 0;
          this.hopV = 0;
        }
      }
    }
    const a = this.at;
    this.stepAt += dt * 13 * a.walk;

    // blinks: a pair now and then
    if ((this.blinkIn -= dt) <= 0) {
      this.blinkT = 0.17;
      this.blinkIn = this.rnd() < 0.2 ? 0.3 : 2.4 + this.rnd() * 3.4;
    }
    this.blinkT = Math.max(0, this.blinkT - dt);
    const lids = still || i.moment === "sleep" ? 1 : 1 - Math.sin((this.blinkT / 0.17) * Math.PI) * 0.95;

    const calm = isCalm(i.moment);
    const breath = still ? 0 : Math.sin(t * (calm ? 1.05 : 1.8)) * (calm ? 0.014 : 0.007);
    const tap = still ? 0 : t * 11;
    const walk = clamp(a.walk, 0, 1);
    const air = leap?.phase === "air" ? 4 * leap.u * (1 - leap.u) * leap.height : 0;
    const open = clamp(a.open, 0.05, 1.35);
    return {
      sit: clamp(a.sit, 0, 1),
      yaw: a.yaw,
      nod: a.nod,
      roll: a.roll + Math.sin(this.stepAt) * 0.05 * walk,
      sq: clamp(a.sq + breath, 0.6, 1.3),
      hop: this.hopY + air,
      step: this.stepAt,
      walk,
      sway: Math.sin(this.stepAt) * 0.05 * walk,
      bob: Math.abs(Math.sin(this.stepAt)) * 0.07 * walk,
      hold: clamp(a.hold, 0, 1),
      raise: clamp(a.raise, 0, 1.15),
      typeL: clamp(a.type, 0, 1) * (0.5 + 0.5 * Math.sin(tap)),
      typeR: clamp(a.type, 0, 1) * (0.5 + 0.5 * Math.sin(tap + 2.4)),
      eyeL: Math.max(0.05, open * lids),
      eyeR: Math.max(0.05, open * 0.78 * lids), // one lid a little lower: always slightly unimpressed
      lookX: clamp(a.lookX, -1.2, 1.2),
      lookY: clamp(a.lookY, -1.2, 1.2),
      glow: clamp(a.glow, 0, 1.6),
    };
  }
}
