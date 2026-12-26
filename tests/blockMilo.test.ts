// The black block Milo: one pose per frame from the app's real moments. Behavior tests, no browser.
import { describe, expect, it } from "vitest";
import * as T from "three";
import { BlockMotion, GOALS, type BlockInput, type BlockPose } from "../src/renderer/blockmilo/pose";
import { leapFor } from "../src/renderer/blockmilo/BlockMilo";
import { bodyOf } from "../src/renderer/blockmilo/body";
import { MOMENTS, momentFor, type Moment } from "../src/renderer/newmilo/moments";
import { divePlan, moveTime, totalTime } from "../src/renderer/newmilo/dive";
import { START } from "../src/renderer/characterState";

const seeded = () => {
  let s = 7;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
};
const run = (m: Moment, secs: number, extra: Partial<BlockInput> = {}, fps = 60, from: Moment = m) => {
  const b = new BlockMotion(from, seeded());
  let p!: BlockPose;
  const all: BlockPose[] = [];
  for (let i = 0; i < Math.round(secs * fps); i++) all.push((p = b.update(1 / fps, { moment: m, ...extra })));
  return { p, all, b };
};
const finite = (p: BlockPose) => Object.values(p).every((v) => Number.isFinite(v));

describe("every moment", () => {
  it("has its own picture: no two look the same once settled", () => {
    const seen = MOMENTS.map((m) => JSON.stringify(GOALS[m]));
    expect(new Set(seen).size).toBe(MOMENTS.length);
  });
  it("every change between two moments stays finite and in range", () => {
    for (const a of MOMENTS)
      for (const c of MOMENTS) {
        const { all } = run(c, 1.5, {}, 60, a);
        for (const p of all) {
          expect(finite(p)).toBe(true);
          expect(p.sit).toBeGreaterThanOrEqual(0);
          expect(p.sit).toBeLessThanOrEqual(1);
          expect(p.hop).toBeGreaterThanOrEqual(0);
          expect(p.eyeL).toBeGreaterThanOrEqual(0.05);
          expect(p.sq).toBeGreaterThan(0.55);
          expect(p.sq).toBeLessThan(1.35);
        }
      }
  });
  it("rest and sleep sit, the rest stand; asleep his eyes are shut and at rest they are open", () => {
    expect(run("rest", 2).p.sit).toBeGreaterThan(0.95);
    expect(run("sleep", 2).p.sit).toBeGreaterThan(0.95);
    for (const m of ["listen", "think", "weave", "read", "offering", "resonance"] as const) expect(run(m, 2, {}, 60, "rest").p.sit).toBeLessThan(0.05);
    expect(run("sleep", 2).p.eyeL).toBeLessThan(0.12);
    expect(Math.max(...run("rest", 2).all.map((p) => p.eyeL))).toBeGreaterThan(0.4);
  });
  it("one eye always sits a little lower than the other", () => {
    for (const m of MOMENTS.filter((x) => x !== "sleep")) expect(Math.max(...run(m, 1).all.map((p) => p.eyeR - p.eyeL))).toBeLessThanOrEqual(0);
  });
});

describe("the light in his corner tells the truth", () => {
  it("fills up as the job's steps finish", () => {
    const at = (progress: number) => run("weave", 2, { progress }).p.glow;
    expect(at(0)).toBeLessThan(at(0.5));
    expect(at(0.5)).toBeLessThan(at(1));
  });
  it("is off when the mic is off on purpose, and brighter when he listens than at rest", () => {
    expect(run("eclipse", 2, {}, 60, "listen").p.glow).toBeLessThan(0.02);
    expect(run("listen", 2).p.glow).toBeGreaterThan(run("rest", 2).p.glow + 0.3);
  });
  it("answers the student's voice while listening, and not while resting", () => {
    expect(run("listen", 1.5, { micLevel: 1 }).p.glow).toBeGreaterThan(run("listen", 1.5, { micLevel: 0 }).p.glow + 0.3);
    expect(run("rest", 1.5, { micLevel: 1 }).p.glow).toBeCloseTo(run("rest", 1.5, { micLevel: 0 }).p.glow, 5);
  });
});

describe("needs your OK", () => {
  it("raises an arm, and only then", () => {
    for (const m of MOMENTS) {
      const r = run(m, 2).p.raise;
      if (m === "offering") expect(r).toBeGreaterThan(0.9);
      else expect(r).toBeLessThan(0.05);
    }
  });
  it("shows for a job waiting on the student, by the app's own signals", () => {
    expect(momentFor({ ...START, job: "needs_you" })).toBe("offering");
  });
});

