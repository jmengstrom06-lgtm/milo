// Email round 3 (last): Q1 (parseAnswer's refusals), Q2 (jobVoice = main's pattern plus one check), and the added mail
// hosts. Q1 and Q2 are compared with main. Tests only: the builder never edits them.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as commit from "../src/main/commit";
import { parseAnswer } from "../src/renderer/decide";
import { declOf, evalApp, mount } from "./emailYouSendHarness";
import { mainParseAnswer } from "./emailYouSendMainFrozen";

const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();

// ---- Q1 --------------------------------------------------------------------------------------------------------------
describe("Q1: 'cancel' and a separate 'no' take no yes away", () => {
  const YES = ["yes", "yeah", "sure", "ok", "okay", "go ahead", "sounds good", "do it", "please", "absolutely", "of course", "yep"];
  const TAILS = [
    "no worries", "no rush", "no problem", "no pressure", "no hurry", "no doubt", "no biggie", "cancel the meeting",
    "cancel my alarm", "cancel my class", "there's no rush", "why not", "with no title",
  ];
  // (Dec 24, E1: "yes, cancel it" takes the yes back, "yes, cancel the meeting" names what to do)
  const ALL = YES.flatMap((y) => TAILS.map((t) => `${y} ${t}`)).filter((l) => mainParseAnswer(l) === "yes");
  it("compared with main", () => {
    expect(ALL.length).toBeGreaterThan(100);
    expect(ALL.filter((l) => parseAnswer(l) !== "yes")).toEqual([]);
  });
  it.each(["sure, no worries", "yes, no rush", "yes cancel my alarm", "ok cancel the meeting", "sure why not"])("yes: '%s'", (l) => expect(parseAnswer(l)).toBe("yes"));
  it.each(["no", "no thanks", "cancel", "cancel that", "no, don't", "sure, not today", "yes don't", "ok stop", "sure, never", "yeah you shouldn't"])("no: '%s'", (l) => expect(parseAnswer(l)).toBe("no"));
  it.each(["yes cancel it", "ok cancel that"])("E1, not a yes: '%s'", (l) => expect(parseAnswer(l)).not.toBe("yes"));
  it.each(["sure, no, later", "yes, no, wait"])("still not a yes: '%s'", (l) => expect(parseAnswer(l)).not.toBe("yes"));
});

// ---- Q2 --------------------------------------------------------------------------------------------------------------
const MAIN_APPROVE = /^(yes|yeah|yep|sure|go ahead|do it|ok(ay)?|submit( it)?|turn (it|this) in|hand it in|send it|approved?)\b/;
const MAIN_GO_ON = /^(keep going|continue|resume|go on|carry on|pick (it |that )?(back )?up|finish (it|that|the job|what you were doing)|try again)\b/;
/** parseAnswer's delay and refusal words (Q1). */
const HELD = /\bnot\b|n't\b|\bnever\b|\bstop\b|\bwait\b|\bhold on\b|\bhang on\b|\blater\b|\bin (?:an hour|a minute|a bit)\b/;
/** (not pinned either way: whether "first", "after", "before", "to Bob too", "and cc" count as a delay) */
const OPEN_POINT = /\bfirst\b|\bafter\b|\bbefore\b|\bto \w+ (?:too|also|as well)\b|\band (?:cc|also|add|tell)\b/;
const held = (t: string) => HELD.test(t.replace(/\bwhy not\b/g, ""));

const STARTS = [
  "yes", "yeah", "yep", "sure", "go ahead", "do it", "ok", "okay", "submit", "submit it", "turn it in", "turn this in", "hand it in", "send it", "approve", "approved",
  "keep going", "continue", "resume", "try again", "no", "nope", "please", "sounds good", "absolutely", "ya", "wait", "don't",
];
const ENDS = [
  "", "please", "Milo", "now", "no worries", "no rush", "why not", "cancel the other one", "but change nothing", "actually yes", "instead of me",
  "and submit the whole form for me please", "I'm signed in", "I'm in", "that's the right one for sure thank you", "to Bob", "it looks great to me so do that",
  "later", "tomorrow", "tonight", "in an hour", "in a minute", "in a bit", "not yet", "don't", "never", "wait", "hold on", "hang on", "stop", "I can't",
];
const LINES = [...new Set(STARTS.flatMap((a) => ENDS.map((b) => `${a}, ${b}`.replace(/, $/, "")))), "ok I'm signed in", "okay all set", "sure, later", "please don't"];

