// "slow down" / "talk faster" (Dec 9): one setting for all three voices, steps that stop at the ends, and only the
// whole ask counts (never "slow down the video").
import { describe, expect, it } from "vitest";
import { elevenSpeed, sayRate, setTalkSpeed, speedLine, stepSpeed, talkSpeed, TALK_SPEEDS } from "../src/main/talkSpeed";
import { parse, talkSpeedAsked } from "../src/renderer/commands";
import { localCommand } from "../src/main/wakeGate";

describe("talk speed", () => {
  it("steps one at a time and stops at the ends", () => {
    expect(stepSpeed(1, -1)).toBe(0.9);
    expect(stepSpeed(0.9, -1)).toBe(0.8);
    expect(stepSpeed(0.8, -1)).toBe(0.8);
    expect(stepSpeed(1.2, 1)).toBe(1.2);
    expect(stepSpeed(0.8, 0)).toBe(1);
    expect(stepSpeed(NaN, 1)).toBe(1.1); // (a bad saved value counts as normal)
  });
  it("normal is exactly how he talked before", () => {
    expect(elevenSpeed(1)).toBe(1.05);
    expect(sayRate(1)).toBe(185);
    for (const s of TALK_SPEEDS) {
      expect(elevenSpeed(s)).toBeGreaterThanOrEqual(0.7);
      expect(elevenSpeed(s)).toBeLessThanOrEqual(1.2);
    }
  });
  it("only a valid step is ever set", () => {
    setTalkSpeed(0.9);
    expect(talkSpeed()).toBe(0.9);
    setTalkSpeed(3);
    setTalkSpeed("fast");
    expect(talkSpeed()).toBe(0.9);
    setTalkSpeed(1);
  });
  it("says what changed", () => {
    expect(speedLine(1, 0.9, -1)).toBe("Okay, slower.");
    expect(speedLine(0.8, 0.8, -1)).toBe("That's as slow as I go.");
    expect(speedLine(1.2, 1.2, 1)).toBe("That's as fast as I go.");
    expect(speedLine(0.8, 1, 0)).toBe("Okay, back to normal speed.");
  });
});

describe("asking for it", () => {
  it("the whole ask, with or without his name", () => {
    for (const s of ["Slow down.", "Milo, slow down", "Can you talk slower please", "Milo, you're talking too fast", "Not so fast."]) expect(talkSpeedAsked(s), s).toBe(-1);
    for (const s of ["Talk faster.", "Milo, you can talk faster", "Speak a little faster"]) expect(talkSpeedAsked(s), s).toBe(s === "Speak a little faster" ? null : 1);
    expect(talkSpeedAsked("Milo, normal speed")).toBe(0);
  });
  it("not other things", () => {
    for (const s of ["slow down the video", "we talked faster than her", "the car was going too fast", "speed it up", "go faster"]) expect(talkSpeedAsked(s), s).toBeNull();
    expect(parse("go faster", { inLesson: true } as never).kind).toBe("skip"); // (unchanged: skip ahead)
    expect(parse("slow down", {} as never)).toEqual({ kind: "talk_speed", dir: -1 });
  });
  it("in a lesson, without his name, on this Mac", () => {
    const lesson = { lesson: true, waiting: false };
    expect(localCommand("Slow down.", lesson)).toBe("cmd:slower");
    expect(localCommand("You're talking too fast.", lesson)).toBe("cmd:slower");
    expect(localCommand("Talk faster.", lesson)).toBe("cmd:faster");
    expect(localCommand("Slow down.", null)).toBeNull(); // no lesson: needs his name
    expect(localCommand("slow down the video", lesson)).toBeNull();
  });
});

import { isSure } from "../src/renderer/exact";
describe("Dec 9 review", () => {
  it("'Milo, slow down' runs right away, not through the AI router", () => {
    for (const inLesson of [false, true]) expect(isSure(parse("slow down", { inLesson } as never), "slow down", inLesson)).toBe(true);
  });
  it("long lead-ins and other ways to say it", () => {
    for (const s of ["Milo, can you please slow down", "um can you please talk slower", "could you go slower", "slow down please thanks"]) expect(talkSpeedAsked(s), s).toBe(-1);
    expect(talkSpeedAsked("you're too slow")).toBe(1);
    expect(talkSpeedAsked("too slow")).toBe(1);
    for (const s of ["talk normally", "speak normally", "back to normal speed"]) expect(talkSpeedAsked(s), s).toBe(0);
  });
  it("a bare 'slower' may be the answer he asked for", () => {
    expect(parse("slower", { inLesson: true, awaitingAnswer: true } as never).kind).not.toBe("talk_speed");
    expect(localCommand("Slower.", { lesson: true, waiting: true })).toBeNull();
    expect(localCommand("Slow down.", { lesson: true, waiting: true })).toBe("cmd:slower");
  });
});
