// The new Milo's shapes. Milo is the light (an orb); the line is his body and mood. Every pose of the line is
// N points (same count, so any pose can morph into any other point by point). Units are CSS pixels with the
// origin at the centre of the overlay's Milo box (120 x 140), y pointing down. Pure: no DOM, no WebGL.
// Shapes come from the stills Jake approved (milo-render/render.html, sheet.html) and the motion lab.

export type V = { x: number; y: number };
export const v = (x: number, y: number): V => ({ x, y });

/** Points in every pose of the line. Odd, so there is an exact middle point (Thinking keeps him there). */
export const N = 129;
/** The orb's core radius (its glow reaches about 6x this, softly). */
export const ORB_R = 9;
/** Half the line's thickness at its thickest (the middle). */
export const LINE_HALF = 2.9;
/** Orb centre to the line's centre when he rests on it: core + line + a hair of air. */
export const REST_OFFSET = ORB_R + LINE_HALF + 1.4;

/** The line is thick in the middle and fine at the ends (0..1 of LINE_HALF). */
export function taper(i: number, n = N): number {
  const s = i / (n - 1);
  return 0.12 + 0.88 * Math.pow(Math.sin(Math.PI * s), 0.5);
}

/** Even spacing by arc length: n points along a polyline. */
export function resample(raw: V[], n = N): V[] {
  if (raw.length < 2) return Array.from({ length: n }, () => v(raw[0]?.x ?? 0, raw[0]?.y ?? 0));
  const L = [0];
  for (let i = 1; i < raw.length; i++) L.push(L[i - 1] + Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y));
  const tot = L[L.length - 1];
  const out: V[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = (tot * i) / (n - 1);
    while (j < L.length - 2 && L[j + 1] < d) j++;
    const seg = L[j + 1] - L[j] || 1;
    const f = Math.min(1, Math.max(0, (d - L[j]) / seg));
    out.push(v(raw[j].x + (raw[j + 1].x - raw[j].x) * f, raw[j].y + (raw[j + 1].y - raw[j].y) * f));
  }
  return out;
}

/** A smooth curve through control points (Catmull-Rom), resampled to n points. */
export function spline(cp: V[], n = N): V[] {
  const raw: V[] = [];
  const p = [cp[0], ...cp, cp[cp.length - 1]];
  const f = (a: number, b: number, c: number, d: number, t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  };
  for (let i = 1; i < p.length - 2; i++)
    for (let s = 0; s < 40; s++) {
      const t = s / 40;
      raw.push(v(f(p[i - 1].x, p[i].x, p[i + 1].x, p[i + 2].x, t), f(p[i - 1].y, p[i].y, p[i + 1].y, p[i + 2].y, t)));
    }
  raw.push(cp[cp.length - 1]);
  return resample(raw, n);
}

/** Straight segments through the points, resampled to n points. */
export function poly(cp: V[], n = N): V[] {
  const raw: V[] = [];
  for (let i = 0; i < cp.length - 1; i++) for (let s = 0; s < 60; s++) raw.push(v(cp[i].x + ((cp[i + 1].x - cp[i].x) * s) / 60, cp[i].y + ((cp[i + 1].y - cp[i].y) * s) / 60));
  raw.push(cp[cp.length - 1]);
  return resample(raw, n);
}

/** The line's normal at point i, always on the same side (left of travel): used to build the ribbon. */
export function normalAt(P: V[], i: number): V {
  const a = P[Math.max(i - 1, 0)];
  const b = P[Math.min(i + 1, P.length - 1)];
  let tx = b.x - a.x;
  let ty = b.y - a.y;
  const l = Math.hypot(tx, ty) || 1;
  tx /= l;
  ty /= l;
  return v(-ty, tx);
}

/** The normal that faces up (the side Milo sits on, and the side the rim light is on). */
export function upNormal(P: V[], i: number): V {
  const n = normalAt(P, i);
  return n.y > 0.0001 || (Math.abs(n.y) <= 0.0001 && n.x > 0) ? v(-n.x, -n.y) : n;
}

