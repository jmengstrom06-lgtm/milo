// Email polish P4 and P5: what is mail. Mail apps by bundle id; web mail by address; a browser window of any app by a
// title that ENDS in the mail site's name. Real commit.ts, focus.ts and main.ts's doTask. Tests only.
// (bundle ids are written from memory, not read off a Mac)
import { afterEach, describe, expect, it, vi } from "vitest";
import * as commit from "../src/main/commit";
import { mainScope } from "./emailYouSendMainScope";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-polish-win", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {}, screen: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
const helper = vi.hoisted(() => ({ reply: null as unknown }));
vi.mock("../src/main/native", () => ({ native: async () => helper.reply }));

type Win = { app: string; title: string; url?: string; bundle?: string };
const isMail = (w: Win) => (commit.isMailWindow as (w: Win) => boolean)(w);
const W = (app: string, title = "", bundle?: string, url?: string): Win => ({ app, title, ...(bundle ? { bundle } : {}), ...(url ? { url } : {}) });

const BY_BUNDLE: [string, string][] = [
  ["Почта", "com.apple.mail"], ["メール", "com.apple.mail"], ["邮件", "com.apple.mail"], ["Courrier", "com.apple.mail"], ["Mail", "com.apple.mail"],
  ["Outlook", "com.microsoft.Outlook"], ["Microsoft Outlook", "com.microsoft.Outlook"],
  ["Spark", "com.readdle.smartemail-Mac"], ["Spark Desktop", "com.readdle.SparkDesktop"], ["Spark – Email App by Readdle", "com.readdle.SparkDesktop.appstore"],
  ["Superhuman", "com.superhuman.electron"], ["Airmail", "it.bloop.airmail2"], ["Canary", "io.canarymail.mac"],
  ["Mimestream", "com.mimestream.Mimestream"], ["Newton", "com.cloudmagic.mail"], ["HEY", "com.hey.app.desktop"],
  ["Thunderbird", "org.mozilla.thunderbird"], ["Proton", "ch.protonmail.desktop"],
];
// with no bundle id, the name, as today
const BY_NAME = ["Mail", "Microsoft Outlook", "Spark", "Superhuman", "Airmail", "Thunderbird", "Mimestream", "Canary Mail", "Proton Mail"];
const NOT_MAIL: Win[] = [
  W("Notes", "Inbox", "com.apple.Notes"), W("Slack", "Sam - Acme - Slack", "com.tinyspeck.slackmacgap"), W("Calendar", "Calendar", "com.apple.iCal"),
  W("Календарь", "", "com.apple.iCal"), W("Mensajes", "", "com.apple.MobileSMS"), W("Terminal", "", "com.apple.Terminal"),
  W("Microsoft Word", "essay.docx", "com.microsoft.Word"), W("Заметки", "", "com.apple.Notes"), W("Почта", ""),
  W("Notes", "How to use Gmail"), W("Preview", "gmail-screenshot.png"),
];
const ANY_BROWSER_MAIL = ["Google Chrome", "Ladybird", "SigmaOS", "Waterfox", "Mullvad Browser", "Helium"].flatMap((a) => [
  W(a, "Inbox (3) - jake@tcu.edu - Gmail"), W(a, "Mail - Jake Engstrom - Outlook"),
]);
const OTHER_TITLES = [
  "Calendar - Jacob Engstrom - Outlook", "Calendar - Jake - Outlook", "People - Jacob Engstrom - Outlook", "Tasks - Jacob Engstrom - Outlook",
  "Bookings - Outlook", "Bookings - Jacob Engstrom - Outlook", // (round 2, G2: exactly these shapes; others are mail)
];
const NOT_MAIL_TITLES = ["Google Chrome", "Safari", "SigmaOS"].flatMap((a) => OTHER_TITLES.map((t) => W(a, a === "Google Chrome" ? `${t} - Google Chrome` : t)));

