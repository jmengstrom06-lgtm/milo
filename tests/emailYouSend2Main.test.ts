// Email round 2, main's side: R8 (names), R11 (own address for someone else, gmailSendDraft gone) on main.ts's own
// draft handler; R3 (screen mode) on main.ts's own doTask with a fake screen planner. Tests only. Free.
// New helpers that the draft handler or doTask use must live in src/main/emailWho.ts or src/main/commit.ts.
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ME, mailMain, mainScope } from "./emailYouSendMainScope";

const h = vi.hoisted(() => ({ ai: { to: "me", subject: "zebra budget", body: "secret walrus body" }, lookup: "", profile: {} as Record<string, string> }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email2-main", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/google", () => ({ findAddress: async () => h.lookup, gmailSearch: async () => [] }));
vi.mock("../src/main/profile", () => ({ getProfile: () => h.profile }));
vi.mock("../src/main/brain", () => ({ persona: () => "", callTool: async () => ({ ok: true, data: { ...h.ai } }) }));

beforeEach(() => {
  h.ai = { to: "me", subject: "zebra budget", body: "secret walrus body" };
  h.lookup = "";
});
const draft = async (to: string, request: string, lookup = "") => {
  h.ai.to = to;
  h.lookup = lookup;
  const w = await mailMain(h);
  return { w, r: await w.draft(request) };
};
const ask = (who: string) => `What's ${who} email? Or say open it blank.`;
const THEIRS = "What's their email address? Or say open it blank.";

describe("R8: how he names who he is asking about", () => {
  it.each([
    ["my professor", "email my professor that I will miss Friday", ask("your professor's")],
    ["my mom", "email my mom that I will be late", ask("your mom's")],
    ["my boss", "email my boss that I will be late", ask("your boss's")],
    ["My Professor", "email My Professor that I will miss Friday", ask("your professor's")],
    ["Professor Weltman", "email Professor Weltman that I will miss Friday", ask("Professor Weltman's")],
    ["Sam", "email Sam saying hi", ask("Sam's")],
  ])("'%s'", async (to, request, want) => expect((await draft(to, request)).r.text).toBe(want));
  it.each([
    ["", "write an email saying the party moved"],
    ["", "draft an email about the lab"],
    ["the recipient", "write an email saying the party moved"],
    ["the guy from the group project who still owes me his notes", "email the guy from the group project who still owes me his notes that I need them"],
    ["bob@", "write an email saying hi"],
  ])("odd or missing name '%s'", async (to, request) => {
    const { w, r } = await draft(to, request);
    expect(r.text).toBe(THEIRS);
    expect(r.needAddress).toBeTruthy();
    expect(w.urls()).toEqual([]);
  });
});

describe("R11: the student's own address is never used for someone else", () => {
  it.each([
    [ME, "email Bob saying hi", ""],
    [ME.toUpperCase(), "email Bob saying hi", ""],
    [ME, "email my professor that I will miss Friday", ""],
    ["Bob", "email Bob saying hi", ME],
  ])("AI '%s' for '%s' (lookup '%s'): asks", async (to, request, lookup) => {
    const { w, r } = await draft(to, request, lookup);
    expect(r.ok).toBe(false);
    expect(r.needAddress).toBeTruthy();
    expect(w.urls()).toEqual([]);
  });
  it("PINS: 'to myself' still opens to the student", async () => {
    const { r } = await draft(ME, "draft an email to myself saying test");
    expect(r.ok).toBe(true);
  });
  it("gmailSendDraft is gone", () => {
    const src = ["google.ts", ...readdirSync(new URL("../src/main", import.meta.url)).filter((f) => f.endsWith(".ts"))];
    for (const f of src) expect(readFileSync(new URL(`../src/main/${f}`, import.meta.url), "utf8"), f).not.toContain("gmailSendDraft");
  });
});

// ---- R3: screen mode -----------------------------------------------------------------------------------------------
const CANT = "I don't click or type inside your email this way. If you want an email written, tell me who it's for and what to say, and I'll open a draft for you."; // (round 4, P1)
const PLAIN = "I leave sending to you, so look it over and press Send when you're happy with it.";
type Step = { action: string; say?: string; keys?: string; text?: string; x?: number; y?: number; url?: string };
type Front = { url?: string; tab?: string; win?: string };
const GMAIL: Front = { url: "https://mail.google.com/mail/u/0/#inbox", tab: "Inbox - Gmail", win: "Inbox - Gmail - Google Chrome" };
const click = (say: string, x = 100): Step => ({ action: "click", say, x, y: x });
const DONE: Step = { action: "done", text: "Done.", say: "" };

/** main.ts's doTask in screen mode (no Chrome helper). `rounds` = what the screen planner answers, one per look.
 *  `front` = what is in front; an open_url step puts `after` in front. */
const screen = async (task: string, rounds: Step[][], front: Front = GMAIL, after?: Front) => {
  let now = front;
  const acted: string[] = [];
  let looks = 0;
  const load = async (p: string) => (await import(/* @vite-ignore */ ["..", "src", "main", p].join("/")).catch(() => ({}))) as Record<string, unknown>;
  const env: Record<string, unknown> = {
    ...(await load("emailWho")),
    ...(await load("commit")),
    plan: () => ({ steps: [], rest: "" }),
    bridgeConnected: () => false,
    frontApp: async () => "Google Chrome",
    activeTab: async () => ({ url: now.url ?? "", title: now.tab ?? "" }),
    frontWindow: async () => ({ title: now.win ?? "", app: "Google Chrome" }),
    captureScreen: async () => ({ ok: true, shot: { full: {}, pxPerPt: 1, bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 } } }),
    toJpeg: () => ({ b64: "", size: { width: 1000, height: 1000 }, k: 1 }),
    nextActions: async () => ({ ok: true, data: rounds[looks++] ?? [DONE] }),
    click: async (x: number) => void acted.push(`click ${x}`),
    typeText: async (t: string) => void acted.push(`type ${t}`),
    pressKeys: async (k: string) => void acted.push(`key ${k}`),
    openUrl: async (u: string) => {
      acted.push(`open ${u}`);
      if (after) now = after;
    },
    openApp: async (a: string) => a,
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
const hands = (acted: string[]) => acted.filter((a) => !a.startsWith("open "));
const WRITE_PLAN: Step[][] = [[click("Clicking Compose"), { action: "type", text: "walrus", say: "Typing the message" }, { action: "key", keys: "tab", say: "Next box" }]];

// (round 3, Q4: only the anchored email forms count. "message Sam", "send the notes to Bob", "draft a thank you" and
// "send it" left this list: they run as on main, tested in emailYouSend3Main.test.ts)
const WRITES = [
  "email Bob that I'm late", "e-mail the professor about Friday", "reply to the last one", "forward this to mom", "write an email to Bob",
  "respond to Sam's email saying yes", "send an email to the dean", "draft an email to Sam",
];
const MAIL_FRONTS: [string, Front][] = [
  ["Gmail tab", { url: GMAIL.url }],
  ["Outlook tab", { url: "https://outlook.office.com/mail/" }],
  ["OWA tab", { url: "https://webmail.tcu.edu/owa/" }],
  ["AOL tab", { url: "https://mail.aol.com/d/folders/1" }],
  ["Proton tab", { url: "https://mail.proton.me/u/0/inbox" }],
  ["Gmail title", { win: "Inbox (3) - jake@tcu.edu - Gmail" }],
  ["Outlook title", { win: "Mail - Jake - Outlook" }],
  ["Yahoo title", { win: "Inbox - jake@yahoo.com - Yahoo Mail" }],
  ["iCloud title", { win: "Inbox - iCloud Mail" }],
  ["AOL title", { win: "Inbox - AOL Mail" }],
  ["Proton title", { win: "Inbox | jake@proton.me | Proton Mail" }],
];
describe("R3: in screen mode he never starts writing on a mail site", () => {
  it.each(WRITES)("'%s' on Gmail: no click, no typing, the line", async (task) => {
    const { r, acted } = await screen(task, WRITE_PLAN);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: CANT });
  });
  it.each(MAIL_FRONTS)("%s", async (_n, front) => {
    const { r, acted } = await screen("reply to Sam saying yes", WRITE_PLAN, front);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: CANT });
  });
  it("the mail site comes up after his first step: nothing more", async () => {
    const { r, acted } = await screen("reply to Sam saying yes", [[{ action: "open_url", url: "https://mail.google.com/", say: "Opening Gmail" }], ...WRITE_PLAN], { url: "https://example.com/" }, GMAIL);
    expect(hands(acted)).toEqual([]);
    expect(r).toMatchObject({ text: CANT });
  });
  // (round 4, P1: no task check: a reading task does not click or press in mail either)
  it.each(["open my email", "check my email", "read the newest email from Bob", "open the message from Professor Lee", "read Sam's reply"])("'%s' does not click", async (task) => {
    const { r, acted } = await screen(task, [[click("Opening it", 100), { action: "key", keys: "enter", say: "Open it" }]]);
    expect(acted).toEqual([]);
    expect(r).toMatchObject({ ok: true, text: CANT });
  });
  it.each([
    [click("Clicking Send")],
    [click("Pressing the blue send button")],
    [{ action: "double_click", say: "Send it off", x: 100, y: 100 }],
    [{ action: "key", keys: "enter", say: "Press Enter to send" }],
    [{ action: "key", keys: "space", say: "Send" }],
    [{ action: "key", keys: "cmd+enter", say: "" }],
    [{ action: "key", keys: "super+enter", say: "" }],
    [{ action: "key", keys: "alt+s", say: "" }],
    [{ action: "key", keys: "option+s", say: "" }],
  ] as Step[][])("in a reading task, a send step never runs: %j", async (step) => {
    const { acted } = await screen("read the newest email", [[step]]);
    expect(acted).toEqual([]);
  });
  it.each(["Want me to send it?", "Should I press Send?"])("the planner asks '%s': the plain line, not the question", async (q) => {
    const { r } = await screen("read the newest email", [[{ action: "ask", text: q, say: "" }]]);
    expect(r).toMatchObject({ ok: true, status: "done", text: PLAIN });
  });
  it("PINS: another question on a mail site is still asked", async () => {
    const { r } = await screen("open the email from Sam", [[{ action: "ask", text: "Which Sam do you mean?", say: "" }]]);
    expect(r).toMatchObject({ status: "ask", text: "Which Sam do you mean?" });
  });
  it.each(["message Sam on Slack that I'm here", "reply to Sam saying yes", "send it"])("PINS: not a mail site, '%s' works as before", async (task) => {
    const front = { url: "https://app.slack.com/client/T1/C1", tab: "Slack", win: "Slack - Google Chrome" };
    const { acted } = await screen(task, [[click("Clicking Send"), { action: "type", text: "hi", say: "Typing" }]], front);
    expect(acted).toEqual(["click 100", "type hi"]);
  });
});
