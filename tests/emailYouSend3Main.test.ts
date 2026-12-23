// Email round 3 (last), screen mode: Q4 (no task-level refusal; each action is judged, only with a mail site really in
// front), Q6 (short questions). main.ts's own doTask with a fake screen planner. PINS are what main does: every
// scripted action runs. Tests only: the builder never edits them.
import { describe, expect, it, vi } from "vitest";
import { mainScope } from "./emailYouSendMainScope";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email3-main", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));

// (round 4, P1 and P2: with mail in front no click, typing or key, whatever the task; nothing written = the plain line)
const HANDS = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you.";
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";
type Step = { action: string; say?: string; keys?: string; text?: string; x?: number; y?: number; url?: string; app?: string };
type Front = { app?: string; url?: string; win?: string };
const GMAIL: Front = { url: "https://mail.google.com/mail/u/0/#inbox", win: "Inbox - Gmail - Google Chrome" };
const click = (say: string, x = 100): Step => ({ action: "click", say, x, y: x });
const DONE: Step = { action: "done", text: "Done.", say: "" };

const screen = async (task: string, rounds: Step[][], front: Front = GMAIL) => {
  const acted: string[] = [];
  let looks = 0;
  const appName = front.app ?? "Google Chrome";
  const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/")).catch(() => ({}))) as Record<string, unknown>;
  const env: Record<string, unknown> = {
    ...(await load("emailWho")),
    ...(await load("commit")),
    plan: () => ({ steps: [], rest: "" }),
    bridgeConnected: () => false,
    frontApp: async () => appName,
    activeTab: async () => ({ url: front.url ?? "", title: front.url ? (front.win ?? "") : "" }),
    frontWindow: async () => ({ title: front.win ?? "", app: appName }),
    captureScreen: async () => ({ ok: true, shot: { full: {}, pxPerPt: 1, bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 } } }),
    toJpeg: () => ({ b64: "", size: { width: 1000, height: 1000 }, k: 1 }),
    nextActions: async () => ({ ok: true, data: rounds[looks++] ?? [DONE] }),
    click: async (x: number) => void acted.push(`click ${x}`),
    typeText: async (t: string) => void acted.push(`type ${t}`),
    pressKeys: async (k: string) => void acted.push(`key ${k}`),
    openUrl: async (u: string) => void acted.push(`open ${u}`),
    openApp: async (a: string) => (acted.push(`app ${a}`), a),
    sleep: async () => {},
    bb: () => {},
    sendStep: () => {},
    did: () => "a1",
    overlay: null,
    globalShortcut: { register: () => {}, unregister: () => {} },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0 } }) },
  };
  const doTask = new Function("scope", "with (scope) { return (t) => doTask(t); }")(mainScope(env)) as (t: string) => Promise<{ ok: boolean; status?: string; text: string }>;
  const r = await doTask(task);
  return { r, acted };
};

const PLAN: Step[][] = [[click("Clicking the box"), { action: "type", text: "walrus", say: "Typing" }, { action: "key", keys: "enter", say: "Press Enter" }]];
const AS_MAIN = ["click 100", "type walrus", "key enter"];
const NOT_EMAIL = [
  "message Sam on Slack", "message Sam that I'm here", "write a poem in Notion", "write a paragraph in my essay", "open the second email", "delete the spam email",
  "open my email", "read the newest email from Bob", "read Sam's reply", "search my inbox for the syllabus", "archive the newsletter", "mark the first email as unread",
  "star the email from Professor Lee", "send the notes to Bob", "draft a thank you to Sam", "send it", "post hello in the group chat", "open the syllabus attachment",
  "find the message about Friday", "add the exam to my calendar", "write my name in the doc", "respond to the discussion post", "fill in the form on D2L",
  "open a new tab and search for email etiquette",
];
describe("P1: a task that is not writing an email stops too with Gmail in front", () => {
  it("at least 20 tasks", () => expect(NOT_EMAIL.length).toBeGreaterThanOrEqual(20));
  it.each(NOT_EMAIL)("'%s'", async (task) => {
    const { r, acted } = await screen(task, PLAN);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: HANDS });
  });
});

