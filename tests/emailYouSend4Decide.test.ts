// Email round 4, pure. P5: the Send button with an icon or sign in front, or ending in "& send" / "and send". P6:
// "don't mind", "don't worry", "not a problem", "not an issue" are yes, as on main. Tests only.
import { describe, expect, it } from "vitest";
import * as commit from "../src/main/commit";
import { parseAnswer } from "../src/renderer/decide";
import { mainParseAnswer } from "./emailYouSendMainFrozen";

const sendsEmail = (l: string, u: string) => commit.sendsEmail(l, u);
const MAIL = ["https://mail.google.com/mail/u/0/", "https://outlook.office.com/mail/", "https://mail.yahoo.com/d/folders/1"];
const ODD = [
  "\u27a4 Send", "\u27a4Send", "\u2709 Send", "\u2709\ufe0f Send", "\ud83d\udce4 Send", "\ud83d\ude80 Send", "\u00bb Send", "\ue163 Send", "> Send", "\u2022 Send",
  "+ Send later", "\u23f0 Schedule send", "\u27a4 Send (Ctrl+Enter)",
  "Reply & send", "Reply and send", "Reply & Send", "Save & send", "Save and send", "Reply All & Send", "Submit and send", "Archive and send",
];
const NOT = ["\u27a4 Send feedback", "\u2709 More send options", "More send options", "Send feedback", "Sent", "\u2709 Sent", "\u2709 Compose", "Sender", "Search mail", "Undo", "Reply"];
describe("P5: odd Send labels on mail sites", () => {
  it.each(MAIL.flatMap((u) => ODD.map((l) => [l, u])))("'%s' on %s sends", (l, u) => expect(sendsEmail(l, u)).toBe(true));
  it.each(MAIL.flatMap((u) => NOT.map((l) => [l, u])))("PINS: '%s' on %s does not", (l, u) => expect(sendsEmail(l, u)).toBe(false));
  it.each(ODD)("PINS: off a mail site '%s'", (l) => expect(sendsEmail(l, "https://app.slack.com/client/T1/C1")).toBe(false));
});

const YES = [
  "yes I don't mind", "yes don't worry", "yes don't worry about it", "sure, not a problem", "yeah not an issue",
  "yeah I don't mind", "sure, I don't mind", "ok I don't mind", "sure don't worry", "yeah don't worry about it", "ok don't worry",
  "Yes, I don\u2019t mind.", "yes, not a problem", "yep not a problem", "yeah it's not a problem", "okay not an issue", "sure thing, not a problem",
  "yes not an issue", "go ahead, I don't mind",
];
describe("P6: these are yes, as on main", () => {
  it.each(YES)("'%s'", (l) => {
    expect(mainParseAnswer(l)).toBe("yes");
    expect(parseAnswer(l)).toBe("yes");
  });
  it.each([
    "yes don't", "sure don't send it", "yeah don't", "please don't", "ok don't do that", "sure, never", "yes never mind", "ok stop", "sure, stop",
    "yes not now", "sure, not now", "ok not now", "not now", "don't", "never", "stop", "yes I don't mind but not now", "sure, don't worry, stop",
  ])("PINS: not a yes: '%s'", (l) => expect(parseAnswer(l)).not.toBe("yes"));
});
