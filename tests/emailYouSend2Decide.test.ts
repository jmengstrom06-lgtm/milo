// Email round 2: R1 (parseAnswer), R2 (the pure rule: mail sites, Send labels, keys), R5 (isSendIt), R10
// (parseGoogle). R1 and R10 are compared with frozen copies of main's functions. Pure. Builder never edits.
import { describe, expect, it } from "vitest";
import * as commit from "../src/main/commit";
import * as commands from "../src/renderer/commands";
import { parseAnswer, parseGoogle } from "../src/renderer/decide";
import { mainParseAnswer, mainParseGoogle } from "./emailYouSendMainFrozen";

// ---- R1 --------------------------------------------------------------------------------------------------------------
const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
const LISTED = /\bnot\b|n't\b|\bnever\b|\bwait\b|\bhold on\b|\bhang on\b|\bstop\b|\blater\b|\bin (?:an hour|a minute|a bit)\b|\bfirst\b|\bafter\b|\bbefore\b|\bto \w+ (?:too|also|as well)\b|\band (?:cc|also|add|tell)\b/;
const REFUSAL = /\bnot\b|\bdon't\b|\bnever\b|\bstop\b/;
const want = (line: string) => {
  const main = mainParseAnswer(line);
  const t = norm(line);
  if (main !== "yes" || !LISTED.test(t)) return main;
  return REFUSAL.test(t) ? "no" : null;
};

const OPENERS = ["yes", "yeah", "yep", "sure", "ok", "okay", "go ahead", "do it", "sounds good", "please", "absolutely", "of course", "send it", "add it", "perfect", "no", "nope", "wait", "um", "Milo, yes,"];
// (Dec 24, E1: "yes, cancel that" takes the yes back: "cancel the meeting" stands here now)
const PLAIN_TAILS = ["", "Milo", "let's do it", "to me", "I'm sure", "submit it", "put it in my calendar", "thank you", "that works", "go for it", "my friend", "that's fine", "buddy", "you can", "for sure", "right now", "and send it", "to Bob", "cancel the meeting", "and open Spotify", "too", "also", "as well"];
const LISTED_TAILS = ["not yet", "don't", "never", "wait", "hold on", "hang on", "stop", "later", "tomorrow", "tonight", "in an hour", "in a minute", "in a bit", "first", "after class", "before that", "to Bob too", "to Sam also", "to Mom as well", "and cc Bob", "and also Sam", "and add Mom", "and tell him", "I can't"];
const GENERATED = OPENERS.flatMap((o) => [...PLAIN_TAILS, ...LISTED_TAILS].map((t) => `${o} ${t}`.trim()));

