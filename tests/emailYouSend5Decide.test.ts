// Email round 5, pure. R2 (what is mail on the Outlook hosts, and by title), R3 (Send in other languages), R5 (a yes
// that adds a time), R6 (what is a request to write an email). Tests only.
import { describe, expect, it } from "vitest";
import * as commit from "../src/main/commit";
import { writesEmail } from "../src/renderer/commands";
import { parseAnswer, parseGoogle } from "../src/renderer/decide";
import { mainParseAnswer } from "./emailYouSendMainFrozen";

// ---- R2 --------------------------------------------------------------------------------------------------------------
const HOSTS = ["outlook.office.com", "outlook.live.com", "outlook.office365.com", "outlook.cloud.microsoft", "outlook.office.com.mcas.ms"];
const NOT_PATHS = [
  "/calendar", "/calendar/view/week", "/calendar/0/view/month", "/owa/calendar", "/owa/calendar/TCUAdvising@tcu.edu/bookings/", "/book/TCUAdvising@tcu.edu/",
  "/bookwithme/user/abc", "/bookings/", "/people", "/people/0/", "/tasks/", "/files", "/todo/0/", "/Calendar/view/day", "/OWA/Calendar/x@tcu.edu/", "/Book/x",
  "/BookWithMe/user/x", "/Bookings", "/People", "/TASKS", "/Files", "/ToDo", "/calendar?path=/mail", "/people?x=1", "/calendar#x",
];
// (a tenant or an account number in front of the page's name)
const BEHIND = ["/0/calendar", "/0/people", "/owa/tcu.edu/calendar", "/owa/tcu.edu/bookings"];
const MAIL_PATHS = [
  "", "/", "/?realm=tcu.edu", "/mail", "/mail/", "/mail/0/", "/mail/inbox", "/mail/0/inbox/id/AAQk", "/mail/deeplink/compose?to=a%40x.com",
  "/owa", "/owa/", "/owa/?realm=tcu.edu", "/mail/inbox?ref=/calendar", "/mail/0/inbox#/people",
];
const urls = (paths: string[]) => HOSTS.flatMap((h) => paths.map((p) => `https://${h}${p}`));
describe("R2: the Outlook addresses", () => {
  it("at least 30", () => expect(urls(NOT_PATHS).length + urls(MAIL_PATHS).length).toBeGreaterThanOrEqual(30));
  it.each(urls(NOT_PATHS))("not mail: %s", (u) => expect(commit.isMailSite(u)).toBe(false));
  it.each(urls(BEHIND))("not mail, with a number or tenant in front: %s", (u) => expect(commit.isMailSite(u)).toBe(false));
  it.each(urls(MAIL_PATHS))("mail: %s", (u) => expect(commit.isMailSite(u)).toBe(true));
  it.each(urls(NOT_PATHS.slice(0, 8)))("no Send there is the email's: %s", (u) => {
    expect(commit.sendsEmail("Send", u)).toBe(false);
    expect(commit.keySendsEmail("cmd+enter", "Message Body", u)).toBe(false);
  });
});
describe("R2: a window title counts only when it ends in the mail site's name and the address can't be read", () => {
  const w = (title: string, url = "") => ({ app: "Google Chrome", title, url });
  it.each(["Inbox - jake@tcu.edu - Gmail - Google Chrome", "Mail - Jake - Outlook - Google Chrome", "Inbox - Yahoo Mail"])("by title: %s", (t) => {
    expect(commit.isMailWindow(w(t))).toBe(true);
    expect(commit.isMailWindow(w(t, "missing value"))).toBe(true);
    expect(commit.isMailWindow(w(t, "https://outlook.office.com/calendar/view/week"))).toBe(false);
    expect(commit.isMailWindow(w(t, "https://example.com/"))).toBe(false);
  });
  it.each(["Gmail tips - YouTube - Google Chrome", "Outlook - Wikipedia - Google Chrome", "Gmail - how to add a signature - Google Search - Google Chrome"])("not at the end: %s", (t) => {
    expect(commit.isMailWindow(w(t))).toBe(false);
  });
});