const WRITES = [
  "email Sam that I'm late", "reply to Sam", "respond to Sam's email", "forward the syllabus to mom", "write an email to Bob", "draft an email to Sam",
  "send an email to the dean", "Milo, reply to the last one", "can you email my professor about Friday", "please write an email to Bob",
];
describe("Q4: a task that writes an email: no click, typing, Enter or Space on a mail site", () => {
  it.each(WRITES)("'%s'", async (task) => {
    const { r, acted } = await screen(task, PLAN);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: HANDS });
  });
  it.each([
    [{ action: "type", text: "walrus", say: "Typing" }],
    [{ action: "double_click", x: 5, y: 5, say: "Opening" }],
    [{ action: "key", keys: "enter", say: "" }],
    [{ action: "key", keys: "space", say: "" }],
  ] as Step[][])("first action %j", async (step) => {
    const { r, acted } = await screen("reply to Sam", [[step]]);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ text: HANDS });
  });
  it("opening an app or an address always runs", async () => {
    const { r, acted } = await screen("email Sam that I'm late", [[{ action: "open_app", app: "Google Chrome", say: "Opening Chrome" }, { action: "open_url", url: "https://mail.google.com/", say: "Opening Gmail" }], [click("Compose")]]);
    expect(acted).toEqual(["app Google Chrome", "open https://mail.google.com/"]);
    expect(r).toMatchObject({ text: HANDS });
  });
});

describe("Q4: only with a mail site really in front", () => {
  it.each([
    ["a Google Doc called Economic Outlook 2027", { url: "https://docs.google.com/document/d/x/edit", win: "Economic Outlook 2027 - Google Docs - Google Chrome" }],
    ["the same, by title alone", { win: "Economic Outlook 2027 - Google Docs - Google Chrome" }],
    ["a page about Gmail, by title alone", { win: "Gmail tips for students - YouTube - Google Chrome" }],
    ["a tab on Slack whose title says Gmail", { url: "https://app.slack.com/client/T1/C1", win: "Sam - Gmail" }],
    ["a calendar page", { url: "https://outlook.office.com/calendar/view/week", win: "Calendar - Jake - Outlook" }],
    ["Notes, not a browser", { app: "Notes", win: "Ideas - Gmail" }],
    ["Word, Economic Outlook", { app: "Microsoft Word", win: "Economic Outlook 2027" }],
  ] as [string, Front][])("%s: a writing task and a send click run", async (_n, front) => {
    const { acted } = await screen("reply to Sam", [[click("Clicking Send"), { action: "type", text: "walrus", say: "Typing" }]], front);
    expect(acted).toEqual(["click 100", "type walrus"]);
  });
  it.each([
    { win: "Inbox (3) - jake@tcu.edu - Gmail" }, { win: "Inbox - jake@tcu.edu - Gmail - Google Chrome" }, { win: "Mail - Jake - Outlook" },
    { win: "Inbox - jake@yahoo.com - Yahoo Mail" }, { win: "Inbox - iCloud Mail" }, { app: "Safari", win: "Inbox - jake@tcu.edu - Gmail" },
  ] as Front[])("no tab address, a browser window ending like mail: %j", async (front) => {
    const { r, acted } = await screen("reply to Sam", PLAN, front);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ text: HANDS });
  });
  it.each(["https://us.mail.yahoo.com/d/folders/1", "https://beta.icloud.com/mail/", "https://outlook.office.com.mcas.ms/mail/"])("new mail host %s", async (url) => {
    const { r, acted } = await screen("reply to Sam", PLAN, { url });
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ text: HANDS });
  });
});

describe("P1: a send click or a sending key stops with the hands-off line", () => {
  it.each([
    [click("Clicking Send")], [{ action: "key", keys: "cmd+enter", say: "" }], [{ action: "key", keys: "alt+s", say: "" }],
    [{ action: "key", keys: "enter", say: "Press Enter to send" }],
  ] as Step[][])("in 'message Sam on Slack' while Gmail is still in front: %j", async (step) => {
    const { r, acted } = await screen("message Sam on Slack", [[step]]);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: HANDS });
  });
});

