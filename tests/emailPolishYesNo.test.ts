// Email polish P3: yes / no lines, the answer decided by hand as a person would and by these rules. Tests only.
//   yes: a yes word, alone or with words that only add to the yes ("I don't care", "you don't need to ask", "add it");
//        or "no problem" / "no worries" followed by the go-ahead.
//   not yes: a refusal, or a yes followed by a refusal, a "no", a "wait" or a "later".
// parseAnswer (the calendar) and App's own jobVoice (a waiting job) must agree with it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAnswer } from "../src/renderer/decide";
import { declOf, evalApp, mount } from "./emailYouSendHarness";

const words = (l: string) => l.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, " ").trim().split(/\s+/);

const OPENERS = ["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "go ahead", "do it"];
const YES_TAILS = [
  "", "add it", "please add it", "put it in", "go ahead and add it", "please", "please do", "that works", "sounds good",
  "why not", "I don't see why not", "don't stop", "not a problem", "no problem", "no worries",
  "I don't care", "I don't mind", "you don't need to ask", "I can't wait", "don't ask again", "it isn't a problem",
  "I dont care", "I dont mind", "you dont need to ask", "I cant wait", "dont ask again", "it isnt a problem", "dont stop",
];
const YES_BASE = [
  ...OPENERS.flatMap((o) => YES_TAILS.map((t) => `${o} ${t}`.trim())),
  ...["no problem", "no worries"].flatMap((a) => ["go ahead", "add it", "do it", "put it in", "yes", "yes add it"].map((b) => `${a}, ${b}`)),
].filter((l) => words(l).length <= 6);

const REFUSALS = [
  "please dont", "please don't", "dont", "don't", "nah dont", "nah don't", "no", "nope", "nah", "no thanks", "no don't", "no dont",
  "cancel", "never mind", "stop", "wait", "hold on", "not yet", "not now", "later", "don't add it", "dont add it", "dont do it",
  "please dont add it", "please don't add it", "please do not", "no wait", "no, not yet", "nah, not now", "no problem, but not yet",
  "no, don't add it", "absolutely not", "of course not", "no, later",
];
const HOLDS = [
  "no wait", "not yet", "but later", "wait", "hold on", "later", "don't", "dont", "never mind", "no", "not now", "stop",
  "no dont", "but not yet", "don't add it", "dont do that", "but don't", "no don't", "wait no", "hang on", "please don't", "please dont",
];
const HELD_BASE = ["yes", "yeah", "yep", "sure", "ok", "okay", "go ahead", "do it"].flatMap((o) => HOLDS.map((h) => `${o}, ${h}`)).filter((l) => words(l).length <= 6);
const OTHER = [
  "what time is it", "open spotify", "who is that", "what's due tonight", "show me my grades", "where is the library", "how are you",
  "read my last email", "what did she say", "that movie was great", "I need to study", "tell me a joke", "what's on my calendar",
];
const NOT_BASE = [...REFUSALS, ...HELD_BASE, ...OTHER];

// the same line as speech-to-text may write it: after his name, capitalized with a period, a curly apostrophe
const forms = (l: string) => [l, `Milo, ${l}`, `${l[0].toUpperCase()}${l.slice(1)}.`, ...(l.includes("'") ? [l.replace(/'/g, "’")] : [])];
const YES = [...new Set(YES_BASE.flatMap(forms))];
const NOT = [...new Set(NOT_BASE.flatMap(forms))];
const NAMED = ["sure I don't care", "yes you don't need to ask", "yes I can't wait", "yes don't ask again", "yes it isn't a problem", "yeah why not", "no problem, go ahead", "no worries, add it"];
const NAMED_NOT = ["please dont", "please don't", "dont", "nah dont", "yes no wait", "yes, not yet", "yes but later", "yes wait"];

describe("P3: the calendar's answer (parseAnswer)", () => {
  it("at least 600 lines", () => expect(YES.length + NOT.length).toBeGreaterThanOrEqual(600));
  it.each(NAMED)("the spec's yes: '%s'", (l) => expect(parseAnswer(l)).toBe("yes"));
  it.each(NAMED_NOT)("the spec's not-yes: '%s'", (l) => expect(parseAnswer(l)).not.toBe("yes"));
  it("every yes line is yes", () => expect(YES.filter((l) => parseAnswer(l) !== "yes").map((l) => `${l} -> ${parseAnswer(l)}`)).toEqual([]));
  it("no refusal, hold or other line is yes", () => expect(NOT.filter((l) => parseAnswer(l) === "yes")).toEqual([]));
});

describe("P3: a waiting job (jobVoice) reads them the same way", () => {
  afterEach(() => void vi.useRealTimers());
  const voice = async () => {
    const w = await mount();
    const calls: unknown[] = [];
    (w.env.window as { milo: Record<string, unknown> }).milo.jobResume = async (a: unknown) => void calls.push(a);
    const jobVoice = evalApp(declOf("jobVoice")!.replace(/^const jobVoice = /, "").replace(/;\s*$/, ""), w.env, w.missing) as (t: string) => boolean;
    return (line: string) => {
      calls.length = 0;
      w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
      jobVoice(line);
      return calls.includes(true);
    };
  };
  // (the job's own opening words, and "no problem / no worries": other openers, as "yup", are not pinned for jobs)
  const OPENS = /^(yes|yeah|yep|sure|go ahead|do it|ok(ay)?|no (problem|worries))\b/i;
  it.each(NAMED)("the spec's yes: '%s'", async (l) => expect((await voice())(l)).toBe(true));
  it.each(NAMED_NOT)("the spec's not-yes: '%s'", async (l) => expect((await voice())(l)).toBe(false));
  it("every yes line approves", async () => {
    const say = await voice();
    const all = YES.filter((l) => OPENS.test(l));
    expect(all.length).toBeGreaterThan(400);
    expect(all.filter((l) => !say(l))).toEqual([]);
  });
  it("no refusal, hold or other line approves", async () => {
    const say = await voice();
    expect(NOT.filter((l) => say(l))).toEqual([]);
  });
});