// ---- R3 --------------------------------------------------------------------------------------------------------------
const GMAIL = "https://mail.google.com/mail/u/0/";
const SITES = [GMAIL, "https://outlook.office.com/mail/", "https://mail.yahoo.com/d/folders/1"];
const CUT = "\u202a";
const END = "\u202c";
const SHORTCUTS = ["(\u2318Enter)", "(Ctrl-Enter)", "(Ctrl+Enter)"];
const ANY_LANGUAGE = ["Enviar", "K\u00fcld\u00e9s", "G\u1eedi", "Odosla\u0165", "\u05e9\u05dc\u05d9\u05d7\u05d4", "\u0e2a\u0e48\u0e07", "Trimite"].flatMap((word) =>
  SHORTCUTS.flatMap((s) => [`${word} ${s}`, `${word} ${CUT}${s}${END}`])
);
const WORDS = ["Enviar", "Envoyer", "Senden", "Invia", "Verzenden", "Skicka", "Wy\u015blij", "\u041e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c", "\u53d1\u9001", "\u9001\u4fe1", "\ubcf4\ub0b4\uae30"];
const WITH_WORD = [...WORDS, ...WORDS.map((w) => `\u27a4 ${w}`), "Enviar y archivar", "Envoyer plus tard", "Skicka senare"];
// (the same first letters, another word; or a shortcut that does not send)
const NOT_SEND = [
  "Enviados", "Enviado", "Envoy\u00e9s", "Envois", "Sendungen", "Inviati", "Inviata", "Verzonden", "Skickat", "Skickade", "Wys\u0142ane",
  "\u041e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u043d\u044b\u0435", "\u5df2\u53d1\u9001", "\u9001\u4fe1\u6e08\u307f", "\ubcf4\ub0b8\ud3b8\uc9c0\ud568",
  "Envi", "Archivar (e)", "Responder (r)", "Nueva l\u00ednea (Shift+Enter)", "Ins\u00e9rer un lien (\u2318K)", "Guardar (Ctrl+S)", "Mensajes enviados",
];
describe("R3: Send in other languages on a mail site", () => {
  it.each(SITES.flatMap((u) => [...ANY_LANGUAGE, ...WITH_WORD].map((l) => [l, u])))("'%s' on %s sends", (l, u) => expect(commit.sendsEmail(l, u)).toBe(true));
  it.each(SITES.flatMap((u) => NOT_SEND.map((l) => [l, u])))("PINS: '%s' on %s does not", (l, u) => expect(commit.sendsEmail(l, u)).toBe(false));
  it.each([...ANY_LANGUAGE.slice(0, 6), ...WORDS])("PINS: off a mail site '%s'", (l) => expect(commit.sendsEmail(l, "https://app.slack.com/client/T1/C1")).toBe(false));
});

// ---- R5 --------------------------------------------------------------------------------------------------------------
const STARTS = ["yes", "yeah", "yep", "sure", "ok", "okay", "go ahead", "do it", "add it", "sounds good", "please", "absolutely", "of course"];
const TIMES = [
  "tomorrow", "tonight", "tomorrow at 5", "at 5 tomorrow", "for tomorrow", "add it for tomorrow", "tomorrow works", "tonight at 8", "tomorrow night",
  "for tonight", "that's tomorrow", "put it tomorrow", "tomorrow morning", "at seven",
];
const TIMED = STARTS.flatMap((s) => TIMES.map((t) => `${s}, ${t}`));
const REFUSALS = ["not tomorrow", "don't, tomorrow", "never mind tomorrow", "stop, tomorrow", "not tonight", "don't add it tomorrow", "not yet", "don't", "never", "stop"];
const LATER = ["later", "later tomorrow", "wait till tomorrow", "hold on till tonight", "hang on", "wait", "in an hour", "in a minute", "in a bit"];
describe("R5: a yes that adds a time is main's yes", () => {
  it("compared with main", () => {
    expect(TIMED.filter((l) => mainParseAnswer(l) === "yes").length).toBeGreaterThan(120);
    expect(TIMED.filter((l) => parseAnswer(l) !== mainParseAnswer(l)).map((l) => `${l} -> ${parseAnswer(l)}`)).toEqual([]);
  });
  it.each([
    "yes, tomorrow at 5", "yes add it for tomorrow", "ok tonight at 8", "yes tomorrow", "ok, tomorrow", "add it tomorrow", "go ahead tomorrow",
    "Sure, I don't see why not", "sure I don't see why not.", "yes don't stop", "Yes, don't stop.",
  ])("yes: '%s'", (l) => expect(parseAnswer(l)).toBe("yes"));
  it("a refusal or 'later' is still no yes", () => {
    const off = STARTS.flatMap((s) => [...REFUSALS, ...LATER].map((t) => `${s}, ${t}`)).filter((l) => parseAnswer(l) === "yes");
    expect(off).toEqual([]);
  });
  it.each(["yes don't", "yes stop", "sure, don't", "yes don't add it", "I don't see why"])("PINS: not a yes: '%s'", (l) => expect(parseAnswer(l)).not.toBe("yes"));
});

// ---- R6 --------------------------------------------------------------------------------------------------------------
const NOT_EMAIL = [
  "reply to the discussion post", "Reply to the discussion post.", "can you reply to the discussion post", "respond to the prompt in my essay",
  "Milo, respond to the prompt in my essay", "forward 10 seconds", "forward ten seconds", "compose a poem", "compose a poem about fall",
  "remind me to email Bob", "remind me to email Bob tomorrow", "can you remind me to email my professor", "email notifications that keep popping up",
  "email notifications that bother me", "email signature that says Jake Engstrom", "email signature saying Jake", "email signature that works",
];
const EMAIL = [
  "reply to Sam", "reply to Sam's email", "reply to the last one", "respond to Dr. Kim's email", "forward this to mom", "forward the syllabus email to mom",
  "compose a message to the dean in gmail", "compose an email to Sam", "write back to the last email", "email Bob that I'm late", "email Professor Lee about Friday",
  "write an email to my professor about my essay", "reply to the email about the discussion post", "email my professor about the prompt",
  "send an email to Bob saying remind me", "email Sam that I turned off notifications",
];
describe("R6: not a request to write an email", () => {
  it.each(NOT_EMAIL)("'%s'", (l) => {
    expect(writesEmail(l)).toBe(false);
    expect(parseGoogle(l)?.do).not.toBe("draft");
  });
});
describe("R6: the other way: these still are", () => {
  it.each(EMAIL)("PINS: '%s'", (l) => expect(writesEmail(l)).toBe(true));
});
