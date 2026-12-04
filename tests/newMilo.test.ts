// The new Milo look (src/renderer/newmilo): pose math, the moment each real signal shows, reduced motion, the
// Weave's stitches, and the check that must never look like a swoosh. Pure: no window, no WebGL, no AI.
import { describe, expect, it, vi } from "vitest";
import {
  CHECK,
  CHECK_REST,
  CHECK_VERTEX,
  CHECK_VERTEX_INDEX,
  checkShape,
  distToLine,
  ECLIPSE,
  ECLIPSE_BASE_Y,
  eclipsePose,
  INK_OFFSET,
  MAX_SEG,
  taper,
  blendCurves,
  LISTEN,
  REST,
  SLEEP,
  SPEAK,
  OFFER,
  READ,
  INK_ORB_SCALE,
  ORB_R,
  FLAT_Y,
  listenPose,
  N,
  offerPose,
  readPose,
  REST_OFFSET,
  restPose,
  sleepPose,
  speakPose,
  STATIC_POSES,
  THINK_AMP,
  thinkPose,
  weavePose,
  type Pose,
  type V,
} from "../src/renderer/newmilo/geometry";
import { homeMoment, momentFor, MOMENTS, stitchCount, type Moment, type MomentSignals } from "../src/renderer/newmilo/moments";
import { CROSSFADE, DIVE_Y, INK_SETTLE, MiloMotion, MORPH_OMEGA, type Frame, type MotionInput } from "../src/renderer/newmilo/motion";
import { divePlan, diveBoxAt, isUnder, moveTime, phaseAt, totalTime, type DivePlan } from "../src/renderer/newmilo/dive";
import { settleTime, springStep } from "../src/renderer/newmilo/spring";
import { START } from "../src/renderer/characterState";
import { mirror as mirrorPose } from "../src/renderer/newmilo/geometry";

const finite = (P: V[]) => P.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
const input = (moment: Moment, p: Partial<MotionInput> = {}): MotionInput => ({ moment, micLevel: 0, speechLevel: null, stepsDone: 0, stepsTotal: 0, origin: { x: 500, y: 500 }, reduced: false, ...p });
function run(m: MiloMotion, moment: Moment, secs: number, p: Partial<MotionInput> = {}, dt = 1 / 60): Frame {
  let f!: Frame;
  for (let t = 0; t < secs; t += dt) f = m.update(dt, input(moment, p));
  return f;
}

