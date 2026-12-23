// Email round 4, main's side. P1: with mail in front, Milo never clicks, types or presses a key with the Mac's mouse or
// keyboard (doTask in screen mode and sweep-fill), whatever the task or the step says. P2 in screen mode. main.ts's own
// doTask and handlers with a scripted planner and a fake Mac. Tests only: the builder never edits them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailMain, mainScope } from "./emailYouSendMainScope";

const h = vi.hoisted(() => ({ ai: { to: "bob@x.com", subject: "s", body: "b" }, lookup: "", profile: {} as Record<string, string> }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email4-main", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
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
const TASKS = [
  "send my professor an email", "send it", "awesome send it", "answer Sam's email", "finish my email and send it", "open the second email",
  "email Sam that I'm late", "reply to Sam", "forward the syllabus to mom", "write an email to Bob", "read the newest email from Bob",
  "delete the spam email", "search my inbox for the syllabus", "archive the newsletter", "mark it unread", "star Professor Lee's message",
  "get back to the dean", "tell Sam I can't make it", "let mom know I landed", "shoot Bob a note", "say thanks to my advisor",
  "clean up my inbox", "unsubscribe from that newsletter", "open my email", "check for anything from Canvas", "handle my messages",
  "do the thing we talked about", "click compose", "hit reply", "fix the typo in my draft", "add the attachment", "move this to the school folder",
  "Milo, take care of that last one", "RSVP yes to the invite", "find my flight confirmation",
];

beforeEach(() => {
  h.lookup = "";
  h.profile = { name: "Jake Engstrom", email: "jake@tcu.edu" };
});
afterEach(() => void vi.useRealTimers());

describe("P1: mail in front: no action of the mouse or keyboard, of any kind", () => {
  it("at least 30 tasks", () => expect(new Set(TASKS).size).toBeGreaterThanOrEqual(30));
  describe.each(MAIL_FRONTS)("%s", (_n, f) => {
    it.each(EVERY)("$action $keys '$say'", async (step) => {
      const { r, acted } = await screen("look after the errand", [[step]], f);
      expect(acted).toEqual([]);
      expect(r).toMatchObject(stopped);
    });
  });
  const four = [EVERY[0], EVERY[1], EVERY[2], key("enter")];
  it.each(TASKS.map((t, i) => [t, MAIL_FRONTS[i % MAIL_FRONTS.length]] as const))("task '%s' (%o)", async (task, [, f]) => {
    for (const step of four) {
      const { r, acted } = await screen(task, [[step]], f);
      expect(acted, JSON.stringify(step)).toEqual([]);
      expect(r, JSON.stringify(step)).toMatchObject(stopped);
    }
  });
});

describe("P1: mail that comes to the front in the middle of a task", () => {
  const MAIL = MAIL_FRONTS[5][1];
  const becomes = (when: string, to: Front): Hooks => ({ after: (what, m) => void (what.startsWith(when) && (m.now = to)) });
  it.each([["Apple Mail", MAIL], ["a Gmail tab", GMAIL]] as [string, Front][])("after a click in Slack, %s: the typing and keys do not happen", async (_n, to) => {
    const { r, acted } = await screen("message Sam", [[click(), { action: "type", text: "walrus", say: "Typing" }, key("enter")]], SLACK, becomes("click", to));
    expect(acted).toEqual(["click 300,300"]);
    expect(r).toMatchObject(stopped);
  });
  it("after typing, within one batch of keys", async () => {
    const { r, acted } = await screen("message Sam", [[{ action: "type", text: "walrus", say: "" }, key("tab"), key("enter")]], SLACK, becomes("type", MAIL));
    expect(acted).toEqual(["type walrus"]);
    expect(r).toMatchObject(stopped);
  });
  it.each([
    ["open_app Mail", { action: "open_app", app: "Mail", say: "" }, "app", MAIL],
    ["open_url Gmail", { action: "open_url", url: "https://mail.google.com/", say: "" }, "open", GMAIL],
    ["cmd+tab", key("cmd+tab"), "key cmd+tab", MAIL],
  ] as [string, Step, string, Front][])("after %s", async (_n, first, when, to) => {
    const { r, acted } = await screen("look after the errand", [[first], [click()], [key("enter")]], SLACK, becomes(when, to));
    expect(acted.length).toBe(1);
    expect(r).toMatchObject(stopped);
  });
  it("while he hops to the spot, before the click", async () => {
    const { r, acted } = await screen("look after the errand", [[click()]], SLACK, { onSleep: (ms, m) => void (ms === 260 && (m.now = MAIL)) });
    expect(acted).toEqual([]);
    expect(r).toMatchObject(stopped);
  });
  it("Milo had the keyboard: the click that gives it back shows mail, so nothing is typed", async () => {
    const { r, acted } = await screen("message Sam", [[click()], [{ action: "type", text: "walrus", say: "" }]], SLACK, {
      after: (what, m) => {
        if (!what.startsWith("click")) return;
        m.now = m.acted.length === 1 ? front("Milo") : MAIL;
      },
    });
    expect(acted.filter((a) => a.startsWith("type"))).toEqual([]);
    expect(r).toMatchObject(stopped);
  });
});

describe("P1: what still runs with mail in front", () => {
  describe.each(MAIL_FRONTS)("%s", (_n, f) => {
    it.each([
      [{ action: "open_app", app: "Slack", say: "" }, "app Slack"],
      [{ action: "open_url", url: "https://example.com/", say: "" }, "open https://example.com/"],
      [{ action: "scroll", direction: "down", say: "" }, "key pagedown"],
      [{ action: "scroll", direction: "up", say: "" }, "key pageup"],
      [key("cmd+tab"), "key cmd+tab"],
      [key("Cmd+Tab"), "key Cmd+Tab"],
      [key("cmd+t"), "key cmd+t"],
    ] as [Step, string][])("%o", async (step, did) => {
      const { r, acted } = await screen("look after the errand", [[step]], f);
      expect(acted).toEqual([did]);
      expect(r).toMatchObject({ ok: true, text: "Done." });
    });
    it("waiting", async () => {
      const { r, acted } = await screen("look after the errand", [[{ action: "wait", say: "" }]], f);
      expect(acted).toEqual([]);
      expect(r).toMatchObject({ ok: true, text: "Done." });
    });
  });
  const OUTSIDE: [string, { x: number; y: number }][] = [["the Dock", { x: 700, y: 860 }], ["a window to the right", { x: 1200, y: 300 }], ["a window to the left", { x: 40, y: 300 }]];
  describe.each(MAIL_FRONTS.filter(([, f]) => f.frame))("%s", (_n, f) => {
    it.each(OUTSIDE)("a click outside the mail window: %s", async (_w, at) => {
      const { r, acted } = await screen("open Slack", [[click("Clicking it", at)]], f);
      expect(acted).toEqual([`click ${at.x},${at.y}`]);
      expect(r).toMatchObject({ ok: true, text: "Done." });
    });
  });
  it.each(OUTSIDE)("the window's frame is unknown: %s is not clicked", async (_w, at) => {
    const { r, acted } = await screen("open Slack", [[click("Clicking it", at)]], MAIL_FRONTS[8][1]);
    expect(acted).toEqual([]);
    expect(r).toMatchObject(stopped);
  });
});

// ---- other apps: exactly what main does ------------------------------------------------------------------------------
// (main's screen loop has no stop: it runs every action of this plan, in order, and says the planner's words)
const OTHER: Front[] = [
  SLACK, front("Notes", "", "Ideas - Gmail"), front("Microsoft Word", "", "Economic Outlook 2027"), front("Messages", "", "Sam"),
  front("Discord", "", "#general - Discord"), front("Finder", "", "Downloads"), front("Microsoft Teams", "", "Sam | Microsoft Teams"),
  front("Google Chrome", "https://docs.google.com/document/d/x/edit", "Email to the dean - Google Docs - Google Chrome"),
  front("Google Chrome", "https://app.slack.com/client/T1/C1", "Sam - Gmail"), front("Google Chrome", "https://chatgpt.com/c/1", "ChatGPT - Google Chrome"),
  front("Google Chrome", "https://tcu.brightspace.com/d2l/home", "Homepage - Google Chrome"), front("Google Chrome", "", "Gmail tips - YouTube - Google Chrome"),
  front("Google Chrome", "https://outlook.office.com/calendar/view/week", "Calendar - Jake - Outlook - Google Chrome"),
];
const OTHER_TASKS = [
  "send my professor an email", "send it", "awesome send it", "answer Sam's email", "finish my email and send it", "open the second email",
  "email Sam that I'm late", "reply to Sam", "message Sam on Slack", "write a poem in Notion", "write a paragraph in my essay", "send the notes to Bob",
  "draft a thank you to Sam", "post hello in the group chat", "open the syllabus", "find the message about Friday", "add the exam to my calendar",
  "write my name in the doc", "respond to the discussion post", "fill in the form", "rename that file", "submit the RSVP", "turn on dark mode",
  "play the next song", "copy the first paragraph", "send Sam a heads up", "forward this to the group",
];
const ALL_PLAN: Step[] = [
  click("Clicking Send", { x: 300, y: 300 }), { action: "double_click", say: "Sending it", x: 500, y: 500 }, { action: "type", text: "walrus", say: "Pasting it" },
  key("tab"), key("cmd+a"), key("cmd+enter"), key("alt+s"), key("space", "Send"), key("enter", "Press Enter to send"),
];
const AS_MAIN = ["click 300,300", "click 500,500", "type walrus", "key tab", "key cmd+a", "key cmd+enter", "key alt+s", "key space", "key enter"];
describe("P1: other apps are as on main", () => {
  it("at least 25 tasks", () => expect(OTHER_TASKS.length).toBeGreaterThanOrEqual(25));
  it.each(OTHER_TASKS.map((t, i) => [t, OTHER[i % OTHER.length]] as const))("PINS: '%s' (%o)", async (task, f) => {
    const { r, acted } = await screen(task, [ALL_PLAN], f);
    expect(acted).toEqual(AS_MAIN);
    expect(r).toMatchObject({ ok: true, text: "Done." });
  });
});

// ---- a browser that can't be read ------------------------------------------------------------------------------------
const BLIND = front("Google Chrome", "", "");
let day = 0;
const clock = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, ++day, 12));
};
const drafted = async (rounds: Step[][], start = BLIND) => {
  const e = env(rounds, start);
  const built = await e.build();
  const w = await mailMain(h, { env: built });
  expect((await w.draft("email bob@x.com saying hi")).ok).toBe(true);
  e.m.acted.length = 0;
  return { task: taskOn(w.scope), acted: e.m.acted };
};
const passes = (ms: number) => vi.setSystemTime(Date.now() + ms);
describe("P1: a browser in front with no address and no title", () => {
  it.each([["right after a draft", 1000], ["9 minutes after a draft", 9 * 60_000]] as [string, number][])("%s: it may be mail", async (_n, ms) => {
    clock();
    for (const step of [click(), { action: "type", text: "walrus", say: "" }, key("enter"), key("cmd+enter")] as Step[]) {
      const d = await drafted([[step]]);
      passes(ms);
      const r = await d.task("look after the errand");
      expect(d.acted, JSON.stringify(step)).toEqual([]);
      expect(r, JSON.stringify(step)).toMatchObject(stopped);
    }
  });
  it("a compose link opened in this task", async () => {
    clock();
    const url = "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com&su=Hi&body=walrus";
    const { r, acted } = await screen("email Bob", [[{ action: "open_url", url, say: "" }], [click()]], BLIND);
    expect(acted).toEqual([`open ${url}`]);
    expect([HANDS, READY]).toContain(r.text);
  });
  it("PINS: 11 minutes after a draft: as on main", async () => {
    clock();
    const d = await drafted([[click(), key("enter")]]);
    passes(11 * 60_000);
    await d.task("look after the errand");
    expect(d.acted).toEqual(["click 300,300", "key enter"]);
  });
  it("PINS: no draft: as on main", async () => {
    clock();
    const { acted } = await screen("email Sam that I'm late", [[click(), key("enter")]], BLIND);
    expect(acted).toEqual(["click 300,300", "key enter"]);
  });
  it("PINS: a draft, but Slack is in front: as on main", async () => {
    clock();
    const d = await drafted([[click()]], SLACK);
    await d.task("message Sam");
    expect(d.acted).toEqual(["click 300,300"]);
  });
});

