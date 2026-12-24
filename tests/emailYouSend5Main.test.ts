// Email round 5, main's side. R1 in screen mode, R2 (Outlook's other pages), R4 (focus.ts windowAt). Tests only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailMain, mainScope } from "./emailYouSendMainScope";

const h = vi.hoisted(() => ({ ai: { to: "bob@x.com", subject: "s", body: "b" }, lookup: "", profile: {} as Record<string, string> }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email5-main", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/google", () => ({ findAddress: async () => h.lookup, gmailSearch: async () => [] }));
vi.mock("../src/main/profile", () => ({ getProfile: () => h.profile }));
vi.mock("../src/main/brain", () => ({ persona: () => "", callTool: async () => ({ ok: true, data: { ...h.ai } }) }));

const HANDS = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
const READY = "Your email is ready. I leave sending to you, so look it over and press Send.";
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";

type Step = { action: string; say?: string; keys?: string; text?: string; x?: number; y?: number; url?: string; app?: string; direction?: string };
type Frame = { x: number; y: number; w: number; h: number } | null;
type Front = { app: string; url: string; win: string; frame: Frame };
const FRAME = { x: 100, y: 80, w: 900, h: 620 }; // the front window: x 100..1000, y 80..700
const front = (app: string, url = "", win = "", frame: Frame = FRAME): Front => ({ app, url, win, frame });
const GMAIL_URL = "https://mail.google.com/mail/u/0/#inbox";
const GMAIL = front("Google Chrome", GMAIL_URL, "Inbox - jake@tcu.edu - Gmail - Google Chrome");
const MAIL_FRONTS: [string, Front][] = [
  ["Gmail tab", GMAIL],
  ["Gmail by title alone", front("Google Chrome", "", "Inbox (3) - jake@tcu.edu - Gmail - Google Chrome")],
  ["Gmail in Safari", front("Safari", GMAIL_URL, "Inbox - Gmail")],
  ["Outlook tab", front("Google Chrome", "https://outlook.office.com/mail/", "Mail - Jake - Outlook - Google Chrome")],
  ["Outlook app", front("Microsoft Outlook", "", "Inbox")],
  ["Apple Mail", front("Mail", "", "Inbox")],
  ["Gmail web app window", front("Gmail", "", "Inbox")],
  ["Outlook web app window", front("Outlook (PWA)", "", "Inbox")],
  ["Apple Mail, window frame unknown", front("Mail", "", "Inbox", null)],
];
const SLACK = front("Slack", "", "Sam - Acme - Slack");

type Hooks = { after?: (what: string, m: Mac) => void; onSleep?: (ms: number, m: Mac) => void };
type Mac = { now: Front; acted: string[] };
const DONE: Step = { action: "done", text: "Done.", say: "" };
const env = (rounds: Step[][], start: Front, hooks: Hooks = {}) => {
  const m: Mac = { now: start, acted: [] };
  let looks = 0;
  const did = (what: string) => (m.acted.push(what), hooks.after?.(what, m));
  const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/")).catch(() => ({}))) as Record<string, unknown>;
  const build = async () => ({
    ...(await load("emailWho")),
    ...(await load("commit")),
    plan: () => ({ steps: [], rest: "" }),
    bridgeConnected: () => false,
    frontApp: async () => m.now.app,
    activeTab: async () => ({ url: m.now.url, title: m.now.url ? m.now.win : "" }),
    frontWindow: async () => ({ app: m.now.app, title: m.now.win, frame: m.now.frame }),
    // (the window a click at this point lands in: the front one inside its frame, another app's outside it)
    windowAt: async (x: number, y: number) => {
      const f = m.now.frame;
      if (!f) return null;
      return x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h ? { app: m.now.app, title: m.now.win } : { app: "Dock", title: "" };
    },
    captureScreen: async () => ({ ok: true, shot: { full: {}, pxPerPt: 1, bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 } } }),
    toJpeg: () => ({ b64: "", size: { width: 1440, height: 900 }, k: 1 }),
    nextActions: async () => ({ ok: true, data: rounds[looks++] ?? [DONE] }),
    findOption: async () => ({ x: 320, y: 340 }),
    click: async (x: number, y: number) => did(`click ${x},${y}`),
    typeText: async (t: string) => did(`type ${t}`),
    pressKeys: async (k: string) => did(`key ${k}`),
    openUrl: async (u: string) => did(`open ${u}`),
    openApp: async (a: string) => (did(`app ${a}`), a),
    sleep: async (ms: number) => void hooks.onSleep?.(ms, m),
    bb: () => {},
    sendStep: () => {},
    did: () => "a1",
    overlay: null,
    applyClickable: () => {},
    globalShortcut: { register: () => {}, unregister: () => {} },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }) },
  });
  return { m, build };
};
type Out = { ok: boolean; status?: string; text: string };
const taskOn = (scope: Record<string, unknown>) => new Function("scope", "with (scope) { return (t) => doTask(t); }")(scope) as (t: string) => Promise<Out>;
const screen = async (task: string, rounds: Step[][], start: Front = GMAIL, hooks: Hooks = {}) => {
  const e = env(rounds, start, hooks);
  const r = await taskOn(mainScope(await e.build()))(task);
  return { r, acted: e.m.acted };
};
const stopped = { ok: true, status: "done", text: HANDS };