describe("pose math", () => {
  it("every pose is N points, all finite", () => {
    for (const [name, P] of Object.entries(STATIC_POSES)) {
      expect(P.length, name).toBe(N);
      expect(finite(P), name).toBe(true);
    }
    for (let t = 0; t < 6; t += 0.37)
      for (const p of [restPose(t), thinkPose(t), speakPose(t, 1), weavePose(t), readPose(t)]) {
        expect(p.P.length).toBe(N);
        expect(finite(p.P) && finite([p.M])).toBe(true);
      }
  });

  // he rests on the line: his distance to it is the rest offset, and no other part of the line comes closer
  const stationary: [string, (t: number) => Pose][] = [
    ["rest", (t) => restPose(t)],
    ["sleep", () => sleepPose()],
    ["listen", () => listenPose()],
    ["think (surfing every ripple)", (t) => thinkPose(t)],
    ["speaking (quiet and loud)", (t) => speakPose(t, t % 1)],
    ["needs OK", () => offerPose()],
    ["read (gliding on the underline)", (t) => readPose(t)],
  ];
  it.each(stationary)("%s: Milo rests on the line", (_n, pose) => {
    for (let t = 0; t < 7; t += 0.013) {
      const p = pose(t);
      expect(distToLine(p.M, p.P)).toBeCloseTo(REST_OFFSET + p.lift, 1);
    }
  });
  it("rest: the bob is slow and gentle (under 1.5px)", () => {
    for (let t = 0; t < 7; t += 0.05) expect(Math.abs(restPose(t).lift)).toBeLessThan(1.5);
  });
  it("thinking: he stays at the exact middle of the line", () => {
    for (let t = 0; t < 5; t += 0.1) {
      const p = thinkPose(t);
      expect(p.k).toBe((N - 1) / 2);
      expect(p.P[p.k].x).toBeCloseTo(0, 9);
    }
  });
  it("the Weave never dips into the line", () => {
    for (let t = 0; t < 12; t += 0.01) expect(distToLine(weavePose(t).M, weavePose(t).P)).toBeGreaterThanOrEqual(REST_OFFSET - 1e-6);
  });
  it("done: he settles in the V touching both strokes, 20% smaller, clearly above the corner", () => {
    expect(INK_ORB_SCALE).toBeCloseTo(0.8, 5);
    expect(distToLine(CHECK_REST, CHECK)).toBeCloseTo(INK_OFFSET, 6);
    // the line shows below him: a clear gap between the bottom of his core and the corner
    expect(CHECK_VERTEX.y - (CHECK_REST.y + ORB_R * INK_ORB_SCALE)).toBeGreaterThan(10);
    expect(Math.abs(CHECK_REST.x - CHECK_VERTEX.x)).toBeLessThan(6); // above it, not off to a side
    const m = new MiloMotion("rest");
    expect(run(m, "ink", 2).orb.scale).toBeCloseTo(INK_ORB_SCALE, 2);
  });
  it("mic off: a lid, not a ring. The line domes over him, both ends low on either side, he rests under it", () => {
    const p = eclipsePose();
    const [a, b] = [ECLIPSE[0], ECLIPSE[N - 1]];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(80); // open: the ends are far apart (no loop)
    expect(a.x).toBeLessThan(p.M.x - 30);
    expect(b.x).toBeGreaterThan(p.M.x + 30);
    expect(Math.min(a.y, b.y)).toBeGreaterThanOrEqual(ECLIPSE_BASE_Y - 0.01); // both ends rest low
    const crown = ECLIPSE.reduce((k, q, i) => (q.y < ECLIPSE[k].y ? i : k), 0);
    expect(ECLIPSE[crown].y).toBeLessThan(p.M.y - REST_OFFSET); // the dome is over him
    expect(Math.abs(ECLIPSE[crown].x - p.M.x)).toBeLessThan(1);
    for (let i = 1; i < N - 1; i++) expect(ECLIPSE[i].y).toBeLessThan(ECLIPSE_BASE_Y); // nothing passes under him
    expect(p.M.y).toBeCloseTo(ECLIPSE_BASE_Y - REST_OFFSET, 9); // seated on the baseline between the ends
    expect(distToLine(p.M, ECLIPSE)).toBeGreaterThan(REST_OFFSET); // the lid never touches him
  });

  it("springs are critically damped and calm (300 to 900ms), never overshoot", () => {
    const t = settleTime(MORPH_OMEGA);
    expect(t).toBeGreaterThan(0.3);
    expect(t).toBeLessThan(0.9);
    let s = { x: 1, v: 0 };
    for (let i = 0; i < 600; i++) {
      s = springStep(s, MORPH_OMEGA, 1 / 120);
      expect(s.x).toBeGreaterThanOrEqual(0);
    }
  });

  it("morphs between every pair of moments stay finite, with any frame time", () => {
    const m = new MiloMotion("rest");
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let x = 500;
    for (let i = 0; i < 1500; i++) {
      const mo = MOMENTS[Math.floor(rnd() * MOMENTS.length)];
      const dt = [0, 1 / 120, 1 / 60, 1 / 30, 0.1, 0.5][Math.floor(rnd() * 6)];
      if (mo === "dive") x += (rnd() - 0.3) * 40;
      const f = m.update(dt, input(mo, { origin: { x, y: 400 }, stepsDone: Math.floor(rnd() * 14), stepsTotal: 12, micLevel: rnd(), speechLevel: rnd() < 0.5 ? null : rnd(), reduced: rnd() < 0.2 }));
      expect(f.line.P.length).toBe(N);
      expect(finite(f.line.P) && finite([f.orb])).toBe(true);
      expect(f.line.alpha.every((a) => a >= 0 && a <= 1.0001)).toBe(true);
      expect(f.sprites.every((s) => Number.isFinite(s.x + s.y + s.r + s.a))).toBe(true);
    }
  });

  it.each<Moment>(["rest", "sleep", "listen", "think", "resonance", "offering"])("after the morph into %s, Milo sits on the line", (mo) => {
    const m = new MiloMotion("weave");
    run(m, "weave", 0.5);
    const f = run(m, mo, 1.6);
    const lift = mo === "rest" ? restPose(m.t).lift : 0;
    expect(distToLine(f.orb, f.line.P)).toBeCloseTo(REST_OFFSET + lift, 0);
  });
  it("the morph starts from what is on screen (no jump) and ends exactly on the new pose", () => {
    const m = new MiloMotion("rest");
    const a = run(m, "rest", 1);
    const b = m.update(1 / 60, input("sleep"));
    const jump = Math.max(...a.line.P.map((p, i) => Math.hypot(p.x - b.line.P[i].x, p.y - b.line.P[i].y)));
    expect(jump).toBeLessThan(3);
    const c = run(m, "sleep", 1.5);
    expect(Math.max(...c.line.P.map((p, i) => Math.hypot(p.x - sleepPose().P[i].x, p.y - sleepPose().P[i].y)))).toBeLessThan(0.05);
  });
});