describe("P4: app and window fronts", () => {
  it("at least 40", () => expect(BY_BUNDLE.length + BY_NAME.length + NOT_MAIL.length + ANY_BROWSER_MAIL.length + NOT_MAIL_TITLES.length).toBeGreaterThanOrEqual(40));
  it.each(BY_BUNDLE)("mail by bundle id, shown as '%s' (%s)", (app, bundle) => expect(isMail(W(app, "", bundle))).toBe(true));
  it.each(BY_NAME)("no bundle id, the name: %s", (app) => expect(isMail(W(app, "Inbox"))).toBe(true));
  it.each(NOT_MAIL.map((w) => [w.app, w.title, w] as const))("not mail: %s '%s'", (_a, _t, w) => expect(isMail(w)).toBe(false));
  it.each(ANY_BROWSER_MAIL.map((w) => [w.app, w.title, w] as const))("any app, a title ending in the site: %s '%s'", (_a, _t, w) => expect(isMail(w)).toBe(true));
  it.each(NOT_MAIL_TITLES.map((w) => [w.app, w.title, w] as const))("not the mailbox: %s '%s'", (_a, _t, w) => expect(isMail(w)).toBe(false));
  it("a readable address still decides over the title", () => expect(isMail(W("Google Chrome", "Inbox - Gmail", "com.google.Chrome", "https://example.com/"))).toBe(false));
});

const SITES = [
  "https://app.fastmail.com/mail/Inbox", "https://www.fastmail.com/mail/Inbox", "https://app.hey.com/imbox", "https://app.hey.com/topics/123",
  "https://mail.zoho.com/zm/#mail/folder/inbox", "https://mail.zoho.eu/zm/#mail/folder/inbox", "https://navigator-bs.gmx.com/mail?sid=abc", "https://navigator.gmx.net/mail?sid=abc",
  "https://mail.aol.com/d/folders/1", "https://www.icloud.com/mail/", "https://mail.proton.me/u/0/inbox",
  "https://outlook.office.com/mail/", "https://outlook.office365.com/mail/tcu.edu/inbox", "https://outlook.cloud.microsoft/mail/",
];
const NOT_SITES = [
  "https://www.zoho.com/crm/", "https://docs.zoho.com/", "https://calendar.zoho.com/", "https://www.fastmail.help/", "https://app.fastmail.com/calendar/month",
  "https://app.fastmail.com.evil.com/mail/", "https://mail.zoho.com.evil.com/", "https://outlook.office.com/calendar/view/week", "https://www.icloud.com/notes/",
];
describe("P5: web mail also known", () => {
  it.each(SITES)("mail, and Send there sends: %s", (u) => {
    expect(commit.isMailSite(u)).toBe(true);
    expect(commit.sendsEmail("Send", u)).toBe(true);
  });
  it.each(NOT_SITES)("not mail: %s", (u) => expect(commit.isMailSite(u)).toBe(false));
  it.each([
    "Inbox - Fastmail", "Imbox - HEY", "Inbox - Zoho Mail", "Inbox - GMX", "AOL Mail", "iCloud Mail", "Inbox | jake@proton.me - Proton Mail",
    "Mail - Engstrom, Jacob - Outlook",
  ])("by its title when the address can't be read: '%s'", (t) => {
    expect(isMail(W("Google Chrome", `${t} - Google Chrome`))).toBe(true);
    // (round 2, G4: "- hey" and "- gmx" count only in a known browser)
    if (!/- (hey|gmx)$/i.test(t)) expect(isMail(W("SigmaOS", t))).toBe(true);
  });
});

