import { describe, expect, it } from "vitest";
import { withoutClaims } from "../src/main/commit";
import { JOB_YES, parseAnswer, yesOrNo } from "../src/renderer/decide";

// After the review of ba04098 (Dec 24): usual ways to say "not now" that still ran the job. The same on main.
const OPEN = ["ok", "yes", "yeah", "sure"];
const HOLD = [
  "let me check first", "but check it first", "but show me first", "let me see it first", "let me look at it", "let me read it over", "let me think", "let me think about it", "I need to check it first",
  "in a little bit", "in a few", "in a few minutes", "in a little while", "soon", "maybe", "I'll think about it", "I guess maybe later",
];
const OFF = ["nevermind", "never mind", "nvm"];
const STILL_YES = ["", "please", "that works", "go ahead", "do it", "thanks", "sounds good", "let's do it", "let me know when it's done", "tell me when it's done", "as soon as possible", "first thing on the list"];
describe("not now, or not at all, is no yes", () => {
  it.each(OPEN.flatMap((o) => HOLD.map((h) => `${o} ${h}`)))("held: %s", (l) => {
    expect(yesOrNo(l, JOB_YES)).toBe("later");
    expect(parseAnswer(l)).not.toBe("yes");
  });
  it.each(OPEN.flatMap((o) => OFF.map((h) => `${o} ${h}`)))("off: %s", (l) => {
    expect(yesOrNo(l, JOB_YES)).toBe("no");
    expect(parseAnswer(l)).not.toBe("yes");
  });
  it.each([...new Set(OPEN.flatMap((o) => STILL_YES.map((h) => `${o} ${h}`.trim())))])("still a yes: %s", (l) => expect(yesOrNo(l, JOB_YES)).toBe("yes"));
});
describe("speed", () => {
  it.each(["A. ", "I emailed Sam. ", "I sent it, and "])("withoutClaims on 40,000 characters of %j", (w) => {
    const t = w.repeat(Math.ceil(40_000 / w.length));
    const t0 = performance.now();
    withoutClaims(t);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});