describe("motion you can trust", () => {
  it("lands in the same place at 30 and 120 frames a second", () => {
    const a = run("listen", 2, { reduced: false }, 30, "rest").p;
    const b = run("listen", 2, { reduced: false }, 120, "rest").p;
    for (const k of ["sit", "roll", "raise"] as const) expect(Math.abs(a[k] - b[k])).toBeLessThan(0.02);
  });
  it("a long hitch, a zero or a bad time never breaks him", () => {
    const b = new BlockMotion("weave", seeded());
    for (const dt of [5, 0, -1, NaN, Infinity, 0.016]) expect(finite(b.update(dt, { moment: "ink" }))).toBe(true);
  });
  it("reduced motion: he goes straight to the pose and holds still", () => {
    const b = new BlockMotion("rest", seeded());
    const a = b.update(1 / 60, { moment: "listen", reduced: true });
    for (let i = 0; i < 300; i++) expect(b.update(1 / 60, { moment: "listen", reduced: true })).toEqual(a);
    expect(a.sit).toBe(0);
  });
  it("done is one small hop that comes back down", () => {
    const { all } = run("ink", 2, {}, 60, "weave");
    expect(Math.max(...all.map((p) => p.hop))).toBeGreaterThan(0.2);
    expect(all.at(-1)!.hop).toBe(0);
  });
  it("walking stands him up, turns him that way and moves his feet", () => {
    const { p, all } = run("rest", 1.2, { walk: 1 });
    expect(p.sit).toBeLessThan(0.05);
    expect(p.yaw).toBeGreaterThan(0.9);
    expect(all.at(-1)!.step).toBeGreaterThan(8);
    expect(run("rest", 1.2, { walk: -1 }).p.yaw).toBeLessThan(-0.9);
  });
});

describe("moving on screen: a leap instead of the light's dive", () => {
  const plan = divePlan({ x: 0, y: 0 }, { x: 700, y: 60 }, { id: 1 });
  it("crouches, flies, lands, in that order, and is over when the app says so", () => {
    const seq: string[] = [];
    for (let t = 0; t < totalTime(plan) + 0.1; t += 0.01) {
      const l = leapFor(plan, t);
      const k = l?.phase ?? "none";
      if (seq.at(-1) !== k) seq.push(k);
    }
    expect(seq).toEqual(["crouch", "air", "land", "none"]);
  });
  it("is off the ground in the middle, on the ground at both ends, and faces where he goes", () => {
    const b = new BlockMotion("rest", seeded());
    const hops: number[] = [];
    for (let t = 0; t < moveTime(plan); t += 1 / 60) hops.push(b.update(1 / 60, { moment: "dive", leap: leapFor(plan, t) }).hop);
    expect(Math.max(...hops)).toBeGreaterThan(0.5);
    expect(hops[0]).toBe(0);
    expect(hops.at(-1)!).toBe(0);
    expect(leapFor(plan, 0.05)!.dir).toBe(1);
    expect(leapFor(divePlan({ x: 700, y: 0 }, { x: 0, y: 0 }, { id: 2 }), 0.05)!.dir).toBe(-1);
  });
  it("short moves and reduced motion don't leap", () => {
    expect(leapFor(divePlan({ x: 0, y: 0 }, { x: 20, y: 0 }, { id: 3 }), 0.1)).toBeNull();
    expect(leapFor(divePlan({ x: 0, y: 0 }, { x: 900, y: 0 }, { id: 4, reduced: true }), 0.1)).toBeNull();
  });
});

describe("the switch", () => {
  it("the light stays the default; MILO_BLOCK picks the block; nonsense is the light", async () => {
    const { withEnv, setPrefs, prefs } = await import("../src/main/prefs");
    expect(bodyOf(prefs())).toBe("light");
    expect(withEnv(prefs(), {})).toEqual(prefs());
    expect(withEnv(prefs(), { MILO_BLOCK: "1" })).toMatchObject({ newMilo: true, miloBody: "block" });
    expect(withEnv(prefs(), { MILO_BLOCK: "flat" })).toMatchObject({ newMilo: true, miloBody: "flat" });
    expect(withEnv(prefs(), { MILO_BLOCK: "0" })).toEqual(prefs());
    expect(bodyOf({ miloBody: "dragon" })).toBe("light");
    expect(bodyOf(null)).toBe("light");
    setPrefs({ miloBody: "dragon" as never });
    expect(bodyOf(prefs())).toBe("light");
    expect(bodyOf(setPrefs({ miloBody: "block" }))).toBe("block");
    setPrefs({ miloBody: "light" });
  });
});

it("three.js is a real dependency (his body needs it)", () => expect(Number(T.REVISION)).toBeGreaterThan(150));
