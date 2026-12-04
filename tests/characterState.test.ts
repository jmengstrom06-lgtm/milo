// Mood matches action (free, no AI): Milo's character shows what he's really doing. Recorded event sequences
// (as App.tsx sees them: ears, routes, answers, speech, jobs, the mic, pause) are replayed through
// src/renderer/characterState.ts and the timeline the student sees is checked step by step.
import { describe, expect, it } from "vitest";
import { applyEvent, characterState, homeMood, START, timeline, type CharEvent, type CharSignals, type CharState } from "../src/renderer/characterState";
import { poseFor, type Mood } from "../src/renderer/Milo";

const S = (p: Partial<CharSignals> = {}): CharSignals => ({ ...START, mood: "idle", micLive: true, ...p });

describe("one state from the app's signals", () => {
  it.each<[Partial<CharSignals>, CharState]>([
    [{ paused: true, speaking: true, mood: "listening" }, "sleeping"],
    [{ speaking: true, job: "needs_you" }, "speaking"],
    [{ job: "needs_you", mood: "writing" }, "needs_ok"],
    [{ job: "needs_you", mood: "happy" }, "needs_ok"],
    [{ mood: "listening", working: true }, "listening"],
    [{ working: true, mood: "happy" }, "working"],
    [{ job: "running", mood: "idle" }, "working"],
    [{ mood: "looking" }, "working"],
    [{ mood: "writing" }, "working"],
    [{ mood: "thinking" }, "thinking"],
    [{ mood: "happy" }, "done"],
    [{ mood: "celebrating", job: "done" }, "done"],
    [{ mood: "idle", micLive: false }, "mic_off"],
    [{ mood: "sitting", micLive: true }, "idle"],
    [{ mood: "walking", micLive: true }, "idle"],
  ])("%j -> %s", (p, want) => expect(characterState(S(p))).toBe(want));
});

const run = (events: CharEvent[], start: Partial<CharSignals> = {}) => timeline(events, S(start));

describe("recorded sequences: the timeline the student sees", () => {
  it("a spoken question: listening, thinking, speaking, done", () => {
    expect(run([{ t: "hearing" }, { t: "route", kind: "chat" }, { t: "answer", ok: true }, { t: "say_start" }, { t: "say_end" }])).toEqual(["idle", "listening", "thinking", "done", "speaking", "done"]);
  });
  it("look at my screen: working while he looks, then speaking the answer", () => {
    expect(run([{ t: "hearing" }, { t: "route", kind: "look" }, { t: "answer", ok: true }, { t: "say_start" }, { t: "say_end" }, { t: "rest" }])).toEqual(["idle", "listening", "working", "done", "speaking", "done", "idle"]);
  });
  it("a job that needs the student's OK: working, speaking the question, needs OK until they answer, then working, done", () => {
    const ev: CharEvent[] = [
      { t: "job", status: "planning" },
      { t: "job", status: "running" },
      { t: "job", status: "needs_you" },
      { t: "say_start" },
      { t: "say_end" },
      { t: "hearing" }, // their "yes"
      { t: "job", status: "running" },
      { t: "job", status: "done" },
      { t: "say_start" },
      { t: "say_end" },
    ];
    expect(run(ev)).toEqual(["idle", "working", "needs_ok", "speaking", "needs_ok", "working", "done", "speaking", "done"]);
    // the stale ear: after the "yes" the job runs, and the character shows work, not listening
    const s = ev.slice(0, 7).reduce(applyEvent, S());
    expect(s.mood).not.toBe("listening");
  });
  it("talking to him mid-job keeps the listening pose (the fix is only for needs_you -> running)", () => {
    const ev: CharEvent[] = [{ t: "job", status: "running" }, { t: "hearing" }, { t: "job", status: "checking" }, { t: "job", status: "running" }];
    expect(run(ev)).toEqual(["idle", "working", "listening"]);
    expect(ev.reduce(applyEvent, S()).mood).toBe("listening");
  });
  it("never shows done (happy) while a job still waits for the OK", () => {
    let s = S();
    for (const e of [{ t: "job", status: "needs_you" }, { t: "nudge" }, { t: "answer", ok: true }] as CharEvent[]) {
      s = applyEvent(s, e);
      expect(characterState(s)).toBe("needs_ok");
    }
  });
  it("interrupted mid-sentence: straight to listening", () => {
    expect(run([{ t: "route", kind: "chat" }, { t: "answer", ok: true }, { t: "say_start" }, { t: "barge_in" }])).toEqual(["idle", "thinking", "done", "speaking", "listening"]);
  });
  it("heard nothing: back to idle, not stuck listening", () => {
    expect(run([{ t: "hearing" }, { t: "heard_nothing" }])).toEqual(["idle", "listening", "idle"]);
  });
  it("mic off: shows mic off when nothing else is going on, and work still shows as work", () => {
    expect(run([{ t: "mic", on: false }, { t: "route", kind: "sweep" }, { t: "answer", ok: true }, { t: "rest" }])).toEqual(["idle", "mic_off", "working", "done", "mic_off"]);
  });
  it("paused: sleeping, deaf and quiet; nothing wakes him until resumed", () => {
    const ev: CharEvent[] = [{ t: "pause", on: true }, { t: "hearing" }, { t: "say_start" }, { t: "nudge" }, { t: "pause", on: false }];
    expect(run(ev)).toEqual(["idle", "sleeping", "done"]);
    const s = ev.slice(0, 3).reduce(applyEvent, S());
    expect(s.speaking).toBe(false);
    expect(s.micLive).toBe(false);
  });
  it("a failed answer stays thinking (never celebrates a miss)", () => {
    expect(run([{ t: "route", kind: "classes" }, { t: "answer", ok: false }])).toEqual(["idle", "thinking"]);
  });
  it("speaking first (a heads-up): done pose, then speaking", () => {
    expect(run([{ t: "nudge" }, { t: "say_start" }, { t: "say_end" }])).toEqual(["idle", "done", "speaking", "done"]);
  });
});

describe("the art each state can use", () => {
  it("every mood has a pose; working moods never look idle", () => {
    const moods: Mood[] = ["idle", "walking", "jumping", "sitting", "looking", "pointing", "writing", "thinking", "happy", "celebrating", "listening", "knocking", "studying"];
    for (const m of moods) expect(poseFor(m)).toBeTruthy();
    for (const m of ["looking", "pointing", "writing", "studying", "knocking"] as Mood[]) expect(poseFor(m)).not.toBe("idle");
    expect(poseFor("thinking")).toBe("think");
    expect(poseFor("happy")).toBe("happy");
  });
});

describe("Home base's frog (homeMood)", () => {
  const base = { paused: false, online: true, dueErr: false, working: false, exam: false, dueLoaded: true, dueThisWeek: 2 };
  it.each([
    [{ paused: true, working: true }, "sleep"],
    [{ online: false }, "sleep"],
    [{ dueErr: true, working: true }, "worried"],
    [{ working: true, exam: true }, "think"],
    [{ exam: true }, "focus"],
    [{ dueThisWeek: 0 }, "happy"],
    [{ dueLoaded: false, dueThisWeek: 0 }, "wave"],
    [{}, "wave"],
  ])("%j -> %s", (p, want) => expect(homeMood({ ...base, ...p })).toBe(want));
});