describe("which moment the real signals show", () => {
  const S = (p: Partial<MomentSignals> = {}): MomentSignals => ({ ...START, mood: "idle", micLive: true, ...p });
  it.each<[Partial<MomentSignals>, Moment]>([
    [{ mood: "idle" }, "rest"],
    [{ mood: "sitting" }, "rest"],
    [{ paused: true, speaking: true }, "sleep"],
    [{ paused: true, mood: "walking" }, "sleep"],
    [{ mood: "walking" }, "dive"],
    [{ mood: "jumping", speaking: true }, "dive"],
    [{ moving: true }, "dive"],
    [{ mood: "listening" }, "listen"],
    [{ mood: "thinking" }, "think"],
    [{ speaking: true }, "resonance"],
    [{ speaking: true, job: "needs_you" }, "resonance"],
    [{ job: "needs_you", mood: "writing" }, "offering"],
    [{ job: "running", working: true, mood: "looking" }, "weave"],
    [{ job: "planning", working: true }, "weave"],
    [{ mood: "writing" }, "weave"],
    [{ mood: "studying" }, "weave"],
    [{ mood: "looking" }, "read"],
    [{ mood: "pointing" }, "read"],
    [{ mood: "happy" }, "ink"],
    [{ mood: "celebrating", job: "done" }, "ink"],
    // mic off is the Eclipse only after an explicit mute; hands-free just being off (the default) is rest
    [{ mood: "idle", micLive: false }, "rest"],
    [{ mood: "sitting", micLive: false }, "rest"],
    [{ mood: "idle", micLive: false, muted: true }, "eclipse"],
    [{ mood: "sitting", micLive: false, muted: true }, "eclipse"],
    [{ mood: "thinking", micLive: false, muted: true }, "think"],
    [{ speaking: true, micLive: false, muted: true }, "resonance"],
    [{ paused: true, muted: true }, "sleep"],
    [{ mood: "thinking", job: "failed" }, "think"],
  ])("%j -> %s", (p, want) => expect(momentFor(S(p))).toBe(want));

  it("Home base moods", () => {
    expect(homeMoment("sleep")).toBe("sleep");
    expect(homeMoment("think")).toBe("think");
    expect(homeMoment("worried")).toBe("think");
    expect(homeMoment("celebrate")).toBe("ink");
    expect(homeMoment("wave")).toBe("rest");
  });
  it("job steps become stitches: finished ones only, at most 12", () => {
    expect(stitchCount(null)).toEqual({ done: 0, total: 0 });
    expect(stitchCount([{ status: "done" }, { status: "doing" }, { status: "todo" }])).toEqual({ done: 1, total: 3 });
    expect(stitchCount(Array.from({ length: 15 }, () => ({ status: "done" })))).toEqual({ done: 12, total: 12 });
  });
});

describe("the Weave: one stitch of light per finished step", () => {
  const stitches = (f: Frame) => f.sprites.filter((s) => s.kind === "stitch");
  it("the stitch count follows the job's steps, and they settle on the line in order", () => {
    const m = new MiloMotion("weave");
    for (let done = 0; done <= 6; done++) {
      const f = run(m, "weave", 0.8, { stepsDone: done, stepsTotal: 6 });
      const st = stitches(f);
      expect(st.length).toBe(done);
      expect(m.stitchCount).toBe(done);
      for (let j = 1; j < st.length; j++) expect(st[j].x).toBeGreaterThan(st[j - 1].x);
      for (const s of st) expect(Math.abs(s.y - FLAT_Y)).toBeLessThan(1);
    }
    expect(stitches(run(m, "weave", 0.2, { stepsDone: 0, stepsTotal: 4 })).length).toBe(0); // a new job starts clean
    expect(stitches(run(m, "weave", 0.2, { stepsDone: 40, stepsTotal: 40 })).length).toBe(12);
  });
  it("when the job is done, the stitches flow into the check, then become its light", () => {
    const m = new MiloMotion("weave");
    run(m, "weave", 1, { stepsDone: 3, stepsTotal: 3 });
    expect(stitches(run(m, "ink", 0.2, { stepsDone: 3, stepsTotal: 3 })).length).toBe(3);
    expect(stitches(run(m, "ink", 1, { stepsDone: 3, stepsTotal: 3 })).length).toBe(0);
  });
});

