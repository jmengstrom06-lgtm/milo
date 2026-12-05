// Instant routing on the Mac (src/renderer/localRoute.ts): the commands students say most skip the AI router and
// route in well under 50 ms; anything it isn't sure of falls through to the router. Accuracy is checked against the
// router bench's own labels (evals/router.cases.ts, real things Jake said) and Jake's Dec 4 requests. No AI.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { earlyLookOk, localRoute, localControl, likelyScreen } from "../src/renderer/localRoute";
import { parse } from "../src/renderer/commands";
import { isSure, whereGoes } from "../src/renderer/exact";
import { CASES } from "../evals/router.cases";
import { lessonRoute } from "../src/main/lessonParts";

/** The whole local path for one line, timed: the control words, then the instant route. */
function timed(text: string, ctx = {}) {
  const t0 = performance.now();
  const c = localControl(text);
  const r = c ? null : localRoute(text, ctx);
  const ms = performance.now() - t0;
  return { c, r, ms };
}

const COMMON: [string, Record<string, unknown>][] = [
  // move (with direction words)
  ["Milo, move to the top left.", { kind: "move", where: "top-left" }],
  ["move to the top left of the screen", { kind: "move", where: "top-left" }],
  ["move to the direct middle of my screen", { kind: "move", where: "center" }],
  ["move to the bottom right corner", { kind: "move", where: "bottom-right" }],
  ["scoot over to the left side", { kind: "move", where: "left" }],
  ["can you move to the very top", { kind: "move", where: "top" }],
  ["move to the lower left please", { kind: "move", where: "bottom-left" }],
  ["get out of the way", { kind: "move", where: "away" }],
  ["move to the other side of the screen", { kind: "move", where: "away" }],
  // look at problem N / help me with this / teach me this page
  ["look at problem 37", { kind: "look", mode: "teach" }],
  ["Look at problem 37. Do this one for me in the background.", { kind: "look", mode: "do" }],
  ["look at question 4 and teach me how to do it", { kind: "look", mode: "teach" }],
  ["teach me problem 12", { kind: "look", mode: "teach" }],
  ["do number 5 for me", { kind: "look", mode: "do" }],
  ["help me with question 3", { kind: "look", mode: "help" }],
  ["would you teach me this page?", { kind: "look", mode: "teach" }],
  ["explain this worksheet", { kind: "look", mode: "teach" }],
  ["help me with this", { kind: "look", mode: "help", via: "own" }],
  // what's due, quiz me (App.tsx runs these on their own words: this only tells the card they're harmless)
  ["what's due today", { kind: "brief", via: "own" }],
  ["what do I have due this week", { kind: "brief", via: "own" }],
  ["what do I have due tomorrow", { kind: "brief", via: "own" }],
  ["quiz me", { kind: "quiz", via: "own" }],
];
// answered before any routing at all (micPolicy.controlWords / commands.parse instant kinds)
const CONTROL: [string, string][] = [
  ["mute", "mic_off"],
  ["stop listening", "mic_off"],
  ["Milo, quit", "quit"],
];
const INSTANT: [string, string][] = [
  ["stop", "hush"],
  ["be quiet", "hush"],
  ["open home base", "home"],
  ["say that again", "repeat"],
  ["repeat that", "repeat"],
];