/** Where Milo sits when he rests on point k of the line (plus an optional lift, for his bob). */
export function restOn(P: V[], k: number, lift = 0): V {
  const n = upNormal(P, k);
  return v(P[k].x + n.x * (REST_OFFSET + lift), P[k].y + n.y * (REST_OFFSET + lift));
}

export const highest = (P: V[]) => P.reduce((k, p, i) => (p.y < P[k].y ? i : k), 0);
export const lowest = (P: V[]) => P.reduce((k, p, i) => (p.y > P[k].y ? i : k), 0);

/** Distance from a point to a polyline. */
export function distToLine(p: V, P: V[]): number {
  let best = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i];
    const b = P[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
  }
  return best;
}

/** Arc length at every point. */
export function arcLengths(P: V[]): number[] {
  const s = [0];
  for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));
  return s;
}

export const mirror = (P: V[]): V[] => P.map((p) => v(-p.x, p.y));

// ---------------------------------------------------------------------------------------------------------
// The fixed shapes (facing right; facing left mirrors them).

/** At rest: an upside-down J, he perches on its top. */
export const REST = spline([v(-24, 62), v(-24, 22), v(-19, -10), v(-5, -31), v(15, -39), v(35, -31), v(46, -12)]);
/** Sleeping: the hook of a J, he is tucked into it. */
export const SLEEP = spline([v(32, -62), v(32, -12), v(29, 20), v(13, 41), v(-8, 42), v(-26, 26)]);
/** Listening: the line lifts him up on a J, toward the viewer. */
export const LISTEN = spline([v(-56, 58), v(-24, 54), v(6, 36), v(21, 6), v(19, -26), v(7, -42), v(-6, -40)]);
/** Speaking: a shallow string he sits in; it vibrates with his voice. */
export const SPEAK = spline([v(-56, 6), v(-29, 20), v(0, 25), v(29, 20), v(56, 6)]);
/** Needs OK: an open, cupped curve, lifted up toward the viewer. */
export const OFFER = spline([v(-42, -16), v(-36, 8), v(-20, 21), v(0, 25), v(20, 21), v(36, 8), v(42, -16)]);
/** Mic off: the line arcs over him like a lid, a dome whose two ends rest low on either side (never a loop).
 *  He sits under it on a short invisible baseline level with the ends, dimmed to an ember. */
export const ECLIPSE_BASE_Y = 40;
export const ECLIPSE = spline([v(-46, ECLIPSE_BASE_Y), v(-41, 18), v(-26, 0), v(0, -8), v(26, 0), v(41, 18), v(46, ECLIPSE_BASE_Y)]);

/** Flat line for Thinking and the Weave (y of the line). */
export const FLAT_Y = 26;
export const FLAT_HALF = 56;
export const flat = (y = FLAT_Y, half = FLAT_HALF): V[] => Array.from({ length: N }, (_, i) => v(-half + (2 * half * i) / (N - 1), y));

/** Scanning: a fine underline under the content he reads. */
export const READ_Y = 34;
export const READ_HALF = 68;
export const READ = flat(READ_Y, READ_HALF);