afterEach(() => void vi.useRealTimers());
describe("Q2: jobVoice approves what main approves, unless the line holds a delay or a refusal", () => {
  const run = async () => {
    const w = await mount();
    const calls: unknown[] = [];
    (w.env.window as { milo: Record<string, unknown> }).milo.jobResume = async (a: unknown) => void calls.push(a);
    const jobVoice = evalApp(declOf("jobVoice")!.replace(/^const jobVoice = /, "").replace(/;\s*$/, ""), w.env, w.missing) as (t: string) => boolean;
    return (line: string) => {
      calls.length = 0;
      w.env.jobRef = { current: { id: "j1", status: "needs_you", updatedAt: Date.now(), steps: [] } };
      jobVoice(line);
      return [...calls];
    };
  };
  it("the list is long and has both kinds", () => {
    expect(LINES.length).toBeGreaterThan(600);
    expect(LINES.filter((l) => MAIN_APPROVE.test(norm(l)) && !held(norm(l))).length).toBeGreaterThan(200);
    expect(LINES.filter((l) => MAIN_APPROVE.test(norm(l)) && held(norm(l))).length).toBeGreaterThan(150);
    expect(LINES.filter((l) => OPEN_POINT.test(norm(l)))).toEqual([]);
  });
  it("no delay or refusal word: exactly what main does (approve, keep going, or nothing)", async () => {
    const say = await run();
    const off = LINES.filter((l) => !held(norm(l))).flatMap((l) => {
      // (Dec 24, E2: a yes that says tomorrow or tonight approves nothing. E3: "okay, Milo" only calls him)
      const want = /^ok(ay)? milo$/.test(norm(l)) ? [] : MAIN_APPROVE.test(norm(l)) && /\b(tomorrow|tonight)\b/.test(norm(l)) ? [] : MAIN_APPROVE.test(norm(l)) ? [true] : MAIN_GO_ON.test(norm(l)) ? [false] : [];
      const got = say(l);
      return JSON.stringify(got) === JSON.stringify(want) ? [] : [`${l}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`];
    });
    expect(off).toEqual([]);
  });
  it("a delay or a refusal word: nothing is approved", async () => {
    const say = await run();
    expect(LINES.filter((l) => held(norm(l)) && say(l).includes(true))).toEqual([]);
  });
});

// ---- mail hosts -------------------------------------------------------------------------------------------------------
const sendsEmail = (l: string, u: string) => (commit as unknown as { sendsEmail: (l: string, u: string) => boolean }).sendsEmail(l, u);
describe("round 3 mail hosts", () => {
  it.each([
    "https://us.mail.yahoo.com/d/folders/1", "https://uk.mail.yahoo.com/d/compose/1", "https://beta.icloud.com/mail/",
    "https://outlook.office.com.mcas.ms/mail/", "https://outlook.office365.com.mcas.ms/mail/inbox", "https://outlook.live.com.mcas.ms/mail/0/",
  ])("mail: %s", (u) => expect(sendsEmail("Send", u)).toBe(true));
  it.each([
    "https://outlook.office.com/calendar/view/week", "https://outlook.live.com/calendar/0/view/month", "https://outlook.office365.com/calendar/item/x",
    "https://outlook.office.com.mcas.ms/calendar/view/week", "https://beta.icloud.com/notes/", "https://mail.yahoo.com.evil.com/", "https://us.mail.yahoo.com.evil.com/",
    "https://notmail.yahoo.com/", "https://outlook.office.com.mcas.ms.evil.com/mail/", "https://docs.google.com.mcas.ms/forms/d/x",
  ])("not mail: %s", (u) => expect(sendsEmail("Send", u)).toBe(false));
});
