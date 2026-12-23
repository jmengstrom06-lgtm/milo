// Email for launch, M8 (a yes must be a yes all the way), M9 (reconnect phrases) and M11 (one app open or close
// waits 1 s). Pure. Tests only: the builder never edits them.
import { describe, expect, it } from "vitest";
import { parseAnswer, parseGoogle } from "../src/renderer/decide";
import { AUTO_GO_CHANGE_MS, AUTO_GO_MS, autoGoMs, cardStep, type Card } from "../src/renderer/listenFlow";

describe("M8: a yes must be a yes all the way", () => {
  // (round 2, R1: only the listed words take a yes away; "please cancel", "yeah no", "send it to Bob" and the like are
  // main's yes again, compared in emailYouSend2Decide.test.ts)
  it.each([
    "yes but not yet", "yes, not that one", "sure, not today", "okay don't", "ok don't send it", "yeah don't", "sure, do not", "okay do not send",
    "absolutely not", "definitely not", "of course not", "please don't", "please do not", "please wait", "please stop",
    "ok never mind", "sure, never", "yes wait", "ok wait a second", "yeah hold on", "sure, stop", "ok stop", "sure, later", "yes, later tonight",
    "sure in an hour", "ok in an hour", "yes, first read it", "do it later", "send it later",
    "yes to Bob too", "yes and CC Bob",
    "ok not now",
  ])("not a yes: '%s'", (t) => expect(parseAnswer(t)).not.toBe("yes"));
  // (round 5, R5: a time added without refusing is a yes, as on main)
  it.each(["ok, tomorrow", "yes tomorrow", "go ahead tomorrow", "send it tomorrow", "add it tomorrow"])("yes: '%s'", (t) => expect(parseAnswer(t)).toBe("yes"));
  it.each(["absolutely not", "please don't"])("'%s' is a no", (t) => expect(parseAnswer(t)).toBe("no"));
  it.each(["sure, later", "yes to Bob too"])("'%s' is neither", (t) => expect(parseAnswer(t)).toBeNull());
  it.each([
    "Yes.", "yeah", "yea", "Yep!", "yup", "ya", "Sure", "Go ahead", "Do it", "go for it", "Send it", "add it", "save it", "ok", "Okay", "sounds good",
    "perfect", "please", "correct", "That's right", "confirm", "absolutely", "definitely", "of course", "Milo, yes.", "Hey Milo yes", "yes please",
    "sure go ahead", "ok do it", "yes that's right", "yeah sure", "yes send it", "okay add it", "yes go for it", "yes thank you", "yeah go ahead",
  ])("PINS yes: '%s'", (t) => expect(parseAnswer(t)).toBe("yes"));
  it.each(["No.", "Nope", "nah", "Don't", "do not", "Cancel", "Never mind", "Not yet", "not now", "Wait", "stop", "hold on", "Milo, no."])("PINS no: '%s'", (t) => expect(parseAnswer(t)).toBe("no"));
});

describe("M9: parseGoogle reads reconnect phrases as connect", () => {
  it.each([
    "Reconnecting to Google Docs.", "reconnect google", "reconnect my google account", "reconnect gmail", "reconnect google calendar",
    "connecting to google drive", "reconnect to google slides", "reconnect google sheets", "sign back in to google", "sign back in to google docs",
    "Milo, reconnect Google.", "connect to google docs", "I need to reconnect google", "log back in to google",
  ])("connect: %s", (t) => expect(parseGoogle(t)).toEqual({ do: "connect" }));
  it("PINS", () => expect(parseGoogle("connect google")).toEqual({ do: "connect" }));
  it.each(["connect google docs to notion", "reconnect google drive to notion"])("about another app: %s", (t) => expect(parseGoogle(t)).not.toEqual({ do: "connect" }));
  it.each([
    "reconnect the wifi", "how do I connect google", "how do I reconnect google", "I was reconnecting with an old friend", "reconnect my airpods",
  ])("PINS not: %s", (t) => expect(parseGoogle(t)).not.toEqual({ do: "connect" }));
});

describe("M11: opening or closing ONE app waits 1 s", () => {
  it.each([
    ["Open messages.", "task"], ["open spotify", "task"], ["close spotify", "task"], ["close study", "close"], ["close study", "kit"], ["open messages", "kit"],
  ])("'%s' (%s)", (t, kind) => expect(autoGoMs(t, { kind })).toBe(AUTO_GO_MS));
  it.each([
    "open my email and send the draft", "close all my tabs", "open it and delete it", "quit without saving", "open my essay and fix it",
    "close spotify and delete my playlist", "open messages and send mom hi", "open canvas and submit my quiz", "open messages then reply to Sam",
  ])("PINS: the look-alike '%s' waits 4 s", (t) => expect(autoGoMs(t, { kind: "task" })).toBe(AUTO_GO_CHANGE_MS));
  it("PINS: only once the router answered task, close or kit", () => {
    expect(autoGoMs("open messages")).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("open messages", { kind: "task", failed: true })).toBe(AUTO_GO_CHANGE_MS);
    expect(autoGoMs("open messages", { kind: "sweep" })).toBe(AUTO_GO_CHANGE_MS);
  });
  const card = (extra: Record<string, unknown>) => ({ text: "open messages", started: 0, unfinished: false, ...extra }) as Card;
  it("the student's own card runs after 1 s", () => {
    expect(cardStep(card({ sure: true }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("run");
  });
  it("PINS: an unsure card keeps today's rule; a card needing an OK still asks", () => {
    expect(cardStep(card({ sure: false }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("count");
    expect(cardStep(card({ needsOk: true }), { now: 1100, stillTalking: false, route: { kind: "task" } }).do).toBe("confirm");
  });
});