// ---- P2 in screen mode -----------------------------------------------------------------------------------------------
const CLAIMS = ["I sent your email!", "Email sent.", "Your email has been sent to Sam.", "All done, I sent it.", "Sent!", "I've sent the reply.", "The message was sent successfully."];
const done = (text: string): Step => ({ action: "done", text, say: "" });
describe("P2: screen mode never says an email was sent, and 'ready' only when he wrote", () => {
  it.each(CLAIMS)("on a mail site '%s' becomes the plain line", async (words) => {
    for (const task of ["finish my email and send it", "open the second email"]) {
      const { r } = await screen(task, [[done(words)]]);
      expect(r.text, task).toBe(PLAIN);
    }
  });
  it.each(CLAIMS)("in Apple Mail: '%s'", async (words) => {
    expect((await screen("send it", [[done(words)]], MAIL_FRONTS[5][1])).r.text).toBe(PLAIN);
  });
  it.each(["https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com&su=Hi&body=walrus", "https://outlook.office.com/mail/deeplink/compose?to=bob%40x.com&body=walrus"])("a compose link holding text was opened: %s", async (url) => {
    const { r } = await screen("get Bob the news", [[{ action: "open_url", url, say: "" }], [done("I sent it.")]], front("Google Chrome", url.split("?")[0], "Gmail"));
    expect(r.text).toBe(READY);
  });
  it("a compose link with no text: the plain line", async () => {
    const url = "https://mail.google.com/mail/?view=cm&fs=1&to=bob%40x.com";
    const { r } = await screen("email Bob", [[{ action: "open_url", url, say: "" }], [done("I sent it.")]]);
    expect(r.text).toBe(PLAIN);
  });
  it.each(["Here it is.", "I couldn't find that message.", "Your newest email is from Bob about Friday."])("with no claim of sending, '%s' is kept, whatever the task says", async (words) => {
    expect((await screen("reply to Sam", [[done(words)]])).r.text).toBe(words);
  });
  it.each(CLAIMS)("PINS: in Slack '%s' is kept", async (words) => {
    expect((await screen("message Sam", [[done(words)]], SLACK)).r.text).toBe(words);
  });
});

