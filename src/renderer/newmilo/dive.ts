// "The Dive": how the new Milo moves to a new spot. He settles onto a short surface line, dives into it, travels
// under the surface as one smooth ripple crest, surfaces at the destination and the line drains back into his J.
// This file is the plan both sides share: App.tsx moves the Milo box along it (diveBoxAt), motion.ts draws it
// (phaseAt). Short hops glide instead; with reduced motion he fades out and in. Pure.
import { v, type V } from "./geometry";

export type DiveKind = "dive" | "glide" | "fade";
export type DivePlan = {
  id: number;
  kind: DiveKind;
  /** where the Milo box starts and ends (the same units as App.tsx's pos) */
  from: V;
  to: V;
  /** where the surface line starts: kept when a move is retargeted under the surface */
  lineFrom: V;
  /** seconds of this plan already done when it starts (a retarget before he went under) */
  skip: number;
  settle: number;
  dive: number;
  travel: number;
  surface: number;
  drain: number;
};
export type DivePhase = "settle" | "dive" | "travel" | "surface" | "drain" | "done";

/** Shorter than this, he glides instead of diving. */
export const DIVE_MIN = 40;
export const SETTLE = 0.2;
export const DIVE_DOWN = 0.2;
export const SURFACE = 0.25;
export const DRAIN = 0.3;
export const FADE = 0.15;
/** Travel time grows with the distance, capped so a long move stays snappy (the whole Dive: 1.2 to 1.6s). */
export const travelTime = (dist: number) => Math.max(0.3, Math.min(0.6, 0.25 + dist / 1600));

export const easeInOut = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** When each phase ends, counted from the plan's own start (including what `skip` says is done). */
export function phaseEnds(p: DivePlan) {
  const settle = p.settle;
  const dive = settle + p.dive;
  const travel = dive + p.travel;
  const surface = travel + p.surface;
  const drain = surface + p.drain;
  return { settle, dive, travel, surface, drain };
}
/** The whole move, from when App starts it (seconds). */
export const totalTime = (p: DivePlan) => phaseEnds(p).drain - p.skip;
/** When the box has arrived and he is back above the line: App's moveTo resolves here. */
export const moveTime = (p: DivePlan) => phaseEnds(p).surface - p.skip;

/** Which phase, and how far into it (0..1), `elapsed` seconds after the plan started. */
export function phaseAt(p: DivePlan, elapsed: number): { phase: DivePhase; u: number; e: number } {
  const e = elapsed + p.skip;
  const t = phaseEnds(p);
  const inside = (a: number, b: number) => (b > a ? Math.min(1, Math.max(0, (e - a) / (b - a))) : 1);
  if (e < t.settle) return { phase: "settle", u: inside(0, t.settle), e };
  if (e < t.dive) return { phase: "dive", u: inside(t.settle, t.dive), e };
  if (e < t.travel) return { phase: "travel", u: inside(t.dive, t.travel), e };
  if (e < t.surface) return { phase: "surface", u: inside(t.travel, t.surface), e };
  if (e < t.drain) return { phase: "drain", u: inside(t.surface, t.drain), e };
  return { phase: "done", u: 1, e };
}

/** He is under the surface (hidden) at this moment of the plan. */
export function isUnder(p: DivePlan, elapsed: number): boolean {
  if (p.kind !== "dive") return false;
  const ph = phaseAt(p, elapsed);
  return (ph.phase === "dive" && ph.u >= 0.6) || ph.phase === "travel" || (ph.phase === "surface" && ph.u < 0.06);
}

/** The plan for a move from `from` to `to`. `prev` is the move still running, if any: a retarget under the
 *  surface keeps him under (the crest just turns toward the new spot), a retarget before he went under
 *  carries on from where it was, anything later starts fresh. */
export function divePlan(from: V, to: V, opts: { id: number; reduced?: boolean; prev?: { plan: DivePlan; elapsed: number } | null }): DivePlan {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const base = { id: opts.id, from: v(from.x, from.y), to: v(to.x, to.y), lineFrom: v(from.x, from.y), skip: 0 };
  if (opts.reduced) return { ...base, kind: "fade", settle: 0, dive: FADE, travel: 0, surface: FADE, drain: 0 };
  const prev = opts.prev && opts.prev.plan.kind === "dive" ? opts.prev : null;
  if (prev && isUnder(prev.plan, prev.elapsed))
    return { ...base, kind: "dive", lineFrom: v(prev.plan.lineFrom.x, prev.plan.lineFrom.y), settle: 0, dive: 0, travel: travelTime(dist), surface: SURFACE, drain: DRAIN };
  if (prev) {
    const ph = phaseAt(prev.plan, prev.elapsed);
    if (ph.phase === "settle" || ph.phase === "dive") return { ...base, kind: "dive", skip: ph.e, settle: SETTLE, dive: DIVE_DOWN, travel: travelTime(dist), surface: SURFACE, drain: DRAIN };
  }
  if (dist < DIVE_MIN) return { ...base, kind: "glide", settle: 0, dive: 0, travel: Math.max(0.15, Math.min(0.32, 0.12 + dist / 160)), surface: 0, drain: 0 };
  return { ...base, kind: "dive", settle: SETTLE, dive: DIVE_DOWN, travel: travelTime(dist), surface: SURFACE, drain: DRAIN };
}

/** Where the Milo box is `elapsed` seconds into the plan: still while he settles and dives, carried along with
 *  the crest, then still while he surfaces. A fade jumps at its midpoint. */
export function diveBoxAt(p: DivePlan, elapsed: number): V {
  const e = elapsed + p.skip;
  const t = phaseEnds(p);
  if (p.kind === "fade") return e < t.dive ? p.from : p.to;
  const k = p.travel > 0 ? easeInOut((e - t.dive) / p.travel) : e >= t.dive ? 1 : 0;
  return v(p.from.x + (p.to.x - p.from.x) * k, p.from.y + (p.to.y - p.from.y) * k);
}