// ---- the check (Task done, "the Ink") ----
// From the approved still: a short, sharp left stroke and a long right one. Never a swoosh: both strokes are
// straight, the corner is a real corner, and the left stroke is about 0.41 of the right one.
// (1.25x the first cut, about the corner, so he sits clearly inside the V with the line showing below him)
export const CHECK_LEFT_START = v(-35.25, -15.5);
export const CHECK_VERTEX = v(-9, 17);
export const CHECK_RIGHT_END = v(58.5, -59.25);
/** In the Ink he is 20% smaller, so the V reads around him. */
export const INK_ORB_SCALE = 0.8;
/** His seat in the V: the smaller core plus the line plus a hair of air, from each stroke's centre. */
export const INK_OFFSET = ORB_R * INK_ORB_SCALE + LINE_HALF + 1.4;
/** The point index that is exactly the check's corner. */
export const CHECK_VERTEX_INDEX = (() => {
  const l = Math.hypot(CHECK_VERTEX.x - CHECK_LEFT_START.x, CHECK_VERTEX.y - CHECK_LEFT_START.y);
  const r = Math.hypot(CHECK_RIGHT_END.x - CHECK_VERTEX.x, CHECK_RIGHT_END.y - CHECK_VERTEX.y);
  return Math.round(((N - 1) * l) / (l + r));
})();
export const CHECK: V[] = (() => {
  const out: V[] = [];
  const k = CHECK_VERTEX_INDEX;
  for (let i = 0; i <= k; i++) out.push(v(CHECK_LEFT_START.x + ((CHECK_VERTEX.x - CHECK_LEFT_START.x) * i) / k, CHECK_LEFT_START.y + ((CHECK_VERTEX.y - CHECK_LEFT_START.y) * i) / k));
  for (let i = k + 1; i < N; i++) {
    const f = (i - k) / (N - 1 - k);
    out.push(v(CHECK_VERTEX.x + (CHECK_RIGHT_END.x - CHECK_VERTEX.x) * f, CHECK_VERTEX.y + (CHECK_RIGHT_END.y - CHECK_VERTEX.y) * f));
  }
  return out;
})();
/** Where Milo settles in the V: on its bisector, touching both strokes. */
export const CHECK_REST: V = (() => {
  const a = norm(sub(CHECK_LEFT_START, CHECK_VERTEX));
  const b = norm(sub(CHECK_RIGHT_END, CHECK_VERTEX));
  const bis = norm(v(a.x + b.x, a.y + b.y));
  const half = Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y))) / 2;
  const d = INK_OFFSET / Math.sin(half);
  return v(CHECK_VERTEX.x + bis.x * d, CHECK_VERTEX.y + bis.y * d);
})();
/** The direction he drops along into the V (down the bisector). */
export const CHECK_DROP_DIR: V = norm(sub(CHECK_VERTEX, CHECK_REST));

function sub(a: V, b: V): V {
  return v(a.x - b.x, a.y - b.y);
}
function norm(a: V): V {
  const l = Math.hypot(a.x, a.y) || 1;
  return v(a.x / l, a.y / l);
}

/** The check's measurements, for the "never a swoosh" test and for anyone tuning it. */
export function checkShape(P: V[] = CHECK) {
  const k = CHECK_VERTEX_INDEX;
  const A = P[0];
  const B = P[k];
  const C = P[P.length - 1];
  const left = Math.hypot(B.x - A.x, B.y - A.y);
  const right = Math.hypot(C.x - B.x, C.y - B.y);
  const leftAngle = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI; // down-right, degrees below horizontal
  const rightAngle = (Math.atan2(B.y - C.y, C.x - B.x) * 180) / Math.PI; // up-right, degrees above horizontal
  const a = norm(sub(A, B));
  const c = norm(sub(C, B));
  const corner = (Math.acos(a.x * c.x + a.y * c.y) * 180) / Math.PI;
  const bend = (from: number, to: number) => {
    let worst = 0;
    const p = P[from];
    const q = P[to];
    for (let i = from; i <= to; i++) worst = Math.max(worst, distToLine(P[i], [p, q]));
    return worst;
  };
  return { left, right, ratio: left / right, leftAngle, rightAngle, corner, leftBend: bend(0, k), rightBend: bend(k, P.length - 1) };
}

// ---------------------------------------------------------------------------------------------------------
// Poses that move with time. Each returns the line and where Milo sits (before any spring smoothing).

export type Pose = { P: V[]; M: V; /** index he rests on (-1: not resting) */ k: number; lift: number };

/** At rest: perched on top, with a slow, gentle bob. */
export function restPose(t: number, reduced = false): Pose {
  const k = highest(REST);
  const lift = (reduced ? 0.3 : 1.3) * Math.sin((2 * Math.PI * t) / 3.4);
  return { P: REST, M: restOn(REST, k, lift), k, lift };
}

export function sleepPose(): Pose {
  const k = lowest(SLEEP);
  return { P: SLEEP, M: restOn(SLEEP, k), k, lift: 0 };
}

export function listenPose(): Pose {
  // the crest of the lifting J (not its tip)
  let k = 0;
  for (let i = 4; i < N - 4; i++) if (LISTEN[i].y < LISTEN[k].y || k === 0) k = i;
  return { P: LISTEN, M: restOn(LISTEN, k), k, lift: 0 };
}

