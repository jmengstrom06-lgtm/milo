// Email and calendar polish, last round (E1 to E7): a yes with anything in it that takes it back or puts it off is no
// yes. yesOrNo, parseAnswer, newTime, withoutClaims and App's own jobVoice. Tests only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutClaims } from "../src/main/commit";
import { JOB_YES, parseAnswer, yesOrNo } from "../src/renderer/decide";
import { newTime } from "../src/renderer/eventTime";
import { declOf, evalApp, mount } from "./emailYouSendHarness";

const OPENERS = ["yes", "yeah", "sure", "ok", "go ahead", "do it", "submit it", "send it"];
/** The calendar's yes words have no "submit". */
const calOpener = (l: string) => !/^(milo,? )?submit\b/i.test(l);
const lines = (tails: string[]) => OPENERS.flatMap((o) => tails.map((t) => `${o}, ${t}`));
/** The same line as speech-to-text may write it. */
const forms = (l: string) => [
  ...new Set([l, `Milo, ${l}`, l.replace(/[.,!?]/g, ""), `${l[0].toUpperCase()}${l.slice(1)}.`, l.replace(/'/g, "’")]),
];
const words = (l: string) => l.replace(/^milo,? /i, "").replace(/[^a-z'’ ]+/gi, " ").trim().split(/\s+/).length;

const voice = async () => {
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
afterEach(() => void vi.useRealTimers());

/** Every form of every line gets `want` from the job's rule and the calendar's; no held one is a yes anywhere. */
const held = (name: string, tails: string[], want: "no" | "later") =>
  describe(name, () => {
    const all = lines(tails).flatMap(forms);
    it("the waiting job's rule", () => expect(all.filter((l) => yesOrNo(l, JOB_YES) !== want).map((l) => `${l} -> ${yesOrNo(l, JOB_YES)}`)).toEqual([]));
    it("the calendar's rule", () => expect(all.filter(calOpener).filter((l) => yesOrNo(l) !== want).map((l) => `${l} -> ${yesOrNo(l)}`)).toEqual([]));
    it("parseAnswer is never yes", () => expect(all.filter((l) => parseAnswer(l) === "yes")).toEqual([]));
    it("jobVoice approves nothing", async () => {
      const say = await voice();
      expect(all.filter((l) => say(l).includes(true))).toEqual([]);
    });
  });

held("E1: a take-back is a no", [
  "cancel", "cancel that", "cancel it", "delete it", "delete that", "remove it", "undo that", "forget it", "discard it", "discard the draft",
  "change it", "instead send mine", "scratch that", "leave it", "I'll do it", "do it myself", "actually cancel",
], "no");

held("E1: a delay is 'later'", [
  "later", "but later", "wait", "wait a second", "hold on", "hold off", "hang on", "in an hour", "in a minute", "in a bit", "in a sec",
  "in a while", "one second", "just a minute", "a moment",
], "later");

held("E1: a condition is 'later'", [
  "if it's right", "if the grade shows", "if Sam agrees", "unless it's wrong", "unless I say so", "once I read it", "once it's checked",
  "until I look", "when I'm back", "when class ends", "after class", "after I read it", "before you check", "before class",
  "as long as it's free", "only when I say", "only if it works", "if that's right",
], "later");

describe("E1: harmless words are still a yes", () => {
  const HARMLESS = [
    "if you can", "if you want", "if you like", "if that's ok", "if you don't mind", "when you're ready", "whenever you're ready",
    "when you can", "when you get a chance", "once and for all", "no changes", "nothing to change", "before I forget",
    "please", "why not", "don't stop", "sounds good", "no worries",
  ];
  const all = lines(HARMLESS).flatMap(forms);
  it("the waiting job", () => expect(all.filter((l) => yesOrNo(l, JOB_YES) !== "yes").map((l) => `${l} -> ${yesOrNo(l, JOB_YES)}`)).toEqual([]));
  it("the calendar", () => expect(all.filter(calOpener).filter((l) => yesOrNo(l) !== "yes").map((l) => `${l} -> ${yesOrNo(l)}`)).toEqual([]));
  it("parseAnswer, for the lines of 6 words or less", () =>
    expect(all.filter(calOpener).filter((l) => words(l) <= 6 && parseAnswer(l) !== "yes")).toEqual([]));
  it("jobVoice approves", async () => {
    const say = await voice();
    expect(all.filter((l) => JSON.stringify(say(l)) !== "[true]")).toEqual([]);
  });
});

const NOT_NOW = [
  "tomorrow", "tonight", "on Friday", "Monday", "next week", "next month", "at noon", "at midnight", "this afternoon", "this evening",
  "in the morning", "at 5", "at five", "in 10 minutes", "in two hours", "in two days", "December 5", "on January 12", "Saturday", "tomorrow at 5",
];
const STILL_NOW = [
  "now", "right now", "today", "asap", "on time", "one more time", "the 5 page one", "part 2", "for Friday", "due tomorrow",
  "the one due tomorrow", "the essay for Friday", "do part 2 now",
];
describe("E2: a waiting job is never run now when he said when", () => {
  const later = lines(NOT_NOW).flatMap(forms);
  const now = lines(STILL_NOW).flatMap(forms);
  it("a time that is not now is 'later'", () =>
    expect(later.filter((l) => yesOrNo(l, JOB_YES) !== "later").map((l) => `${l} -> ${yesOrNo(l, JOB_YES)}`)).toEqual([]));
  it("jobVoice approves nothing for it, and resumes nothing", async () => {
    const say = await voice();
    expect(later.filter((l) => say(l).length)).toEqual([]);
  });
  it("PINS: now, or a day that names the work, is a yes", () =>
    expect(now.filter((l) => yesOrNo(l, JOB_YES) !== "yes").map((l) => `${l} -> ${yesOrNo(l, JOB_YES)}`)).toEqual([]));
  it("PINS: jobVoice approves those", async () => {
    const say = await voice();
    expect(now.filter((l) => JSON.stringify(say(l)) !== "[true]")).toEqual([]);
  });
  it("PINS: the calendar keeps its own rule for times", () => {
    const cal = lines(["tomorrow", "tonight", "on Friday", "at 5", "at noon", "next week", "Monday"]).filter(calOpener);
    expect(cal.filter((l) => yesOrNo(l) !== "yes")).toEqual([]);
    expect(cal.filter((l) => parseAnswer(l) !== "yes")).toEqual([]);
  });
});

describe("E3: 'okay Milo' calls him", () => {
  const CALLS = [
    "okay Milo", "ok Milo", "Okay, Milo.", "Ok Milo!", "OK MILO", "okay, Milo", "ok, milo", "Okay Milo?", "ok Mylo", "okay Mylo.",
    "Ok, Milo...", "okay milo!",
  ];
  const YES = [
    "yes Milo", "Yes, Milo.", "yes milo", "YES MILO", "yes, Milo!", "yes Mylo", "okay yes Milo", "ok yes Milo", "ok do it Milo",
    "okay go ahead Milo", "sure Milo", "go ahead Milo", "submit it Milo",
  ];
  it("no yes, for the job or the calendar", () => {
    expect(CALLS.filter((l) => yesOrNo(l, JOB_YES) === "yes")).toEqual([]);
    expect(CALLS.filter((l) => parseAnswer(l) === "yes")).toEqual([]);
  });
  it("jobVoice approves nothing", async () => {
    const say = await voice();
    expect(CALLS.filter((l) => say(l).includes(true))).toEqual([]);
  });
  it("PINS: 'yes Milo' is a yes", async () => {
    expect(YES.filter((l) => yesOrNo(l, JOB_YES) !== "yes")).toEqual([]);
    const say = await voice();
    expect(YES.filter((l) => JSON.stringify(say(l)) !== "[true]")).toEqual([]);
  });
});

describe("E4: somebody else's calendar is no yes (the calendar only)", () => {
  const THEIRS = [
    "yes on Sam's calendar", "add it to my mom's calendar", "yes, Sam's calendar", "sure, on his calendar", "yeah on her calendar",
    "ok on their calendar", "add it to Dad's calendar", "go ahead, Alex's calendar", "yes on my dad's calendar", "do it on Kim's calendar",
    "yes put it on the team's calendar", "add it to Sam's Google calendar", "yes to my roommate's calendar", "sure, mom's calendar",
    "yes add it to his calendar",
  ];
  const MINE = [
    "yes on my calendar", "add it to my calendar", "yes, the calendar", "sure, on the calendar", "yeah my calendar", "ok, my Google calendar",
    "yes on my Google calendar", "add it to the calendar", "go ahead, my calendar", "yes put it on my calendar", "do it, my calendar",
    "yes to the calendar", "sure, add it to my calendar",
  ];
  it("theirs is null", () => {
    const all = THEIRS.flatMap(forms);
    expect(all.filter((l) => yesOrNo(l) !== null).map((l) => `${l} -> ${yesOrNo(l)}`)).toEqual([]);
    expect(all.filter((l) => parseAnswer(l) !== null)).toEqual([]);
  });
  it("PINS: mine stays a yes", () => {
    const all = MINE.flatMap(forms);
    expect(all.filter((l) => yesOrNo(l) !== "yes").map((l) => `${l} -> ${yesOrNo(l)}`)).toEqual([]);
    expect(all.filter((l) => words(l) <= 6 && parseAnswer(l) !== "yes")).toEqual([]);
  });
});

describe("E5: what leans on the claim goes with it", () => {
  const LEANS = [
    "he got it", "she has it", "they received it", "it is in her inbox", "it's in his inbox", "that should help", "this went fine",
    "he'll reply soon", "she's seen it", "they're looking now", "it looks good", "Sam got it", "Mom has it", "Dr. Lee received it",
    "Jordan sees it now", "Priya was told the plan", "I told him the plan", "I told her about Friday",
  ];
  it.each(LEANS)("'I emailed Sam and %s.'", (t) => expect(withoutClaims(`I emailed Sam and ${t}.`)).toBe(""));
  it("the sentences around it stay", () =>
    expect(withoutClaims("Your class is at 9. I emailed Sam and he got it. Your lab is Monday.")).toBe("Your class is at 9. Your lab is Monday."));
  const STANDS: [string, string][] = [
    ["I put the review on your calendar", "I put the review on your calendar."],
    ["put the essay on your list", "I put the essay on your list."],
    ["I added dinner to your list", "I added dinner to your list."],
    ["your class is at 9", "Your class is at 9."],
    ["your quiz is Friday", "Your quiz is Friday."],
    ["your lab starts at 3", "Your lab starts at 3."],
    ["the essay is due Monday", "The essay is due Monday."],
    ["the review is on your list", "The review is on your list."],
    ["saved the notes", "I saved the notes."],
    ["I booked the study room", "I booked the study room."],
    ["I set a reminder for 8", "I set a reminder for 8."],
    ["your meeting is at noon", "Your meeting is at noon."],
  ];
  it.each(STANDS)("PINS: 'I emailed Sam and %s.' keeps it", (t, want) => expect(withoutClaims(`I emailed Sam and ${t}.`)).toBe(want));
});

describe("E6: 'next' plus the event's own weekday is a week later", () => {
  // Wed Dec 30, 2026; the events are Thu Dec 31 to Tue Jan 5
  const NOW = new Date(2026, 11, 30, 10, 0, 0).getTime();
  const EVENTS: [string, string, string][] = [
    ["Thursday", "2026-12-31T19:00:00", "2027-01-07T19:00:00"],
    ["Friday", "2027-01-01T19:00:00", "2027-01-08T19:00:00"],
    ["Saturday", "2027-01-02T19:00:00", "2027-01-09T19:00:00"],
    ["Sunday", "2027-01-03T19:00:00", "2027-01-10T19:00:00"],
    ["Monday", "2027-01-04T19:00:00", "2027-01-11T19:00:00"],
    ["Tuesday", "2027-01-05T19:00:00", "2027-01-12T19:00:00"],
  ];
  const NEXT = EVENTS.flatMap(([d, start, later]) => [`yes next ${d}`, `Sure, next ${d}.`, `Milo, yeah next ${d.toLowerCase()}`].map((l) => [l, start, later]));
  it.each(NEXT)("'%s' (%s) asks with %s", (l, start, later) => {
    const r = newTime(l, { title: "Dinner", start }, NOW);
    expect(r?.kind).toBe("new");
    expect(r?.kind === "new" && r.ev.start).toBe(later);
    expect(r?.kind === "new" && r.line).toMatch(/instead\?$/);
  });
  const SAME = EVENTS.flatMap(([d, start]) => [`yes this ${d}`, `yes ${d}`, `Sure, this ${d}.`].map((l) => [l, start]));
  it.each(SAME)("PINS: '%s' (%s) is the same day", (l, start) => expect(newTime(l, { title: "Dinner", start }, NOW)).toEqual({ kind: "same" }));
});

describe("E7: no pattern gets slow", () => {
  const fill = (s: string) => s.repeat(Math.ceil(40_000 / s.length)).slice(0, 40_000);
  const BIG = [
    "yes ", "yes if you ", "yes as long as ", "yes when you ", "yes in the ", "yes at ", "yes next ", "yes on my ", "yes mom's ", "yes a ",
    "yes, ", "yes don't ", "ok milo ", "a", " ", "'s ", "yes if ",
  ].map((s) => `yes ${fill(s)}`);
  const ev = { title: "Dinner", start: "2027-01-05T19:00:00" };
  it.each(BIG.map((s) => [s.slice(0, 24), s]))("'%s...'", (_n, s) => {
    for (const run of [() => yesOrNo(s, JOB_YES), () => yesOrNo(s), () => parseAnswer(s), () => newTime(s, ev, new Date(2027, 0, 2).getTime())]) {
      const t = performance.now();
      run();
      expect(performance.now() - t).toBeLessThan(200);
    }
  });
});
