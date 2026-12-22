// Dec 22 live test, PR E: who "myself" is, and the one place that clicks Gmail's Send button (HIGH risk).
// Tests only: the builder never edits them.
//
// The builder adds src/main/gmailSend.ts (pure: no electron, no activity, no google imports; it may log through
// ./blackbox) with exactly:
//   selfEmail({ profile: { email?, school_email? }, account: { email: string; guest: boolean } }): string
//   toSelf(request: string, to: string, name?: string): boolean          // name = the student's saved name
//   gmailSender({ call, sent }): { remember(d: OpenDraft): void; open(): OpenDraft | null; forget(): void;
//                                  send(): Promise<SendResult> }
//     call(cmd, args?, timeoutMs?)  = bridge.call ; sent(d) = called once after a confirmed send (the activity entry)
//     OpenDraft  = { to: string; subject: string; tabId: number }
//     SendResult = { ok: boolean; text: string; needAddress?: string; changedTo?: string }
//   (the module uses the real setTimeout and Date.now for its 6 s confirm, so fake timers drive it)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGmail, ME, SEND_LABEL, TAB, type Compose } from "./liveEmailFakeGmail";

const logs: unknown[][] = [];
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => void logs.push(a), onLog: () => {} }));

type Draft = { to: string; subject: string; tabId: number };
type Result = { ok: boolean; text: string; needAddress?: string; changedTo?: string };
type Mod = {
  selfEmail: (o: { profile: { email?: string; school_email?: string }; account: { email: string; guest: boolean; signedIn?: boolean } }) => string;
  toSelf: (request: string, to: string, name?: string) => boolean;
  gmailSender: (d: { call: FakeGmail["call"]; sent: (d: Draft) => void }) => { remember: (d: Draft) => void; open: () => Draft | null; forget: () => void; send: () => Promise<Result> };
};
const load = async () => (await import(/* @vite-ignore */ ["..", "src", "main", "gmailSend"].join("/"))) as Mod;

const UNSURE = "I clicked Send but I can't tell if it went. Check your Sent folder.";
const GONE = "That draft isn't open anymore.";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  logs.length = 0;
});
afterEach(() => void vi.useRealTimers());

const setup = async (over: Partial<Compose> = {}, draft: Partial<Draft> = {}) => {
  const { gmailSender } = await load();
  const g = new FakeGmail(over);
  const sent: Draft[] = [];
  const s = gmailSender({ call: g.call, sent: (d) => void sent.push(d) });
  s.remember({ to: ME, subject: "zebra budget", tabId: TAB, ...draft });
  const run = async <T,>(p: Promise<T>) => {
    await vi.advanceTimersByTimeAsync(20_000);
    return p;
  };
  return { g, s, sent, send: () => run(s.send()), run };
};

describe("the normal send", () => {
  it.each(["element", "text", "value"] as const)("recipient shown as a %s: Send clicked once, 'Sent.', one activity entry", async (chipStyle) => {
    const { g, s, sent, send } = await setup({ chipStyle });
    const r = await send();
    expect(r).toMatchObject({ ok: true, text: "Sent." });
    expect(g.clicked()).toEqual([SEND_LABEL]);
    expect(sent.length).toBe(1);
    expect(s.open(), "the approval is used up").toBeNull();
  });
  it("looks at the draft's own tab", async () => {
    const { g, send } = await setup();
    await send();
    for (const c of g.calls.filter((x) => x.cmd === "snapshot" || x.cmd === "click")) expect(c.args.tabId).toBe(TAB);
  });
  it.each(["inbox", "closed", "slow_sent"] as const)("confirmed when the compose is %s", async (after) => {
    const { g, sent, send } = await setup({ after });
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.clicked().length).toBe(1);
    expect(sent.length).toBe(1);
  });
  it("a subject the student changed is fine", async () => {
    const { send } = await setup({ subject: "zebra budget, final" });
    expect(await send()).toMatchObject({ ok: true });
  });
  it("recipient compare ignores capitals", async () => {
    const { send } = await setup({ to: ["Jake@TCU.edu"] });
    expect(await send()).toMatchObject({ ok: true });
  });
  it("a second send after it went does nothing", async () => {
    const { g, sent, send } = await setup();
    await send();
    expect((await send()).ok).toBe(false);
    expect(g.clicked().length).toBe(1);
    expect(sent.length).toBe(1);
  });
  it("nothing remembered: nothing is touched", async () => {
    const { g, s, send } = await setup();
    s.forget();
    expect((await send()).ok).toBe(false);
    expect(g.calls.filter((c) => c.cmd === "click")).toEqual([]);
  });
  it("one draft at a time: the newer one is the open one", async () => {
    const { s } = await setup();
    s.remember({ to: "bob@x.com", subject: "Hi", tabId: 9 });
    expect(s.open()).toEqual({ to: "bob@x.com", subject: "Hi", tabId: 9 });
  });
});