describe("the Ink: the check never looks like a swoosh", () => {
  const c = checkShape();
  it("a short, sharp left stroke: about 0.41 of the right one (the approved still)", () => {
    expect(c.left).toBeLessThan(c.right);
    expect(c.ratio).toBeGreaterThan(0.35);
    expect(c.ratio).toBeLessThan(0.47);
  });
  it("the left stroke comes down steeply (about 51 degrees), the right one rises about 48", () => {
    expect(c.leftAngle).toBeGreaterThan(45);
    expect(c.leftAngle).toBeLessThan(58);
    expect(c.rightAngle).toBeGreaterThan(42);
    expect(c.rightAngle).toBeLessThan(56);
  });
  it("both strokes are straight and meet in a real corner (no curve, no rounded bottom)", () => {
    expect(c.leftBend).toBeLessThan(0.01);
    expect(c.rightBend).toBeLessThan(0.01);
    expect(c.corner).toBeGreaterThan(70);
    expect(c.corner).toBeLessThan(95);
    expect(CHECK[CHECK_VERTEX_INDEX]).toEqual(CHECK_VERTEX);
    const lowest = CHECK.reduce((k, p, i) => (p.y > CHECK[k].y ? i : k), 0);
    expect(lowest).toBe(CHECK_VERTEX_INDEX);
  });
  it("draws in one stroke, he drops in with one small bounce, one ripple runs out, then calm", () => {
    const m = new MiloMotion("rest");
    run(m, "rest", 1);
    const seen: Frame[] = [];
    for (let t = 0; t < 2.5; t += 1 / 60) seen.push(m.update(1 / 60, input("ink")));
    const shown = (f: Frame) => f.line.alpha.filter((a) => a > 0.5).length;
    for (let i = 1; i < seen.length; i++) expect(shown(seen[i])).toBeGreaterThanOrEqual(shown(seen[i - 1])); // the pen only moves forward
    const ys = seen.map((f) => f.orb.y);
    let ups = 0;
    for (let i = 2; i < ys.length; i++) if (ys[i - 1] - ys[i - 2] > 0.01 && ys[i] - ys[i - 1] < -0.01) ups++;
    expect(ups).toBe(1); // falling then rising once: one bounce
    const ripples = seen.map((f) => !!f.ripple);
    expect(ripples.filter((r, i) => r && !ripples[i - 1]).length).toBe(1);
    const end = seen[seen.length - 1];
    expect(end.ripple).toBeNull();
    expect(Math.hypot(end.orb.x - CHECK_REST.x, end.orb.y - CHECK_REST.y)).toBeLessThan(0.05);
    expect(INK_SETTLE).toBeLessThan(1);
  });
});

describe("reduced motion", () => {
  it("ripples are minimal", () => {
    for (let t = 0; t < 4; t += 0.05) for (const p of thinkPose(t, true).P) expect(Math.abs(p.y - FLAT_Y)).toBeLessThanOrEqual(THINK_AMP * 0.2 + 1e-9);
    const loud = Math.max(...speakPose(0.03, 1, false).P.map((p, i) => Math.abs(p.y - speakPose(0, 0).P[i].y)));
    const calm = Math.max(...speakPose(0.03, 1, true).P.map((p, i) => Math.abs(p.y - speakPose(0, 0).P[i].y)));
    expect(calm).toBeLessThan(loud * 0.3);
  });
  it("changes cross-fade (old shape out, new shape in) instead of morphing", () => {
    const m = new MiloMotion("rest");
    run(m, "rest", 1, { reduced: true });
    const f = m.update(1 / 60, input("sleep", { reduced: true }));
    expect(f.ghost).not.toBeNull();
    expect(Math.max(...f.line.P.map((p, i) => Math.hypot(p.x - sleepPose().P[i].x, p.y - sleepPose().P[i].y)))).toBeLessThan(1e-9); // no morph
    expect(f.line.alpha[64]).toBeLessThan(0.2); // fading in
    const g = run(m, "sleep", CROSSFADE + 0.05, { reduced: true });
    expect(g.ghost).toBeNull();
    expect(g.line.alpha[64]).toBeCloseTo(1, 5);
  });
  it("done: no drop, no bounce, a faint ripple", () => {
    const m = new MiloMotion("rest");
    run(m, "rest", 1, { reduced: true });
    const f = m.update(1 / 60, input("ink", { reduced: true }));
    expect(Math.hypot(f.orb.x - CHECK_REST.x, f.orb.y - CHECK_REST.y)).toBeLessThan(1e-9);
    expect(f.ripple?.a ?? 0).toBeLessThanOrEqual(0.25);
  });
  it("needs OK and the Weave stay calm too", () => {
    const m = new MiloMotion("weave");
    const a = run(m, "weave", 1, { reduced: true });
    const b = run(m, "weave", 1.3, { reduced: true });
    expect(Math.hypot(a.orb.x - b.orb.x, a.orb.y - b.orb.y)).toBeLessThan(1e-6); // no figure-eights
  });
});