describe("Q6: short questions about sending, in screen mode", () => {
  it.each(["Send it?", "Send this to Sam?", "Good to send?", "Want this sent?", "Ready for me to send?"])("'%s': the line", async (q) => {
    const { r } = await screen("open my email", [[{ action: "ask", text: q, say: "" }]]);
    expect(r).toMatchObject({ status: "done", text: PLAIN });
  });
  it("PINS: who to send it to is asked", async () => {
    const { r } = await screen("open my email", [[{ action: "ask", text: "Who should I send it to?", say: "" }]]);
    expect(r).toMatchObject({ status: "ask", text: "Who should I send it to?" });
  });
});

// ---- C2: mail in its own window (an installed web app, or a desktop mail app) -----------------------------------------
const APPS = ["Gmail", "Outlook", "Yahoo Mail", "iCloud Mail", "Mail", "Microsoft Outlook", "Spark", "Airmail", "Thunderbird", "Superhuman", "Mimestream", "Canary Mail"];
const inApp = (app: string): Front => ({ app, win: "Inbox" });
const READS = ["open the second email", "read the newest email from Bob", "delete the spam email", "search my inbox for the syllabus"];
describe("C2: (a) a send click or a sending key always stops", () => {
  it.each(APPS)("%s", async (app) => {
    for (const step of [click("Clicking Send"), { action: "key", keys: "cmd+enter", say: "" }, { action: "key", keys: "alt+s", say: "" }, { action: "key", keys: "enter", say: "Press Enter to send" }] as Step[]) {
      const { r, acted } = await screen("read the newest email", [[step]], inApp(app));
      expect(acted, JSON.stringify(step)).toEqual([]);
      expect(r, JSON.stringify(step)).toMatchObject({ ok: true, text: HANDS });
    }
  });
  it("Apple Mail's own send key, cmd+shift+d", async () => {
    const { r, acted } = await screen("read the newest email", [[{ action: "key", keys: "cmd+shift+d", say: "" }]], inApp("Mail"));
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ text: HANDS });
  });
});

describe("C2: (b) a writing task stops", () => {
  it.each(APPS)("%s", async (app) => {
    for (const step of [click("Compose"), { action: "type", text: "walrus", say: "Typing" }, { action: "key", keys: "enter", say: "" }, { action: "key", keys: "space", say: "" }] as Step[]) {
      const { r, acted } = await screen("reply to Sam", [[step]], inApp(app));
      expect(acted, JSON.stringify(step)).toEqual([]);
      expect(r, JSON.stringify(step)).toMatchObject({ ok: true, text: HANDS });
    }
  });
  it("opening the app runs, then nothing is written", async () => {
    const { r, acted } = await screen("email Sam that I'm late", [[{ action: "open_app", app: "Mail", say: "Opening Mail" }], PLAN[0]], inApp("Mail"));
    expect(acted).toEqual(["app Mail"]);
    expect(r).toMatchObject({ text: HANDS });
  });
});

describe("P1: reading and deleting in a mail app stop too", () => {
  it.each(APPS.flatMap((a) => READS.map((t) => [a, t])))("%s, '%s'", async (app, task) => {
    const { r, acted } = await screen(task, PLAN, inApp(app));
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: HANDS });
  });
});

describe("C2: another app whose title only mentions mail is not mail", () => {
  it.each([
    ["Slack", "Inbox - Gmail"], ["Notes", "Mail - Outlook"], ["Microsoft Word", "Outlook"], ["Preview", "Scan - iCloud Mail"], ["Messages", "Gmail"],
    ["Mailchimp", "Campaigns - Gmail"], ["Spark AR Studio", "Project"], ["Microsoft Teams", "Sam | Microsoft Outlook"],
  ])("PINS: %s ('%s'): a writing task and a send click run", async (app, win) => {
    const { acted } = await screen("reply to Sam", [[click("Clicking Send"), { action: "type", text: "walrus", say: "Typing" }, { action: "key", keys: "cmd+enter", say: "" }]], { app, win });
    expect(acted).toEqual(["click 100", "type walrus", "key cmd+enter"]);
  });
});
