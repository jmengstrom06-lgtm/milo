// A critically damped spring, solved exactly (stable at any frame time, never overshoots, never jerks).
// x is an offset from the target; it settles to 0. omega sets the pace: about 4.7/omega seconds to settle
// within 1% (omega 8 is about 600ms, inside the calm 300 to 900ms range). Pure.

export type Spring = { x: number; v: number };

export function springStep(s: Spring, omega: number, dt: number): Spring {
  if (!(dt > 0)) return s;
  const e = Math.exp(-omega * dt);
  const c = s.v + omega * s.x;
  return { x: (s.x + c * dt) * e, v: (s.v - omega * c * dt) * e };
}

/** Seconds until a spring from rest at distance 1 is within `eps` of its target. */
export function settleTime(omega: number, eps = 0.01): number {
  let s: Spring = { x: 1, v: 0 };
  let t = 0;
  while (Math.abs(s.x) > eps && t < 10) {
    s = springStep(s, omega, 1 / 240);
    t += 1 / 240;
  }
  return t;
}