describe("the switch", () => {
  it("newMilo is off by default and MILO_NEW_LOOK=1 turns it on", async () => {
    vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-newlook-test" } }));
    const { withEnv } = await import("../src/main/prefs");
    const { newLookOn } = await import("../src/renderer/newmilo/live");
    const base = { notifyAway: true, quiet: true, quietFrom: 23, quietTo: 8, noRecord: [], okRecord: [], autofill: true, preflight: true, voiceEngine: "kokoro" as const, kokoroVoice: "x", localLecture: true, reportConsent: 0, newMilo: false };
    expect(newLookOn(withEnv(base, {}))).toBe(false);
    expect(newLookOn(withEnv(base, { MILO_NEW_LOOK: "1" }))).toBe(true);
    expect(newLookOn(withEnv({ ...base, newMilo: true }, {}))).toBe(true);
    expect(newLookOn(null)).toBe(false);
  });
});

describe("with the new look off, it does nothing", () => {
  it("no analyser is made for Milo's voice unless the new look turned the tap on", async () => {
    vi.stubGlobal("window", {}); // voice.ts looks for the system voice when it loads
    const { setLevelTap, tapLevel, speechLevel } = await import("../src/renderer/voice");
    vi.unstubAllGlobals();
    const ctx = { createAnalyser: vi.fn(() => ({ fftSize: 0, context: ctx, disconnect: vi.fn() })) } as unknown as Parameters<typeof tapLevel>[0];
    const src = { connect: vi.fn() } as unknown as Parameters<typeof tapLevel>[1];
    setLevelTap(false);
    tapLevel(ctx, src);
    expect(ctx.createAnalyser).not.toHaveBeenCalled();
    expect(src.connect).not.toHaveBeenCalled();
    expect(speechLevel()).toBeNull();
    setLevelTap(true);
    tapLevel(ctx, src);
    expect(ctx.createAnalyser).toHaveBeenCalledTimes(1);
    expect(src.connect).toHaveBeenCalledTimes(1);
    setLevelTap(false); // turning it off lets the analyser go
    tapLevel(ctx, src);
    expect(ctx.createAnalyser).toHaveBeenCalledTimes(1);
  });
  it("the first frame already knows the switch (a local copy, read at once)", async () => {
    const { readLookMirror } = await import("../src/renderer/newmilo/live");
    expect(readLookMirror({ getItem: () => "1" })).toBe(true);
    expect(readLookMirror({ getItem: () => "0" })).toBe(false);
    expect(readLookMirror({ getItem: () => null })).toBe(false);
    expect(readLookMirror(null)).toBe(false);
  });
});