describe("common commands route on the Mac, under 50 ms", () => {
  it.each(COMMON)("%s", (text, want) => {
    const { r, ms } = timed(text);
    expect(r).toMatchObject(want);
    expect(ms).toBeLessThan(50);
  });
  it.each(CONTROL)("%s -> %s (before anything else)", (text, want) => {
    const { c, ms } = timed(text);
    expect(c).toBe(want);
    expect(ms).toBeLessThan(50);
  });
  it.each(INSTANT)("%s -> instant %s (no router)", (text, kind) => {
    const t0 = performance.now();
    const intent = parse(text, { inLesson: false, awaitingAnswer: false });
    expect(intent.kind).toBe(kind);
    expect(isSure(intent, text, false)).toBe(true);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  it("next / back / repeat in a lesson are instant (the lesson's own controls)", () => {
    for (const [t, k] of [["next", "next"], ["go back", "back"], ["repeat that", "repeat"]] as const) {
      const t0 = performance.now();
      expect(lessonRoute(t, { lesson: true, multi: true, waiting: false })).toEqual({ kind: "nav", nav: { kind: k } });
      expect(performance.now() - t0).toBeLessThan(50);
    }
  });
  it("the whole list, one after another, stays far under 50 ms each (a slow Mac has room)", () => {
    const all = [...COMMON.map((c) => c[0]), ...CONTROL.map((c) => c[0])];
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) for (const t of all) timed(t);
    expect((performance.now() - t0) / (20 * all.length)).toBeLessThan(5);
  });
});

describe("which ones skip the 'Got it' card", () => {
  it("moving Milo, what's due, and teach / hint looks go at once; doing a problem keeps the card's pause", () => {
    for (const t of ["move to the top left", "get out of the way", "what's due today", "teach me problem 37", "look at problem 37", "would you teach me this page?", "help me with this"]) expect(localRoute(t)?.skipCard, t).toBe(true);
    for (const t of ["do number 5 for me", "Look at problem 37. Do this one for me in the background.", "quiz me"]) expect(localRoute(t)?.skipCard, t).toBeFalsy();
  });
});

describe("near misses fall through to the AI router (a wrong local route is worse than a slow one)", () => {
  it.each([
    "move on",
    "move to the next question",
    "move it to my stats folder",
    "move the second paragraph of my essay to the end",
    "move to the top left and then open your notes",
    "move to the bottom left and open what you can do",
    "move up a little",
    "go to the top of the page",
    "move to the top bottom",
    "look at my grades",
    "look at the chapter eight confidence intervals homework 37 and teach me the problem",
    "look at problem thirty seven",
    "teach me z-scores",
    "help me with bio",
    "explain how confidence intervals work",
    "what's the weather tomorrow",
    "open chrome and find a worksheet",
    "teach me this",
    "next",
    "go back",
  ])("%s", (text) => {
    expect(localRoute(text)).toBeNull();
  });
  it("with one of Milo's apps, research, a quiz or a lesson up, only moving himself is local", () => {
    for (const ctx of [{ kitOpen: "Milo's Sheet" }, { researchOpen: true }, { quizOpen: true }, { inLesson: true }, { toolOpen: "a timer" }]) {
      expect(localRoute("look at problem 37", ctx)).toBeNull();
      expect(localRoute("teach me this page", ctx)).toBeNull();
      expect(localRoute("move to the bottom left", ctx)).toMatchObject({ kind: "move", where: "bottom-left" });
    }
  });
});

describe("accuracy: every local answer agrees with the router bench's labels", () => {
  it("each case it answers has the expected kind (and multi-step cases are left to the router)", () => {
    let answered = 0;
    const wrong: string[] = [];
    for (const c of CASES) {
      const r = localRoute(c.say, (c.ctx ?? {}) as Record<string, unknown>);
      if (!r) continue;
      answered++;
      const kinds = Array.isArray(c.expect.kind) ? c.expect.kind : [c.expect.kind];
      if (!kinds.includes(r.kind) || c.expect.after) wrong.push(`${c.say} -> ${r.kind} (wanted ${kinds.join("|")}${c.expect.after ? ", with after" : ""})`);
    }
    expect(wrong).toEqual([]);
    expect(answered).toBeGreaterThanOrEqual(4); // it really does take the common ones off the router
  });

  // Jake's own requests on Dec 4 (session logs), with what the AI router answered then
  const DEC4: [string, string | null][] = [
    ["Move to the top left.", "move"],
    ["move to the direct middle of my screen.", "move"],
    ["move to the top left of the screen.", "move"],
    ["look at problem 37. Do this one for me in the background.", "look"],
    ["help me with this.", "look"],
    ["would you teach me this page?", "look"],
    ["teach me how to do this.", null], // the router said look/teach; not one of the sure shapes: left to it
    ["Look at the chapter eight confidence and enrolls homework 37 in teach me the problem.", null],
    ["Would you make me a study guide for my next exam and stats?", null],
    ["am I signed into d two l right now?", null],
    ["look over the paper I've opened in my Google Docs.", null],
  ];
  it.each(DEC4)("%s", (text, kind) => {
    const r = localRoute(text);
    if (kind === null) expect(r).toBeNull();
    else expect(r?.kind).toBe(kind);
  });

  it("the instant decisions the app already makes are unchanged (top 30 still route where they did)", () => {
    expect(whereGoes("help me with this")).toBe("instant:handle");
    expect(whereGoes("explain number 3")).toBe("router"); // the words alone; the local route is a separate layer
    expect(whereGoes("what's due this week")).toBe("radar:list");
  });
});

describe("the screenshot is taken early only for requests about the screen", () => {
  it.each([
    ["look at problem 37", true],
    ["help me with this problem", true],
    ["teach me this page", true],
    ["move to the top left", false],
    ["what's due today", false],
    ["what's the weather tomorrow", false],
    ["edit my paper", false],
  ])("%s -> %s", (text, want) => {
    expect(likelyScreen(text as string)).toBe(want);
  });
});

describe("the app asks the local route first", () => {
  const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
  it("getRoute answers from localRoute before calling the AI router, and tells the card at once", () => {
    const body = app.slice(app.indexOf("const getRoute = (text: string) => {"), app.indexOf("const pendingTask = useRef"));
    expect(body).toMatch(/localRoute\(text, ctx[\s\S]*window\.milo\.route\(text, ctx\)/);
    expect(body).toMatch(/routeKnown\.current\.set\(key, \{ kind: local\.kind/);
    expect(body).toMatch(/sw\.mark\("route_done", \{ how: local \? "local" : "ai"/);
  });
  it("Milo-only commands skip the card; the router is started the moment the words are final", () => {
    expect(app).toMatch(/!!loc\?\.skipCard\)\) \{/);
    expect(app).toMatch(/if \(!unfinished\) getRoute\(text\);/);
  });
});

// Integration review, Dec 5 2026: the do-mode locate call sends the screen to the cloud. While a card counts down it
// may start early only for a line surely the student's, and never before they OK a card that needs it.
describe("early do-mode look: only for a trusted line, never before the OK", () => {
  it("the rule (pure)", () => {
    expect(earlyLookOk({ trusted: true, needsOk: false })).toBe(true);
    expect(earlyLookOk({ trusted: false, needsOk: false })).toBe(false); // a go-ahead or follow-up line: anyone near the mic
    expect(earlyLookOk({ trusted: true, needsOk: true })).toBe(false);
    expect(earlyLookOk({ trusted: false, needsOk: true })).toBe(false);
  });
  it("startEarly checks it before lookPrepare", () => {
    const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
    const body = app.slice(app.indexOf("function startEarly("), app.indexOf("function confirmPending("));
    const gate = body.indexOf("const lookOk = earlyLookOk({ trusted: turnTrusted.current, needsOk: !!pendingRef.current?.needsOk });");
    const held = body.indexOf("if (!lookOk) return");
    expect(held).toBeGreaterThan(body.indexOf('if (loc?.kind === "look" && loc.mode === "do") {'));
    expect(held).toBeLessThan(body.indexOf("lookPrepare?.("));
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(body.indexOf("lookPrepare?.("));
  });
});
