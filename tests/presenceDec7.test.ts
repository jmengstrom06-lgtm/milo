import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEvent, characterState, START, type CharEvent, type CharSignals } from "../src/renderer/characterState";
import { momentFor } from "../src/renderer/newmilo/moments";

// Jake, Dec 7: "it's very hard to tell if he's listening". From the logs: after he asked "teach it, or do it?" or
// "Ready for part B?" his body stayed in the pointing (work) pose; the fast name detector was off in quiet hours;
// a probable "Milo" showed nothing for the 2.3 s check. $0: pure state, plus the app's wiring.
const on: CharSignals = { ...START, micLive: true, mood: "idle" };

describe("waiting for the student's answer looks like listening", () => {
  it('"Ready for part B?" with the box up (mood pointing): listening, the listen moment', () => {
    const s = { ...on, mood: "pointing" as const, awaiting: true };
    expect(characterState(s)).toBe("listening");
    expect(momentFor(s)).toBe("listen");
  });
  it("the same moment without a question waiting: still the work pose (unchanged)", () => {
    expect(characterState({ ...on, mood: "pointing" })).toBe("working");
  });
  it("while he speaks the question, he is speaking (listening comes when he stops)", () => {
    expect(characterState({ ...on, mood: "pointing", awaiting: true, speaking: true })).toBe("speaking");
  });
  it("a real job running still shows work; a job waiting for OK still shows needs-OK", () => {
    expect(characterState({ ...on, awaiting: true, working: true, job: "running" })).toBe("working");
    expect(characterState({ ...on, awaiting: true, job: "needs_you" })).toBe("needs_ok");
  });
  it("mic off or paused: never a listening look", () => {
    expect(characterState({ ...on, awaiting: true, micLive: false })).not.toBe("listening");
    expect(characterState({ ...on, awaiting: true, paused: true })).toBe("sleeping");
  });
});

describe("randomized: thousands of event orders never show a body that contradicts what he is doing", () => {
  const EVENTS: CharEvent[] = [
    { t: "hearing" }, { t: "heard_nothing" }, { t: "route", kind: "look" }, { t: "route", kind: "chat" }, { t: "answer", ok: true },
    { t: "answer", ok: false }, { t: "say_start" }, { t: "say_end" }, { t: "barge_in" }, { t: "job", status: "running" },
    { t: "job", status: "needs_you" }, { t: "job", status: "done" }, { t: "mic", on: true }, { t: "mic", on: false },
    { t: "pause", on: true }, { t: "pause", on: false }, { t: "nudge" }, { t: "rest" },
  ];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  it("5,000 sequences", () => {
    for (let run = 0; run < 5000; run++) {
      let s: CharSignals = { ...START };
      for (let i = 0; i < 25; i++) {
        s = { ...applyEvent(s, EVENTS[Math.floor(rnd() * EVENTS.length)]), awaiting: rnd() < 0.3 };
        const st = characterState(s);
        if (s.paused) expect(st).toBe("sleeping");
        else if (s.speaking) expect(st).toBe("speaking");
        if (st === "listening") expect(s.micLive || s.mood === "listening").toBe(true);
        if (s.awaiting && s.micLive && !s.paused && !s.speaking && s.job !== "needs_you" && !s.working) expect(st).toBe("listening");
      }
      // nothing pending and he rests: never stuck in a busy look
      const idle = characterState({ ...applyEvent({ ...s, speaking: false, working: false, job: null, awaiting: false, paused: false }, { t: "rest" }) });
      expect(["idle", "mic_off"]).toContain(idle);
    }
  });
});

describe("the app's wiring (source checks)", () => {
  const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
  it("quiet hours no longer switch off the fast name detector (only the chime)", () => {
    expect(app).toMatch(/e\.enginePaused = \(\) => false;/);
    expect(app).not.toMatch(/enginePaused = \(\) => inQuietHours/);
  });
  it("a probable 'Milo' turns him to listening with the hearing dots, and relaxes if no wake follows", () => {
    expect(app).toMatch(/e\.onMaybeName = \(score\) => \{[\s\S]{0,700}"listening"[\s\S]{0,200}setLive\(\(l\) => l \?\? HEARING_DOTS\)[\s\S]{0,400}lastWakeAt\.current >= at/);
  });
  it("the new look reads 'waiting for an answer' every frame: the question, the lesson pause, a yes/no, the follow-up window", () => {
    expect(app).toMatch(/awaitingNow: awaitingNow\.current/);
    expect(app).toMatch(/opening\.current\.pending\(now\) \|\| !!partCtl\.current\?\.waiting\(\) \|\| answerUntil\.current > now \|\| \(ears\.current\?\.mode === "always" && followUntil\.current > now\)/);
    const nm = fs.readFileSync("src/renderer/newmilo/NewMilo.tsx", "utf8");
    expect(nm).toMatch(/s\.awaiting = s\.awaitingNow\?\.\(\)/);
  });
  it("every body change is logged (so the log check can prove it)", () => {
    expect(fs.readFileSync("src/renderer/Milo.tsx", "utf8")).toMatch(/onMoment=\{\(m\) => window\.milo\?\.log\?\.\("look", "moment", \{ m \}\)\}/);
  });
});

describe("the log check (tools/presence-report.cjs)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { presenceRows, readEvents } = require("../tools/presence-report.cjs");
  const L = (t: string, src: string, ev: string, extra: Record<string, unknown> = {}) => JSON.stringify({ t, src, ev, ...extra });
  it("a woken line: when he showed it, whether the listen look came, and that the card ran by itself", () => {
    const log = [
      L("10:00:00.000", "ears", "start"),
      L("10:00:00.300", "app", "maybe_name", { score: 0.8 }),
      L("10:00:00.310", "look", "moment", { m: "listen" }),
      L("10:00:02.000", "app", "wake", { alone: false }),
      L("10:00:03.000", "app", "heard", { addressed: true }),
      L("10:00:03.010", "app", "card_shown"),
      L("10:00:04.010", "app", "card_run", { waitedMs: 1000 }),
      L("10:00:04.100", "look", "moment", { m: "think" }),
    ].join("\n");
    const [r] = presenceRows(readEvents(log));
    expect(r).toMatchObject({ seen: 300, how: "maybe", listen: 310, card: "auto 1000ms", think: 1100 });
  });
  it("room talk (dropped, never for Milo) is not a row; a stuck card and a missing listen look are", () => {
    const log = [
      L("10:00:00.000", "ears", "start"),
      L("10:00:02.000", "ears", "dropped", { why: "no_wake_word" }),
      L("10:01:00.000", "ears", "start"),
      L("10:01:03.000", "app", "wake", { alone: false }),
      L("10:01:04.000", "app", "heard", { addressed: true }),
      L("10:01:04.010", "app", "card_shown"),
    ].join("\n");
    const rows = presenceRows(readEvents(log));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ seen: 3000, how: "wake", listen: null, card: "stuck" });
  });
});