describe("P4: the bundle id comes through focus.ts", () => {
  afterEach(() => void (helper.reply = null));
  it("frontWindow hands on the helper's bundle id", async () => {
    helper.reply = { ok: true, name: "Почта", bundle: "com.apple.mail", title: "Входящие" };
    const { frontWindow } = await import("../src/main/focus");
    expect(await frontWindow()).toMatchObject({ app: "Почта", bundle: "com.apple.mail" });
  });
  it("windowAt names the bundle id of the window it hits", async () => {
    let script = "";
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    vi.resetModules();
    const fake = async (orig: () => Promise<unknown>) => ({
      ...((await orig()) as object),
      execFile: (_c: string, args: string[], _o: unknown, cb: (e: null, out: string) => void) => {
        script = args[args.indexOf("-e") + 1];
        cb(null, "");
      },
    });
    vi.doMock("node:child_process", fake);
    vi.doMock("child_process", fake);
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    try {
      const { windowAt } = await import("../src/main/focus");
      await windowAt(10, 20, "Почта");
    } finally {
      Object.defineProperty(process, "platform", platform);
      vi.doUnmock("node:child_process");
      vi.doUnmock("child_process");
    }
    const win = { kCGWindowBounds: { X: 0, Y: 0, Width: 100, Height: 100 }, kCGWindowAlpha: 1, kCGWindowOwnerPID: 5, kCGWindowLayer: 0, kCGWindowOwnerName: "Почта", kCGWindowName: "" };
    const $ = {
      CGWindowListCopyWindowInfo: () => [win],
      NSRunningApplication: { runningApplicationWithProcessIdentifier: (pid: number) => ({ bundleIdentifier: pid === 5 ? "com.apple.mail" : "" }) },
    };
    const ObjC = { import: () => {}, castRefToObject: (l: unknown[]) => ({ count: l.length, objectAtIndex: (i: number) => l[i] }), deepUnwrap: (x: unknown) => x, unwrap: (x: unknown) => x };
    const out = new Function("ObjC", "$", `${script}\nreturn run(["10", "20", "1", "Почта"]);`)(ObjC, $) as string;
    expect(JSON.parse(out)).toEqual({ app: "Почта", title: "", bundle: "com.apple.mail" });
  });
});

describe("P4: main.ts keeps off a mail app with another name", () => {
  const HANDS = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
  const FRAME = { x: 100, y: 80, w: 900, h: 620 };
  const scopeOn = async (app: string, bundle: string, outside?: { app: string; bundle: string }) => {
    const acted: string[] = [];
    let looks = 0;
    const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/"))) as Record<string, unknown>;
    const scope = mainScope({
      ...(await load("emailWho")),
      ...(await load("commit")),
      plan: () => ({ steps: [], rest: "" }),
      bridgeConnected: () => false,
      frontApp: async () => app,
      activeTab: async () => ({ url: "", title: "" }),
      frontWindow: async () => ({ app, bundle, title: "", frame: FRAME }),
      windowAt: async () => (outside ? { ...outside, title: "" } : { app, bundle, title: "" }),
      captureScreen: async () => ({ ok: true, shot: { full: {}, pxPerPt: 1, bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 } } }),
      toJpeg: () => ({ b64: "", size: { width: 1440, height: 900 }, k: 1 }),
      nextActions: async () => ({ ok: true, data: looks++ ? [{ action: "done", text: "Done.", say: "" }] : [{ action: "click", say: "Clicking", x: outside ? 20 : 300, y: 300 }] }),
      click: async () => void acted.push("click"),
      pressKeys: async (k: string) => void acted.push(`key ${k}`),
      sleep: async () => {},
      bb: () => {},
      sendStep: () => {},
      overlay: null,
      globalShortcut: { register: () => {}, unregister: () => {} },
      screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }) },
    });
    const fn = <T,>(expr: string) => new Function("scope", `with (scope) { return ${expr}; }`)(scope) as T;
    return { acted, task: fn<(t: string) => Promise<{ text: string }>>("(t) => doTask(t)"), pageKeys: fn<(k: string) => Promise<void>>("(k) => pageKeys(k)") };
  };
  it.each(BY_BUNDLE.slice(0, 4))("screen mode in '%s' (%s) clicks nothing", async (app, bundle) => {
    const s = await scopeOn(app, bundle);
    expect((await s.task("look after the errand")).text).toBe(HANDS);
    expect(s.acted).toEqual([]);
  });
  it("a click that lands in a localised Mail window behind another app", async () => {
    const s = await scopeOn("Slack", "com.tinyspeck.slackmacgap", { app: "Почта", bundle: "com.apple.mail" });
    expect((await s.task("look after the errand")).text).toBe(HANDS);
    expect(s.acted).toEqual([]);
  });
  it("the Chrome helper's keys never reach it", async () => {
    const s = await scopeOn("メール", "com.apple.mail");
    await expect(s.pageKeys("enter")).rejects.toThrow();
    expect(s.acted).toEqual([]);
  });
});