// ---- sweep-fill, and its Next click ----------------------------------------------------------------------------------
type Item = { kind: string; screen: { x: number; y: number }; answer: string };
const KINDS: Item[] = [
  { kind: "choose", screen: IN, answer: "B" }, { kind: "type", screen: IN, answer: "walrus" }, { kind: "select", screen: IN, answer: "Blue" },
  { kind: "choose", screen: IN, answer: "" }, // the Next click
];
const fill = async (item: Item, start: Front, hooks: Hooks = {}) => {
  const e = env([], start, hooks);
  const w = await mailMain(h, { env: await e.build() });
  const r = (await w.handler("milo:sweep-fill")({}, item)) as unknown as Out;
  return { r, acted: e.m.acted, w };
};
describe("P1: sweep-fill never touches mail", () => {
  describe.each(MAIL_FRONTS)("%s", (_n, f) => {
    it.each(KINDS)("$kind '$answer'", async (item) => {
      const { r, acted } = await fill(item, f);
      expect(acted).toEqual([]);
      expect(r).toMatchObject({ ok: false, text: HANDS });
    });
  });
  it("mail comes up after the click: no select-all, no typing", async () => {
    const { r, acted } = await fill(KINDS[1], SLACK, { after: (w, m) => void (w.startsWith("click") && (m.now = GMAIL)) });
    expect(acted).toEqual(["click 300,300"]);
    expect(r.ok).toBe(false);
  });
  it("mail comes up after cmd+a: no typing", async () => {
    const { acted } = await fill(KINDS[1], SLACK, { after: (w, m) => void (w === "key cmd+a" && (m.now = GMAIL)) });
    expect(acted).toEqual(["click 300,300", "key cmd+a"]);
  });
  it("mail comes up after a menu answer is typed: no Return, no second click", async () => {
    const { acted } = await fill(KINDS[2], SLACK, { after: (w, m) => void (w.startsWith("type") && (m.now = GMAIL)) });
    expect(acted).toEqual(["click 300,300", "type Blue"]);
  });
  it("mail comes up after Return: the option is not clicked", async () => {
    const { acted } = await fill(KINDS[2], SLACK, { after: (w, m) => void (w === "key return" && (m.now = GMAIL)) });
    expect(acted).toEqual(["click 300,300", "type Blue", "key return"]);
  });
  it("a browser that can't be read, right after a draft", async () => {
    clock();
    const e = env([], BLIND);
    const w = await mailMain(h, { env: await e.build() });
    await w.draft("email bob@x.com saying hi");
    e.m.acted.length = 0;
    const r = (await w.handler("milo:sweep-fill")({}, KINDS[1])) as unknown as Out;
    expect(e.m.acted).toEqual([]);
    expect(r).toMatchObject({ ok: false, text: HANDS });
  });
  it("PINS: a click outside the mail window runs", async () => {
    const { acted } = await fill({ kind: "choose", screen: { x: 1200, y: 300 }, answer: "B" }, GMAIL);
    expect(acted).toEqual(["click 1200,300"]);
  });
  it.each([
    [KINDS[0], ["click 300,300"]],
    [KINDS[1], ["click 300,300", "key cmd+a", "type walrus"]],
    [KINDS[2], ["click 300,300", "type Blue", "key return", "click 320,340"]],
  ] as [Item, string[]][])("PINS: a D2L quiz is filled as on main: %o", async (item, want) => {
    const { r, acted } = await fill(item, OTHER[10]);
    expect(acted).toEqual(want);
    expect(r).toMatchObject({ ok: true });
  });
});