describe("never to the wrong place", () => {
  it.each([
    ["empty To", { to: [] }],
    ["empty To, though the page's address and the account still show the old one", { to: [], body: "test", account: ME }],
    ["empty To, an address only in the body", { to: [], body: "write bob@x.com back" }],
  ])("%s: needAddress, no click", async (_n, over) => {
    const { g, sent, send } = await setup(over as Partial<Compose>);
    const r = await send();
    expect(r.ok).toBe(false);
    expect(r.needAddress).toBeTruthy();
    expect(g.clicked()).toEqual([]);
    expect(sent).toEqual([]);
  });
  it("an address in the body doesn't stop a right recipient", async () => {
    const { send } = await setup({ body: "my other one is jake@home.com" });
    expect(await send()).toMatchObject({ ok: true });
  });
  it("recipient changed after he read it out: not sent, changedTo, and only a new yes sends it", async () => {
    const { g, s, sent, send } = await setup({ to: ["bob@x.com"] });
    const r = await send();
    expect(r).toMatchObject({ ok: false, changedTo: "bob@x.com" });
    expect(r.text).toContain("bob@x.com");
    expect(r.text).toMatch(/\?$/);
    expect(g.clicked()).toEqual([]);
    expect(sent).toEqual([]);
    expect(s.open()?.to, "he now asks about the new address").toBe("bob@x.com");
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.clicked().length).toBe(1);
  });
  it("a second person added to the approved one: not sent", async () => {
    const { g, send } = await setup({ to: [ME, "prof@tcu.edu"] });
    const r = await send();
    expect(r.ok).toBe(false);
    expect(r.changedTo).toContain("prof@tcu.edu");
    expect(g.clicked()).toEqual([]);
  });
  it("tab gone: says so, forgets it, no click", async () => {
    const { g, s, send } = await setup({ gone: true });
    expect(await send()).toMatchObject({ ok: false, text: GONE });
    expect(g.clicked()).toEqual([]);
    expect(s.open()).toBeNull();
  });
  it.each(["https://mail.google.com.evil.example/mail/?view=cm", "https://d2l.tcu.edu/d2l/home"])("the tab now shows %s: no click", async (url) => {
    const { g, send } = await setup({ url });
    expect(await send()).toMatchObject({ ok: false, text: GONE });
    expect(g.clicked()).toEqual([]);
  });
  it.each([
    [["More send options", "Schedule send"]],
    [["Schedule send"]],
    [["More send options"]],
    [["Send later", "Send feedback", "Schedule send", "More send options"]],
    [[]],
  ])("no real Send button (%j): nothing is clicked", async (buttons) => {
    const { g, sent, send } = await setup({ buttons });
    const r = await send();
    expect(r.ok).toBe(false);
    expect(g.clicked()).toEqual([]);
    expect(sent).toEqual([]);
  });
  it("picks Send among the look-alikes", async () => {
    const { g, send } = await setup({ buttons: ["Send feedback", "Send later", "Schedule send", "More send options", "Send"] });
    await send();
    expect(g.clicked()).toEqual(["Send"]);
  });
});