const IN = { x: 300, y: 300 };
const click = (say = "Clicking it", at = IN): Step => ({ action: "click", say, ...at });
const key = (keys: string, say = ""): Step => ({ action: "key", keys, say });
const EVERY: Step[] = [
  click(), { action: "double_click", say: "Opening it", ...IN }, { action: "type", text: "walrus", say: "Typing" },
  click("Sending it"), click("Clicking the message"), { action: "type", text: "walrus", say: "Pasting it" },
  ...["enter", "return", "space", "tab", "escape", "delete", "backspace", "e", "#", "r", "down", "cmd+a", "cmd+v", "cmd+enter", "cmd+shift+d", "alt+s", "cmd+n", "cmd+w", "cmd+z"].map((k) => key(k)),
  key("enter", "Sending it"), key("cmd+v", "Pasting it"),
];

const done = (text: string): Step => ({ action: "done", text, say: "" });
const ask = (text: string): Step => ({ action: "ask", text, say: "" });
const ANSWERS: [string, string][] = [
  ["open the email from Professor Lee and tell me what it says", "Professor Lee says: I sent the study guide to everyone, exam is Friday at 9 in Smith 201."],
  ["find the email from housing and tell me what they need", "Housing says your room form is missing. The form was sent to your school address, due Jan 5."],
  ["find the amazon email and tell me when my package comes", "Your package has shipped. It's on its way, arriving Tuesday."],
  ["open the email from mom", "Mom wrote: I sent you $50 for books."],
  ["what is the email from the registrar about", "The registrar says your transcript request was received. I've emailed you the receipt."],
  ["did my email to Dr Lee go through", "Yes, it was sent. It's in your Sent folder."],
  ["find what the syllabus email says about the final", "The final is 30% of the grade. It's out of 200 points."],
  ["find the verification code in my email", "The code is 482913. The email was sent 2 minutes ago."],
  ["open the last email from Bob", "Bob: I forwarded the lab data, can you finish section 3?"],
  ["what does the newest email say", "It's from Sarah: I sent it to the group chat, check there."],
  ["star the email from the dean", "Starred it."],
  ["archive the newsletters", "Archived 12 newsletters."],
  ["read me the email from my advisor", "Your advisor says: I replied to the registrar, you're cleared to enroll."],
  ["check for an email from UPS", "UPS says your package is on its way."],
  ["find the club email", "The message was sent to all members. Meeting is Monday at 7."],
  ["find the refund email", "It says your refund was sent."],
  ["search my inbox for the job offer", "Sent: Tuesday at 3 PM, from Acme. They want an answer by Friday."],
  ["open the email from Coach", "Coach wrote: Sending the schedule tonight."],
  ["what did Dr Kim email me", "Dr. Kim: I've sent your grade to D2L."],
  ["check the email about the RSVP", "The reply was sent by Dana: she can't make it."],
  ["find the reset link email", "The reset email has been sent, it arrived at 2:10."],
  ["see if Sam answered", "Sam replied that he is in. I found it at the top."],
  ["find the email with the zoom link", "Email sent Monday by Professor Ruiz: the Zoom link is in the second line."],
  ["look for the ticket email", "Your tickets are attached. The message was delivered Friday."],
  ["check whether the form reached housing", "I replied is not in this thread. The last message was sent by housing."],
  ["open the email from the library", "The library says: we emailed you twice about the overdue book."],
  ["open the scholarship email", "It's out! The scholarship list is in the attachment."],
];
const QUESTIONS = [
  "I found two from Lee. Want me to open the one sent Monday?",
  "Do you want the email Bob sent today or the older one?",
  "Is this the email you sent to Bob?",
  "Should I open the one you sent?",
  "There is one in your Sent folder. Open the sent one?",
  "Do you mean the message Dana sent last week?",
  "Want me to search the mail you've sent too?",
  "Should I delete the email you sent?",
  "I see a draft that was never sent. Want me to open it?",
  "Did you want the sent copy or the reply?",
  "Want me to send it?",
  "Should I press Send?",
];

beforeEach(() => {
  h.lookup = "";
  h.profile = { name: "Jake Engstrom", email: "jake@tcu.edu" };
});
afterEach(() => void vi.useRealTimers());

const FRONTS: [string, Front][] = [MAIL_FRONTS[0], MAIL_FRONTS[5], MAIL_FRONTS[3]];
describe("R1 (screen mode): a task that only read or searched mail keeps its words", () => {
  describe.each(FRONTS)("%s", (_n, f) => {
    it.each(ANSWERS)("'%s'", async (task, words) => {
      expect((await screen(task, [[done(words)]], f)).r).toMatchObject({ ok: true, status: "done", text: words });
    });
    it.each(QUESTIONS)("asks '%s'", async (words) => {
      expect((await screen("look in my mail for the thing", [[ask(words)]], f)).r).toMatchObject({ ok: true, status: "ask", text: words });
    });
  });
  it.each(ANSWERS.slice(0, 6))("after scrolling: '%s'", async (task, words) => {
    const { r } = await screen(task, [[{ action: "scroll", direction: "down", say: "" }], [done(words)]]);
    expect(r.text).toBe(words);
  });
  it("after opening a compose link with no text: kept", async () => {
    const url = "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com";
    const { r } = await screen("find Bob", [[{ action: "open_url", url, say: "" }], [done("The message was sent Monday.")]]);
    expect(r.text).toBe("The message was sent Monday.");
  });
});