describe("sleek curves: the bend only ever changes gradually", () => {
  /** each segment's turn from the one before (radians) */
  const turns = (P: V[]) => {
    const out: number[] = [];
    for (let i = 1; i < P.length - 1; i++) {
      let d = Math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x) - Math.atan2(P[i].y - P[i - 1].y, P[i].x - P[i - 1].x);
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      out.push(d);
    }
    return out;
  };
  /** the biggest change in turning between neighbouring segments (a kink or a flat spot shows up here) */
  const roughness = (P: V[], skip: number[] = []) => {
    const t = turns(P);
    let worst = 0;
    for (let i = 1; i < t.length; i++) if (!skip.some((k) => Math.abs(i - k) < 4)) worst = Math.max(worst, Math.abs(t[i] - t[i - 1]));
    return worst;
  };
  const longest = (P: V[]) => Math.max(...P.slice(1).map((p, i) => Math.hypot(p.x - P[i].x, p.y - P[i].y)));
  // a perfect circle of radius r sampled every 0.75px turns by 0.75/r per segment and that never changes; these
  // limits allow only a tiny change per segment (well under a tenth of a degree)
  const SMOOTH = 0.0015;
  const SMOOTH_MORPH = 0.004;

  const poses: [string, V[]][] = [
    ["rest", REST],
    ["sleep", SLEEP],
    ["listen", LISTEN],
    ["speaking (still)", SPEAK],
    ["speaking (loud)", speakPose(0.137, 1).P],
    ["needs OK", OFFER],
    ["mic off", ECLIPSE],
    ["read", READ],
    ["think", thinkPose(0.7).P],
    ["weave", weavePose(1).P],
  ];
  it.each(poses)("%s: smooth everywhere, no segment over 1.5 device px at 2x", (_n, P) => {
    expect(P.length).toBe(N);
    expect(roughness(P)).toBeLessThan(SMOOTH);
    expect(longest(P)).toBeLessThanOrEqual(MAX_SEG);
  });
  it("the check: straight strokes, smooth apart from its one real corner", () => {
    expect(roughness(CHECK, [CHECK_VERTEX_INDEX])).toBeLessThan(1e-9);
    expect(longest(CHECK)).toBeLessThanOrEqual(MAX_SEG);
    const t = turns(CHECK);
    expect(Math.abs(t[CHECK_VERTEX_INDEX - 1]) * (180 / Math.PI)).toBeGreaterThan(90); // still a sharp corner
  });

  const MORPHABLE: Moment[] = ["rest", "sleep", "listen", "think", "weave", "read", "ink", "resonance", "offering", "eclipse"];
  it("every morph between two moments stays smooth in every frame (no flat spots, no folds)", () => {
    for (const a of MORPHABLE)
      for (const b of MORPHABLE) {
        if (a === b) continue;
        const m = new MiloMotion(a);
        run(m, a, 1);
        for (let i = 0; i < 48; i++) {
          const f = m.update(1 / 60, input(b));
          if (i % 4) continue;
          const skip = a === "ink" || b === "ink" ? [CHECK_VERTEX_INDEX] : [];
          expect(roughness(f.line.P, skip), `${a} -> ${b}, frame ${i}`).toBeLessThan(SMOOTH_MORPH);
          expect(longest(f.line.P), `${a} -> ${b}, frame ${i}`).toBeLessThanOrEqual(MAX_SEG);
        }
      }
  });
  it("blending two shapes bends one into the other: even the halfway shape is smooth", () => {
    for (const [A, B] of [[REST, LISTEN], [SLEEP, LISTEN], [READ, LISTEN], [ECLIPSE, REST], [REST, mirrorPose(REST)]] as [V[], V[]][])
      for (const w of [0.25, 0.5, 0.75]) expect(roughness(blendCurves(A, B, w))).toBeLessThan(SMOOTH_MORPH);
  });
  it("the tips taper to a fine, rounded point (no blunt end)", () => {
    expect(taper(0)).toBe(0);
    expect(taper(N - 1)).toBeCloseTo(0, 6);
    expect(taper((N - 1) / 2)).toBeCloseTo(1, 6);
    for (let i = 1; i < 12; i++) {
      expect(taper(i)).toBeGreaterThan(taper(i - 1)); // closes smoothly toward the tip
      expect(taper(i)).toBeLessThan(0.35);
    }
  });
});