describe("R1: parseAnswer is main's rule, plus one check on a yes", () => {
  it("the generated list is long enough and has both kinds", () => {
    expect(GENERATED.length).toBeGreaterThanOrEqual(300);
    expect(GENERATED.filter((l) => !LISTED.test(norm(l))).length).toBeGreaterThanOrEqual(300);
    expect(GENERATED.filter((l) => mainParseAnswer(l) === "yes" && LISTED.test(norm(l))).length).toBeGreaterThan(100);
  });
  it("no listed word: exactly main's answer", () => {
    const off = GENERATED.filter((l) => !LISTED.test(norm(l)) && parseAnswer(l) !== mainParseAnswer(l));
    expect(off).toEqual([]);
  });
  it("a listed word on a yes: 'no' with a refusal, else neither; anything else is main's", () => {
    const off = GENERATED.filter((l) => LISTED.test(norm(l)) && parseAnswer(l) !== want(l)).map((l) => `${l} -> ${parseAnswer(l)} (want ${want(l)})`);
    expect(off).toEqual([]);
  });
  const PLAIN = [
    "yes Milo", "go ahead Milo", "yes let's do it", "sounds good to me", "yes I'm sure", "sure why not", "yes submit it", "yes put it in my calendar",
    "yes why not", "yes that works", "yeah that's fine", "yes you can", "sure thing", "ok cool", "okay let's go", "yes that one", "yeah I think so",
    "yes go right ahead", "sure that's great", "ok sounds fine", "yes please do that", "yes that would be great", "yep that's the one", "sure I'd love that",
    "ok let's do that", "yes I want that", "yeah let's go", "absolutely go for it", "of course you can", "definitely do that", "perfect thank you Milo",
    "yes do it now", "go ahead and submit", "do it for me", "go for it buddy", "yes save that one", "sure add that event", "ok put it there",
    "yeah send that message", "yes it's correct", "correct that's the one", "that's right Milo", "confirm the event", "please go ahead", "yes please add it",
    "sounds good Milo", "okay I approve", "yes approved", "yup that's it", "ya do it", "yea that's good", "yes all of them", "sure both of those",
    "ok same as usual", "yes I did", "yeah that looks right", "yes looks good", "ok looks great", "yes on friday", "sure at seven", "ok works for me",
    "yes by all means", "please and thank you", "yes we can",
  ];
  it("at least 60 plain yes pins, every one a yes on main", () => {
    expect(PLAIN.length).toBeGreaterThanOrEqual(60);
    expect(PLAIN.filter((l) => mainParseAnswer(l) !== "yes")).toEqual([]);
  });
  it.each(PLAIN)("plain yes: '%s'", (l) => expect(parseAnswer(l)).toBe("yes"));
  it.each(["absolutely not", "please don't", "yes but not yet".replace("but ", ""), "sure, never", "ok stop", "okay don't"])("refused: '%s'", (l) => expect(parseAnswer(l)).toBe("no"));
  it.each(["sure, later", "yes to Bob too", "yes and CC Bob", "ok wait a second", "yeah hang on", "yes, first read it"])("not now: '%s'", (l) => expect(parseAnswer(l)).toBeNull());
});

// ---- R2: the pure rule ------------------------------------------------------------------------------------------------
const sendsEmail = (l: string, u: string) => (commit as unknown as { sendsEmail: (l: string, u: string) => boolean }).sendsEmail(l, u);
const keySendsEmail = (k: string, f: string, u: string) => (commit as unknown as { keySendsEmail: (k: string, f: string, u: string) => boolean }).keySendsEmail(k, f, u);
const GMAIL = "https://mail.google.com/mail/u/0/#inbox?compose=new";
const MAIL = [
  GMAIL, "https://outlook.live.com/mail/0/", "https://outlook.office.com/mail/", "https://outlook.office365.com/mail/", "https://outlook.com/mail/0/", "https://www.outlook.com/mail/",
  "https://webmail.tcu.edu/owa/#path=/mail", "https://mail.company.com/OWA/", "https://mail.yahoo.com/d/folders/1", "https://www.icloud.com/mail/", "https://icloud.com/mail",
  "https://mail.aol.com/d/folders/1", "https://mail.proton.me/u/0/inbox", "https://mail.protonmail.com/u/0/inbox",
];
const LABELS = [
  "Send", "SEND", " Send ", "Send \u202a(\u2318Enter)\u202c", "Send (Ctrl+Enter)", "Send\u00a0(\u2318+Return)", "Send ⌘↩", "Send now", "Send later", "Schedule send", "Send & archive", "Send + Archive",
  "Send and archive", "Send message", "Send email", "Send mail", "Send reply", "Send anyway", "Send without subject", "Send this message now", "\u200eSend\u200f",
];
const NOT_SEND = ["Send feedback", "Send Feedback", "Send options", "More send options", "Sent", "Compose", "Reply", "Forward", "Discard draft", "Resend settings", ""];
const NOT_MAIL = [
  "https://app.slack.com/client/T1/C1", "https://chatgpt.com/c/1", "https://docs.google.com/forms/d/e/x/viewform", "https://messages.google.com/web", "https://calendar.google.com/",
  "https://www.icloud.com/notes/", "https://mail.google.com.evil.com/", "https://outlook.com.evil.com/mail/", "https://example.com/owasp/top10", "https://www.yahoo.com/", "https://proton.me/blog",
  "https://www.aol.com/news", "https://www.google.com/search?q=mail.google.com",
];
describe("R2: every Send label on every mail site", () => {
  it.each(MAIL)("%s", (u) => expect(LABELS.filter((l) => !sendsEmail(l, u))).toEqual([]));
  it.each(MAIL)("not Send on %s", (u) => expect(NOT_SEND.filter((l) => sendsEmail(l, u))).toEqual([]));
  it.each(NOT_MAIL)("not a mail site: %s", (u) => expect(["Send", "Send message"].filter((l) => sendsEmail(l, u))).toEqual([]));
});
const SEND_KEYS = [
  "cmd+enter", "enter+cmd", "Cmd+Enter", "command+return", "return+command", "ctrl+enter", "control+return", "super+enter", "enter+super", "meta+enter", "meta+return", "\u2318+enter",
  "alt+s", "s+alt", "Alt+S", "option+s", "s+option",
];
const HARMLESS = ["cmd+s", "ctrl+s", "s", "alt+tab", "option+left", "escape", "tab", "backspace", "cmd+a", "cmd+v", "down"];
describe("R2: the keys that send", () => {
  it.each(SEND_KEYS)("%s sends from the message box", (k) => expect(keySendsEmail(k, "Message Body", GMAIL)).toBe(true));
  it.each(SEND_KEYS)("%s on Slack is not email", (k) => expect(keySendsEmail(k, "Message", "https://app.slack.com/client/T1/C1")).toBe(false));
  it.each(HARMLESS)("%s does not send", (k) => expect(keySendsEmail(k, "Message Body", GMAIL)).toBe(false));
  it.each(["enter", "return", "space", " "])("'%s' on a Send control, or with the focus unknown", (k) => {
    expect(keySendsEmail(k, "Send message", GMAIL)).toBe(true);
    expect(keySendsEmail(k, "", GMAIL)).toBe(true);
    expect(keySendsEmail(k, "Message Body", GMAIL)).toBe(false);
    expect(keySendsEmail(k, "Send feedback", GMAIL)).toBe(false);
  });
});