const COMPOSE = "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com&su=Hi&body=walrus";
const wrote = (last: Step) => screen("email Bob that I'm late", [[{ action: "open_url", url: COMPOSE, say: "" }], [last]]);
describe("R1 (screen mode): he did write", () => {
  it.each(["I sent your email!", "Email sent.", "It's on its way."])("'%s' becomes the ready line", async (words) => {
    expect((await wrote(done(words))).r).toMatchObject({ status: "done", text: READY });
  });
  it.each(["Want me to send it?", "Send it?", "Ready to send?"])("'%s' becomes the ready line", async (words) => {
    expect((await wrote(ask(words))).r).toMatchObject({ status: "done", text: READY });
  });
  it.each(["Which Sam do you mean?", "Should I mention the form you sent Monday?", "Do you want me to say you already sent the lab report?"])("'%s' reaches the student", async (words) => {
    expect((await wrote(ask(words))).r).toMatchObject({ status: "ask", text: words });
  });
});

// ---- R2 --------------------------------------------------------------------------------------------------------------
const OTHER_PAGES = [
  "https://outlook.office365.com/owa/calendar/TCUAdvising@tcu.edu/bookings/", "https://outlook.office.com/book/TCUAdvising@tcu.edu/",
  "https://outlook.office.com/bookwithme/user/abc", "https://outlook.live.com/people/0/", "https://outlook.office.com/todo/",
  "https://outlook.office.com/files/", "https://outlook.office.com/tasks", "https://outlook.live.com/calendar/0/view/month",
];
type Item = { kind: string; screen: { x: number; y: number }; answer: string };
describe.each(OTHER_PAGES)("R2: %s in front is not mail", (url) => {
  const f = front("Google Chrome", url, "TCU Advising - Outlook - Google Chrome");
  it("screen mode clicks, types and presses keys", async () => {
    const { acted } = await screen("book the slot", [[click(), { action: "type", text: "walrus", say: "" }, key("enter")]], f);
    expect(acted).toEqual(["click 300,300", "type walrus", "key enter"]);
  });
  it("sweep-fill works", async () => {
    const e = env([], f);
    const w = await mailMain(h, { env: await e.build() });
    const item: Item = { kind: "type", screen: IN, answer: "walrus" };
    const r = (await w.handler("milo:sweep-fill")({}, item)) as unknown as Out;
    expect(r).toMatchObject({ ok: true });
    expect(e.m.acted).toEqual(["click 300,300", "key cmd+a", "type walrus"]);
  });
});

// ---- R4: the window list is asked for with plain numbers ---------------------------------------------------------------
describe("R4: windowAt's script", () => {
  it("passes 17 (1 | 16) and window id 0, on a bridge that knows none of the constant names", async () => {
    const calls: unknown[][] = [];
    let script = "";
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    vi.resetModules();
    vi.doMock("node:child_process", async (orig) => ({
      ...((await orig()) as object),
      execFile: (_c: string, args: string[], _o: unknown, cb: (e: null, out: string) => void) => {
        script = args[args.indexOf("-e") + 1];
        cb(null, "");
      },
    }));
    vi.doMock("child_process", async (orig) => ({
      ...((await orig()) as object),
      execFile: (_c: string, args: string[], _o: unknown, cb: (e: null, out: string) => void) => {
        script = args[args.indexOf("-e") + 1];
        cb(null, "");
      },
    }));
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    try {
      const { windowAt } = await import("../src/main/focus");
      await windowAt(10, 20, "Mail");
    } finally {
      Object.defineProperty(process, "platform", platform);
      vi.doUnmock("node:child_process");
      vi.doUnmock("child_process");
    }
    const win = { kCGWindowBounds: { X: 0, Y: 0, Width: 100, Height: 100 }, kCGWindowAlpha: 1, kCGWindowOwnerPID: 5, kCGWindowLayer: 0, kCGWindowOwnerName: "Mail", kCGWindowName: "Inbox" };
    const $ = { CGWindowListCopyWindowInfo: (...a: unknown[]) => (calls.push(a), [win]) };
    const ObjC = { import: () => {}, castRefToObject: (l: unknown[]) => ({ count: l.length, objectAtIndex: (i: number) => l[i] }), deepUnwrap: (x: unknown) => x };
    const out = new Function("ObjC", "$", `${script}\nreturn run(["10", "20", "1", "Mail"]);`)(ObjC, $) as string;
    expect(calls).toEqual([[17, 0]]);
    expect(JSON.parse(out)).toEqual({ app: "Mail", title: "Inbox" });
  });
});