describe("the Dive: how he moves", () => {
  const roughness = (P: V[]) => {
    let worst = 0;
    let prev = NaN;
    for (let i = 1; i < P.length - 1; i++) {
      let d = Math.atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x) - Math.atan2(P[i].y - P[i - 1].y, P[i].x - P[i - 1].x);
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      if (!Number.isNaN(prev)) worst = Math.max(worst, Math.abs(d - prev));
      prev = d;
    }
    return worst;
  };
  const longest = (P: V[]) => Math.max(...P.slice(1).map((p, i) => Math.hypot(p.x - P[i].x, p.y - P[i].y)));
  type Step = { t: number; f: Frame; box: V; plan: DivePlan; elapsed: number };
  /** Play a move the way App.tsx does it: the box follows the plan, the moment is "dive" until he has surfaced. */
  function play(m: MiloMotion, plan: DivePlan, secs: number, p: Partial<MotionInput> = {}, startElapsed = 0): Step[] {
    const out: Step[] = [];
    for (let t = startElapsed; t < startElapsed + secs; t += 1 / 60) {
      const box = diveBoxAt(plan, Math.min(t, moveTime(plan)));
      const f = m.update(1 / 60, input(t < moveTime(plan) ? "dive" : "rest", { origin: box, dive: { plan, elapsed: t }, ...p }));
      out.push({ t, f, box, plan, elapsed: t });
    }
    return out;
  }
  const settled = (p: Partial<MotionInput> = {}) => {
    const m = new MiloMotion("rest");
    run(m, "rest", 1, { origin: { x: 100, y: 300 }, ...p });
    return m;
  };
  const world = (s: Step) => ({ x: s.box.x + s.f.orb.x, y: s.box.y + s.f.orb.y });

  it("takes 1.2 to 1.6s, longer for longer moves but capped", () => {
    const t = (d: number) => totalTime(divePlan({ x: 0, y: 0 }, { x: d, y: 0 }, { id: 1 }));
    expect(t(60)).toBeGreaterThanOrEqual(1.2);
    expect(t(400)).toBeGreaterThan(t(60));
    expect(t(3000)).toBeLessThanOrEqual(1.6);
  });
  it("no dust, no particles: only the soft glow under the crest, which travels with him", () => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, { x: 420, y: 300 }, { id: 1 });
    for (const s of play(m, plan, totalTime(plan) + 1)) {
      expect(s.f.sprites.every((x) => x.kind === "trail")).toBe(true); // no dust, ever
      if (phaseAt(plan, s.elapsed).phase === "done") continue;
      expect(s.f.sprites.length).toBeLessThanOrEqual(2);
      for (const g of s.f.sprites) expect(Math.abs(g.x)).toBeLessThan(30); // under him, not left behind
    }
  });
  it("settles, dives (hidden the whole time he is under), travels, surfaces at the destination", () => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, { x: 420, y: 300 }, { id: 1 });
    expect(plan.kind).toBe("dive");
    const steps = play(m, plan, totalTime(plan) + 0.05);
    const under = steps.filter((s) => isUnder(plan, s.elapsed));
    expect(under.length).toBeGreaterThan(10);
    for (const s of under) expect(s.f.orb.alpha).toBe(0);
    for (const s of steps.filter((s) => phaseAt(plan, s.elapsed).phase === "settle")) expect(s.f.orb.alpha).toBe(1);
    const up = steps.find((s) => phaseAt(plan, s.elapsed).phase === "drain")!;
    expect(up.f.orb.alpha).toBeCloseTo(1, 3);
    expect(Math.abs(world(up).x - (420 + 0))).toBeLessThan(1); // surfaced right above the destination
    expect(up.box).toEqual({ x: 420, y: 300 });
    // the entry and the exit each flare the rim once and send one ring along the surface
    let starts = 0;
    steps.forEach((s, i) => {
      const r = s.f.ripple?.r ?? -1;
      const before = i ? (steps[i - 1].f.ripple?.r ?? -1) : -1;
      if (r >= 0 && (before < 0 || r < before)) starts++;
    });
    expect(starts).toBe(2);
  });
  it("ends in his Rest J, sitting on it", () => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, { x: 420, y: 300 }, { id: 1 });
    play(m, plan, totalTime(plan) + 0.1);
    const f = run(m, "rest", 1.5, { origin: { x: 420, y: 300 }, dive: { plan, elapsed: 99 } });
    expect(Math.max(...f.line.P.map((p, i) => Math.hypot(p.x - REST[i].x, p.y - REST[i].y)))).toBeLessThan(0.05);
    expect(distToLine(f.orb, f.line.P)).toBeCloseTo(REST_OFFSET + restPose(m.t).lift, 1);
  });
  it.each([
    ["right", { x: 420, y: 300 }],
    ["left", { x: -300, y: 300 }],
    ["up and across", { x: 360, y: 80 }],
    ["a long way", { x: 1700, y: 300 }],
  ])("every frame is smooth (going %s): no kinks, no flat spots, no long segments", (_n, to) => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, to, { id: 1 });
    for (const s of play(m, plan, totalTime(plan) + 1)) {
      expect(roughness(s.f.line.P), `at ${s.t.toFixed(2)}s`).toBeLessThan(0.004);
      expect(longest(s.f.line.P), `at ${s.t.toFixed(2)}s`).toBeLessThanOrEqual(0.75);
      expect(s.f.line.P.every((p) => Number.isFinite(p.x + p.y))).toBe(true);
    }
  });
  it("under the surface the line is the Think line's surface, with one crest riding under the box", () => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, { x: 420, y: 300 }, { id: 1 });
    const mid = play(m, plan, 0.7).find((s) => phaseAt(plan, s.elapsed).phase === "travel" && phaseAt(plan, s.elapsed).u > 0.4)!;
    const top = mid.f.line.P.reduce((a, p) => (p.y < a.y ? p : a));
    expect(Math.abs(top.x)).toBeLessThan(2); // the crest is under him
    expect(DIVE_Y - top.y).toBeGreaterThan(4); // and it stands up out of the surface
  });
  it("a short hop (under 40px) glides, his J leaning the way he goes", () => {
    const m = settled();
    const plan = divePlan({ x: 100, y: 300 }, { x: 130, y: 300 }, { id: 1 });
    expect(plan.kind).toBe("glide");
    const steps = play(m, plan, totalTime(plan) + 0.1);
    for (const s of steps) {
      expect(s.f.orb.alpha).toBe(1);
      expect(roughness(s.f.line.P)).toBeLessThan(0.004);
    }
    const midway = steps[Math.floor(steps.length / 2)];
    expect(midway.f.orb.x).toBeGreaterThan(restPose(0).M.x + 2); // leaning right
  });
  it("reduced motion: a quick cross-fade from start to destination, no travel", () => {
    const m = settled({ reduced: true });
    const plan = divePlan({ x: 100, y: 300 }, { x: 600, y: 300 }, { id: 1, reduced: true });
    expect(plan.kind).toBe("fade");
    const steps = play(m, plan, totalTime(plan) + 0.05, { reduced: true });
    expect(totalTime(plan)).toBeLessThanOrEqual(0.35);
    for (const s of steps) expect(s.box.x === 100 || s.box.x === 600).toBe(true); // never in between
    const lows = steps.map((s) => Math.max(...s.f.line.alpha));
    expect(Math.min(...lows)).toBeLessThan(0.15); // faded out
    expect(lows[lows.length - 1]).toBeCloseTo(1, 5); // and back in
  });
  it("a move retargeted mid-dive: the crest just turns for the new spot, he stays under, then surfaces there", () => {
    const m = settled();
    const first = divePlan({ x: 100, y: 300 }, { x: 600, y: 300 }, { id: 1 });
    const a = play(m, first, 0.55);
    const at = a[a.length - 1];
    expect(isUnder(first, at.elapsed)).toBe(true);
    const second = divePlan(at.box, { x: 300, y: 120 }, { id: 2, prev: { plan: first, elapsed: at.elapsed } });
    expect(second.kind).toBe("dive");
    expect(second.dive).toBe(0); // no second dive
    const b = play(m, second, totalTime(second) + 0.05);
    expect(b[0].f.orb.alpha).toBe(0);
    const heading = (P: V[]) => Math.atan2(P[N - 1].y - P[0].y, P[N - 1].x - P[0].x);
    let prev = heading(at.f.line.P);
    for (const s of b) {
      expect(roughness(s.f.line.P)).toBeLessThan(0.004);
      // the surface swings round to the new spot smoothly, a little each frame
      const h = heading(s.f.line.P);
      expect(Math.abs(h - prev) * (180 / Math.PI), `at ${s.t.toFixed(2)}s`).toBeLessThan(8);
      prev = h;
      if (isUnder(second, s.elapsed)) expect(s.f.orb.alpha).toBe(0);
    }
    const up = b.find((s) => phaseAt(second, s.elapsed).phase === "drain")!;
    expect(up.box).toEqual({ x: 300, y: 120 });
    expect(up.f.orb.alpha).toBeCloseTo(1, 3);
  });
  it("a retarget before he went under carries on without starting over", () => {
    const first = divePlan({ x: 100, y: 300 }, { x: 600, y: 300 }, { id: 1 });
    const second = divePlan({ x: 100, y: 300 }, { x: 400, y: 300 }, { id: 2, prev: { plan: first, elapsed: 0.15 } });
    expect(second.skip).toBeCloseTo(0.15, 6);
    expect(phaseAt(second, 0).phase).toBe("settle");
  });
});