// ---- R5: isSendIt -----------------------------------------------------------------------------------------------------
const isSendIt = (t: string) => (commands as unknown as { isSendIt: (t: string) => boolean }).isSendIt(t);
describe("R5: isSendIt takes the longer forms", () => {
  it.each([
    "and send it", "then send it", "and then send it", "okay send it", "great send it", "alright send it", "Great, send it.", "Alright, then send it.", "And send it.",
    "send email", "send my email", "send the message", "send it to him", "send it to her", "send it to them", "just send it already", "send it off", "I want you to send it",
    "click the send button", "and send it to them", "Milo, and send it",
  ])("yes: %s", (t) => expect(isSendIt(t)).toBe(true));
  it.each([
    "send it to Bob", "send it to him tomorrow", "and don't send it", "then send it after class", "send my email to Bob", "send the message to mom", "send email to Sam saying hi",
    "I want you to send it later", "click the send button on the form", "great", "and then", "send it off to Bob",
  ])("no: %s", (t) => expect(isSendIt(t)).toBe(false));
});

// ---- R10 --------------------------------------------------------------------------------------------------------------
describe("R10: every connect phrase of main still connects", () => {
  const VERBS = ["connect", "link", "hook up", "set up", "sign in to", "sign me in to", "add", "Milo, connect", "hey link"];
  const WHAT = ["google", "my google", "gmail", "my gmail", "google calendar", "my google drive", "google docs", "google account", "my google account"];
  const TAILS = [
    "", " please", " with my school account", " with my tcu email", " with my personal account", " to milo", " to you", " for me", " so you can see my calendar",
    " to see my calendar", " account", " again", " to my school account",
  ];
  const OTHER_APP = /docs to (notion|slack|zoom)\b/;
  const ALL = VERBS.flatMap((v) => WHAT.flatMap((w) => TAILS.map((t) => `${v} ${w}${t}`))).concat("sign in to google with my school account", "connect my google account with my tcu email");
  it("compared with main", () => {
    const main = ALL.filter((l) => mainParseGoogle(l)?.do === "connect" && !OTHER_APP.test(l));
    expect(main.length).toBeGreaterThan(300);
    expect(main.filter((l) => parseGoogle(l)?.do !== "connect")).toEqual([]);
  });
  it.each(["connect google docs to notion", "connect my google docs to slack", "link google docs to zoom"])("about another app: %s", (t) => expect(parseGoogle(t)?.do).not.toBe("connect"));
});