/** Thinking: ripples run through the whole line; he stays at the exact middle, surfing over each one. */
export const THINK_AMP = 3;
export const THINK_WAVE = 56;
export function thinkPose(t: number, reduced = false): Pose {
  const amp = reduced ? THINK_AMP * 0.2 : THINK_AMP;
  const P = Array.from({ length: N }, (_, i) => {
    const x = -FLAT_HALF + (2 * FLAT_HALF * i) / (N - 1);
    return v(x, FLAT_Y + amp * Math.sin((2 * Math.PI * x) / THINK_WAVE - 2 * Math.PI * 0.55 * t));
  });
  const k = (N - 1) / 2;
  return { P, M: restOn(P, k), k, lift: 0 };
}

/** Speaking: the string under him vibrates with his voice (level 0..1), fading toward the ends. */
export function speakPose(t: number, level: number, reduced = false): Pose {
  const amp = 3.2 * Math.max(0, Math.min(1, level)) * (reduced ? 0.25 : 1);
  const base = SPEAK;
  const s = arcLengths(base);
  const L = s[s.length - 1] || 1;
  const P = base.map((p, i) => {
    const u = s[i] / L;
    const env = Math.pow(Math.sin(Math.PI * u), 1.3);
    const w = Math.sin(2 * Math.PI * 7.5 * t) + 0.35 * Math.sin(2 * Math.PI * 15.7 * t + 1.1) * Math.sin(2 * Math.PI * u);
    const n = normalAt(base, i);
    return v(p.x + n.x * amp * env * w, p.y + n.y * amp * env * w);
  });
  const k = (N - 1) / 2;
  return { P, M: restOn(P, k), k, lift: 0 };
}

export function offerPose(): Pose {
  const k = lowest(OFFER);
  return { P: OFFER, M: restOn(OFFER, k), k, lift: 0 };
}

export function eclipsePose(): Pose {
  // under the dome's crown, resting on the invisible baseline between its ends
  return { P: ECLIPSE, M: v(0, ECLIPSE_BASE_Y - REST_OFFSET), k: -1, lift: 0 };
}

/** The Weave: a flat line; he slowly threads soft figure-eights above it. */
export const WEAVE_PERIOD = 5.2;
export function weavePose(t: number, reduced = false): Pose {
  const P = flat();
  const k = (N - 1) / 2;
  if (reduced) return { P, M: restOn(P, k), k, lift: 0 };
  const a = (2 * Math.PI * t) / WEAVE_PERIOD;
  const ax = 20;
  const ay = 5; // figure-eight: x = sin a, y = sin a cos a (never dips closer than the rest offset)
  const base = FLAT_Y - REST_OFFSET - ay;
  return { P, M: v(ax * Math.sin(a), base + ay * Math.sin(2 * a)), k: -1, lift: 0 };
}
/** Where stitch j of `count` sits on the Weave's line. */
export function stitchAt(j: number, count: number): V {
  const c = Math.max(1, count);
  return v(-FLAT_HALF + 10 + ((2 * FLAT_HALF - 20) * (j + 0.5)) / c, FLAT_Y);
}

/** The Read: he glides along the underline, left to right, then comes back to the start like a new line. */
export const READ_CYCLE = 3.4;
export const READ_GLIDE = 2.8;
export function readPose(t: number): Pose & { fadeIn: number } {
  const ph = ((t % READ_CYCLE) + READ_CYCLE) % READ_CYCLE;
  const g = Math.min(1, ph / READ_GLIDE);
  const e = g < 0.5 ? 2 * g * g : 1 - Math.pow(-2 * g + 2, 2) / 2;
  const from = 6;
  const to = N - 7;
  const k = Math.round(from + (to - from) * e);
  // fades out at the end of the line and in again at the start
  const fadeIn = ph < READ_GLIDE ? Math.min(1, ph / 0.25) * Math.min(1, (READ_GLIDE - ph) / 0.25 + 0.0001) : 0;
  return { P: READ, M: restOn(READ, k), k, lift: 0, fadeIn };
}

/** Every fixed pose, for tests and the morph table. */
export const STATIC_POSES = { REST, SLEEP, LISTEN, SPEAK, OFFER, ECLIPSE, READ, CHECK } as const;