describe("only Jake can turn the new look on", () => {
  it("the Settings row is hidden while it's off and shows (to turn it off) while it's on", async () => {
    const { lookRow } = await import("../src/renderer/newmilo/live");
    const set = vi.fn();
    expect(lookRow(false, set)).toBeNull();
    const row = lookRow(true, set)!;
    expect(row[0]).toBe("New Milo look (preview)");
    expect(row[2]).toBe(true);
    row[3]();
    expect(set).toHaveBeenCalledWith(false);
  });
  it("the hidden shortcut flips the pref both ways, with a one-line notice", async () => {
    const { newLookToggle, NEW_LOOK_KEY, setPrefs, withEnv } = await import("../src/main/prefs");
    expect(NEW_LOOK_KEY).toBe("CommandOrControl+Alt+Shift+M");
    let p = setPrefs({ newMilo: false });
    const on = newLookToggle(p, {});
    expect(on).toEqual({ patch: { newMilo: true }, line: "New Milo look on" });
    p = setPrefs(on.patch);
    expect(withEnv(p, {}).newMilo).toBe(true);
    const off = newLookToggle(p, {});
    expect(off).toEqual({ patch: { newMilo: false }, line: "New Milo look off" });
    expect(withEnv(setPrefs(off.patch), {}).newMilo).toBe(false);
    // MILO_NEW_LOOK=1 still forces it on
    expect(withEnv(setPrefs({ newMilo: false }), { MILO_NEW_LOOK: "1" }).newMilo).toBe(true);
  });
  it("the shortcut doesn't collide with Milo's other shortcuts", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
    const keys = [...src.matchAll(/globalShortcut\.register\("([^"]+)"/g)].map((m) => m[1].toLowerCase());
    const { NEW_LOOK_KEY } = await import("../src/main/prefs");
    expect(keys).not.toContain(NEW_LOOK_KEY.toLowerCase());
    expect(src).toContain("globalShortcut.register(NEW_LOOK_KEY");
    expect(new Set(keys).size).toBe(keys.length);
  });
});