describe("unconfirmed and racing: clicked exactly once", () => {
  it.each(["nothing", "hang", "click_throws"] as const)("after = %s: the honest line, one click, no second try ever", async (after) => {
    const { g, s, sent, send } = await setup({ after });
    // (click_throws still marks the page as sent: the click may have landed, so either answer is fine there)
    const r = await send();
    if (after !== "click_throws") expect(r).toMatchObject({ ok: false, text: UNSURE });
    expect(g.clicked().length).toBe(1);
    if (after !== "click_throws") expect(sent).toEqual([]);
    expect(s.open(), "the approval was used up before the click").toBeNull();
    await send();
    expect(g.clicked().length).toBe(1);
  });
  it("it keeps looking for up to 6 s, not forever", async () => {
    const { s } = await setup({ after: "nothing" });
    let out: Result | null = null;
    void s.send().then((r) => (out = r));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(out, "still confirming at 3 s").toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(out, "done by 8 s").not.toBeNull();
  });
  it("two sends at once: one click, one 'Sent.'", async () => {
    const { g, s, sent, run } = await setup();
    const both = await run(Promise.all([s.send(), s.send()]));
    expect(g.clicked()).toEqual([SEND_LABEL]);
    expect(both.filter((r) => r.ok).length).toBe(1);
    expect(sent.length).toBe(1);
  });
});

describe("its logs carry no address, subject or body", () => {
  it("across a send, a changed recipient, an empty To, a gone tab and an unconfirmed click", async () => {
    for (const over of [{}, { to: ["bob@x.com"] }, { to: [] }, { gone: true }, { after: "nothing" }, { after: "hang" }, { buttons: [] }] as Partial<Compose>[]) {
      const { send } = await setup({ body: "secret walrus body", ...over });
      await send();
    }
    const all = JSON.stringify(logs);
    for (const s of [ME, "bob@x.com", "zebra", "walrus", "mail.google.com/mail"]) expect(all, s).not.toContain(s);
  });
});

describe("E1: selfEmail", () => {
  const acct = { email: "account@tcu.edu", guest: false };
  it("profile.email first", async () => {
    const { selfEmail } = await load();
    expect(selfEmail({ profile: { email: "p@x.com", school_email: "s@tcu.edu" }, account: acct })).toBe("p@x.com");
  });
  it("then the account email", async () => {
    const { selfEmail } = await load();
    expect(selfEmail({ profile: { school_email: "s@tcu.edu" }, account: acct })).toBe("account@tcu.edu");
  });
  it("never a guest's: school email, else nothing", async () => {
    const { selfEmail } = await load();
    const guest = { email: "guest123@milo.app", guest: true };
    expect(selfEmail({ profile: { school_email: "s@tcu.edu" }, account: guest })).toBe("s@tcu.edu");
    expect(selfEmail({ profile: {}, account: guest })).toBe("");
  });
  it("nothing saved: empty, never invented", async () => {
    const { selfEmail } = await load();
    expect(selfEmail({ profile: {}, account: { email: "", guest: false } })).toBe("");
  });
});

describe("E1: toSelf", () => {
  const NAME = "Jake Engstrom";
  it.each([
    ["Draft an email to myself in Gmail saying test.", "Jake"],
    ["send an email to me saying hi", "Jake"],
    ["write an email for myself about laundry", ""],
    ["email myself the reading list", "myself"],
    ["draft an email to my own email saying test", "Jake"],
    ["write an email", "me"],
    ["write an email", "myself"],
    ["write an email", "self"],
  ])("self: %s (to %s)", async (request, to) => {
    const { toSelf } = await load();
    expect(toSelf(request, to, NAME)).toBe(true);
  });
  it.each([
    ["email Jake about lunch", "Jake"],
    ["email my professor and tell him to email me", "my professor"],
    ["email Professor Weltman for me", "Professor Weltman"],
    ["draft an email to my professor for me saying I'm sick", "my professor"],
    ["send an email to bob@x.com saying call me", "bob@x.com"],
    ["email Sam and ask him to send the notes to me", "Sam"],
    ["email mom that I can take care of it myself", "mom"],
    ["email my advisor about my schedule", "my advisor"],
  ])("not self: %s (to %s)", async (request, to) => {
    const { toSelf } = await load();
    expect(toSelf(request, to, NAME)).toBe(false);
  });
});
