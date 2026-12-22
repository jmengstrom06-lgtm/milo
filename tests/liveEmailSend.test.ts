// Dec 22 live test, PR E: who "myself" is, and the one place that clicks Gmail's Send button (HIGH risk).
// Tests only: the builder never edits them. Round 2: the draft is verified ONLY with the extension's gmail_compose
// (run as shipped on a fake of the real Gmail layout), never from page text.
//
// src/main/gmailSend.ts (pure: no electron, no activity, no google imports; it may log through ./blackbox):
//   selfEmail({ profile: { email?, school_email? }, account: { email: string; guest: boolean } }): string
//   toSelf(request: string, to: string, name?: string): boolean          // name = the student's saved name
//   gmailSender({ call, sent }): { remember(d): string; open(): Open | null; forget(): void; send(askId): Promise<SendResult> }
//     call(cmd, args?, timeoutMs?) = bridge.call ; sent(d) = called once after a confirmed send
//     d    = { to: string /* one address, or several as "a@x, b@y": what he reads out */, subject, tabId, draft /* id at open time */ }
//     remember returns the askId of this question; Open = d & { askId }
//     SendResult = { ok, text, needAddress?, changedTo? /* "a@x, b@y": every recipient now */, askId? }
//   send(askId): a stale, used or missing id clicks nothing. A refusal with nothing clicked keeps the draft and
//   open().askId (also result.askId) is the id the next send takes.
//   (the module uses the real setTimeout and Date.now for its waits, so fake timers drive it)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUTTONS, DRAFT_ID, FakeGmail, ME, SEND_LABEL, TAB, type Compose } from "./liveEmailFakeGmail";

const logs: unknown[][] = [];
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => void logs.push(a), onLog: () => {} }));

type Draft = { to: string; subject: string; tabId: number; draft: string };
type Result = { ok: boolean; text: string; needAddress?: string; changedTo?: string; askId?: string };
type Sender = { remember: (d: Draft) => string; open: () => (Draft & { askId: string }) | null; forget: () => void; send: (askId?: string) => Promise<Result> };
type Mod = {
  selfEmail: (o: { profile: { email?: string; school_email?: string }; account: { email: string; guest: boolean; signedIn?: boolean } }) => string;
  toSelf: (request: string, to: string, name?: string) => boolean;
  gmailSender: (d: { call: FakeGmail["call"]; sent: (d: Draft) => void }) => Sender;
};
const load = async () => (await import(/* @vite-ignore */ ["..", "src", "main", "gmailSend"].join("/"))) as Mod;

const UNSURE = "I clicked Send but I can't tell if it went. Check your Sent folder.";
const GONE = "That draft isn't open anymore.";
const OLD = "It's ready in Gmail. Hit Send when you like it.";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  logs.length = 0;
});
afterEach(() => void vi.useRealTimers());

const setup = async (over: Partial<Compose> = {}, draft: Partial<Draft> = {}) => {
  const { gmailSender } = await load();
  const g = new FakeGmail(over);
  g.tab();
  const sent: Draft[] = [];
  const s = gmailSender({ call: g.call, sent: (d) => void sent.push(d) });
  const askId = s.remember({ to: ME, subject: "zebra budget", tabId: TAB, draft: DRAFT_ID, ...draft });
  const run = async <T,>(p: Promise<T>) => {
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(30_000);
    return p;
  };
  /** send with the id of the question that is open now */
  const send = (id: string | undefined = s.open()?.askId ?? askId) => run(s.send(id));
  return { g, s, sent, askId, send, run };
};
const addrs = (s?: string) => (s ?? "").toLowerCase().split(/[,;\s]+/).filter(Boolean).sort();

describe("the normal send", () => {
  it("collapsed compose: one click on Send, 'Sent.', one activity entry", async () => {
    const { g, s, sent, send } = await setup();
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
    expect(sent.length).toBe(1);
    expect(s.open(), "the approval is used up").toBeNull();
  });
  it("asks only gmail_compose (never the page's text), reads again right before the click, and clicks sendId", async () => {
    const { g, send } = await setup();
    const button = g.tab().doc.querySelector(`[aria-label="${SEND_LABEL}"]`)!;
    await send();
    expect(g.commands()).not.toContain("snapshot");
    const at = g.commands().indexOf("click");
    expect(g.commands()[at - 1]).toBe("gmail_compose");
    expect(g.commands().slice(0, at).filter((c) => c === "gmail_compose").length).toBeGreaterThanOrEqual(2);
    const click = g.calls[at].args;
    expect(click.tabId).toBe(TAB);
    expect(click.id).toBe(button.dataset.miloId);
    for (const c of g.calls.filter((x) => x.cmd === "gmail_compose")) expect(c.args.tabId).toBe(TAB);
  });
  it.each(["slow_sent"] as const)("confirmed when the compose is %s", async (after) => {
    const { g, sent, send } = await setup({ after });
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
    expect(sent.length).toBe(1);
  });
  it("still loading for 4 s: waits, then sends", async () => {
    const { g, send } = await setup({ loadingMs: 4_000 });
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
  });
  it.each([
    ["a subject the student changed", { subject: "zebra budget, final" }, {}],
    ["capitals", { to: ["Jake@TCU.edu"] }, {}],
    ["an address in the body", { body: "my other one is jake@home.com" }, {}],
    ["two people, both read out", { to: [ME, "prof@tcu.edu"] }, { to: `prof@tcu.edu, ${ME}` }],
    ["cc and bcc already read out", { cc: ["prof@tcu.edu"], bcc: ["bob@x.com"] }, { to: `${ME}, prof@tcu.edu, bob@x.com` }],
  ])("%s: sent", async (_n, over, draft) => {
    const { g, send } = await setup(over, draft);
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
  });
});

describe("G3: one question, one id, one attempt", () => {
  it("remember gives an id, and a new draft gives a new one", async () => {
    const { s, askId } = await setup();
    expect(typeof askId).toBe("string");
    expect(askId).toBeTruthy();
    expect(s.open()).toMatchObject({ to: ME, subject: "zebra budget", tabId: TAB, draft: DRAFT_ID, askId });
    const next = s.remember({ to: "bob@x.com", subject: "Hi", tabId: 9, draft: "d9" });
    expect(next).not.toBe(askId);
    expect(s.open()).toMatchObject({ to: "bob@x.com", tabId: 9 });
  });
  it.each(["nope", ""])("id '%s': no click, the draft stays", async (id) => {
    const { g, s, send } = await setup();
    expect((await send(id)).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
    expect(s.open()).not.toBeNull();
  });
  it("no id at all: no click", async () => {
    const { g, s, run } = await setup();
    expect((await run(s.send())).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
  });
  it("the id of the draft before this one: no click", async () => {
    const { g, s, askId, send } = await setup();
    s.remember({ to: ME, subject: "zebra budget", tabId: TAB, draft: DRAFT_ID });
    expect((await send(askId)).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
  });
  it("the same id again after it went: nothing", async () => {
    const { g, sent, askId, send } = await setup();
    await send(askId);
    expect((await send(askId)).ok).toBe(false);
    expect(g.sendClicks).toBe(1);
    expect(sent.length).toBe(1);
  });
  it("two sends at once: one click, one 'Sent.'", async () => {
    const { g, s, sent, askId, run } = await setup();
    const both = await run(Promise.all([s.send(askId), s.send(askId)]));
    expect(g.sendClicks).toBe(1);
    expect(both.filter((r) => r.ok).length).toBe(1);
    expect(sent.length).toBe(1);
  });
  it("forgotten: nothing is touched", async () => {
    const { g, s, askId, send } = await setup();
    s.forget();
    expect((await send(askId)).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
  });
});

describe("G2: never to the wrong place", () => {
  it.each([
    ["someone else", { to: ["bob@x.com"] }],
    ["a second person added", { to: [ME, "prof@tcu.edu"] }],
    ["a cc added", { cc: ["prof@tcu.edu"] }],
    ["a bcc added (only the collapsed row hints at it)", { bcc: ["boss@x.com"] }],
    ["a look-alike with an umlaut", { to: ["\u00f6jake@tcu.edu"] }],
    ["a look-alike with &", { to: ["mr&jake@tcu.edu"] }],
    ["a look-alike domain", { to: ["jake@tcu.edu\u00e9.com"] }],
  ] as [string, Partial<Compose>][])("%s: not sent", async (_n, over) => {
    const { g, sent, send } = await setup(over);
    const r = await send();
    expect(r.ok).toBe(false);
    expect(g.sendClicks).toBe(0);
    expect(sent).toEqual([]);
  });
  it("the new set is read out with a new id; only that id sends", async () => {
    const { g, s, askId, send } = await setup({ cc: ["prof@tcu.edu"], bcc: ["boss@x.com"] });
    const r = await send(askId);
    expect(addrs(r.changedTo)).toEqual(["boss@x.com", ME, "prof@tcu.edu"]);
    for (const a of [ME, "prof@tcu.edu", "boss@x.com"]) expect(r.text).toContain(a);
    expect(r.text).toMatch(/\?$/);
    expect(r.askId).toBeTruthy();
    expect(r.askId).not.toBe(askId);
    expect(s.open()?.askId).toBe(r.askId);
    expect((await send(askId)).ok, "the old yes is for the old question").toBe(false);
    expect(g.sendClicks).toBe(0);
    expect(await send(r.askId)).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
  });
  it("changed again after that question: asks again", async () => {
    const { g, send } = await setup({ to: ["bob@x.com"] });
    const r = await send();
    g.edit((c) => void c.cc.push("boss@x.com"));
    const r2 = await send(r.askId);
    expect(addrs(r2.changedTo)).toEqual(["bob@x.com", "boss@x.com"]);
    expect(g.sendClicks).toBe(0);
  });
  it("someone removed from what he read out: not sent", async () => {
    const { g, send } = await setup({}, { to: `${ME}, prof@tcu.edu` });
    expect((await send()).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
  });
  it.each([1, 2])("changed between the reads (after read %i): the read right before the click catches it", async (n) => {
    const { g, send } = await setup();
    g.onRead = (i) => void (i === n && g.edit((c) => void c.bcc.push("boss@x.com")));
    await send();
    const clickAt = g.commands().indexOf("click");
    const readsBefore = g.commands().slice(0, clickAt < 0 ? undefined : clickAt).filter((c) => c === "gmail_compose").length;
    // (a click is only allowed if the edit came after the read it followed, which the last read never does)
    if (readsBefore > n) expect(g.sendClicks).toBe(0);
    if (n === 1) expect(g.sendClicks).toBe(0);
  });
  it.each(["to", "cc", "bcc"] as const)("something half typed in %s: not sent, draft kept; sends once it is gone", async (k) => {
    const { g, s, send } = await setup({ typed: { [k]: "bo" } });
    expect((await send()).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
    expect(s.open()).not.toBeNull();
    g.edit((c) => void (c.typed = {}));
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
  });
  it.each([
    ["a chip with no address", { to: [ME, { id: null, name: "Someone" }] }],
    ["a chip that is only a name", { bcc: [{ id: "Professor Weltman", name: "Professor Weltman" }] }],
    ["another email in the same tab (other draft id)", { draft: "#msg-a:r-999", subject: "I quit the team" }],
    ["no draft id on the page", { draft: "" }],
    ["two composes", { composes: 2 }],
    ["no Send button", { buttons: ["More send options", "Schedule send"] }],
    ["only look-alikes", { buttons: ["Send later", "Send feedback", "Schedule send", "More send options"] }],
    ["two Send buttons", { buttons: [SEND_LABEL, "Send"] }],
    ["a look-alike host", { url: "https://mail.google.com.evil.example/mail/u/0/?fs=1&tf=cm" }],
    ["another site", { url: "https://d2l.tcu.edu/d2l/home" }],
  ] as [string, Partial<Compose>][])("%s: no click, the draft is kept", async (_n, over) => {
    const { g, s, sent, send } = await setup(over);
    expect((await send()).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
    expect(sent).toEqual([]);
    expect(s.open()).not.toBeNull();
  });
  it("picks Send among the look-alikes", async () => {
    const { g, send } = await setup({ buttons: ["Send feedback", "Send later", "Schedule send", "More send options", ...BUTTONS] });
    expect(await send()).toMatchObject({ ok: true });
    expect(g.sendClicks).toBe(1);
  });
  it("empty To: needAddress, no click, kept; once added he reads it out before sending", async () => {
    const { g, send } = await setup({ to: [], body: "write bob@x.com back" });
    const r = await send();
    expect(r.ok).toBe(false);
    expect(r.needAddress).toBeTruthy();
    expect(g.sendClicks).toBe(0);
    g.edit((c) => void c.to.push("bob@x.com"));
    const r2 = await send();
    expect(r2.changedTo).toBe("bob@x.com");
    expect(g.sendClicks).toBe(0);
    expect(await send(r2.askId)).toMatchObject({ ok: true });
    expect(g.sendClicks).toBe(1);
  });
  it("never loads: it keeps looking up to 6 s, then says it isn't open, and keeps the draft", async () => {
    const { g, s, askId } = await setup({ loadingMs: 10 * 60_000 });
    let out: Result | null = null;
    void s.send(askId).then((r) => (out = r));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(out, "still looking at 4 s").toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(out).toMatchObject({ ok: false, text: GONE });
    expect(g.sendClicks).toBe(0);
    expect(s.open()).not.toBeNull();
  });
  it("tab gone: says so, forgets it, no click", async () => {
    const { g, s, send } = await setup({ gone: true });
    expect(await send()).toMatchObject({ ok: false, text: GONE });
    expect(g.sendClicks).toBe(0);
    expect(s.open()).toBeNull();
  });
  it("an extension from before gmail_compose: the exact line, never a click", async () => {
    const { g, sent, send } = await setup({ oldExtension: true });
    expect(await send()).toMatchObject({ ok: false, text: OLD });
    expect(g.commands()).not.toContain("click");
    expect(g.sendClicks).toBe(0);
    expect(sent).toEqual([]);
  });
});

describe("unconfirmed: clicked exactly once", () => {
  it.each(["nothing", "hang", "click_throws"] as const)("after = %s: one click, no second try ever", async (after) => {
    const { g, s, sent, askId, send } = await setup({ after, body: "Message sent" });
    const r = await send(askId);
    if (after !== "click_throws") expect(r).toMatchObject({ ok: false, text: UNSURE });
    expect(g.sendClicks).toBe(1);
    if (after !== "click_throws") expect(sent).toEqual([]);
    expect(s.open(), "the approval was used up before the click").toBeNull();
    await send(askId);
    expect(g.sendClicks).toBe(1);
  });
  it("it keeps looking for up to 6 s, not forever", async () => {
    const { s, askId } = await setup({ after: "nothing" });
    let out: Result | null = null;
    void s.send(askId).then((r) => (out = r));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(out, "still confirming at 3 s").toBeNull();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(out, "done by 9 s").not.toBeNull();
  });
});

describe("P9: 'Sent.' only after a click that returned AND Gmail's notice", () => {
  const through = async (wrap: (g: FakeGmail) => FakeGmail["call"], over: Partial<Compose> = {}) => {
    const { gmailSender } = await load();
    const g = new FakeGmail(over);
    g.tab();
    const sent: Draft[] = [];
    const s = gmailSender({ call: wrap(g), sent: (d) => void sent.push(d) });
    const askId = s.remember({ to: ME, subject: "zebra budget", tabId: TAB, draft: DRAFT_ID });
    const p = s.send(askId);
    await vi.advanceTimersByTimeAsync(30_000);
    return { g, sent, r: await p };
  };
  it("the compose tab closes with no notice: not 'Sent.'", async () => {
    const { g, sent, send } = await setup({ after: "closed" });
    expect(await send()).toMatchObject({ ok: false, text: UNSURE });
    expect(g.sendClicks).toBe(1);
    expect(sent).toEqual([]);
  });
  it("the tab closes between the last check and the click: never 'Sent.', no sent entry", async () => {
    const { g, sent, r } = await through((g) => async (cmd, args) => {
      if (cmd === "click") g.gone = true;
      return g.call(cmd, args);
    });
    expect(r.ok).toBe(false);
    expect([GONE, UNSURE]).toContain(r.text);
    expect(g.sendClicks).toBe(0);
    expect(sent).toEqual([]);
  });
  it("the click lands and then throws, with the notice showing: unsure", async () => {
    const { g, sent, r } = await through((g) => async (cmd, args) => {
      const out = await g.call(cmd, args);
      if (cmd === "click") throw new Error("Chrome didn't answer (click)");
      return out;
    });
    expect(r).toMatchObject({ ok: false, text: UNSURE });
    expect(g.sendClicks).toBe(1);
    expect(sent).toEqual([]);
  });
  it("the click lands, throws, and the tab is gone: unsure", async () => {
    const { g, sent, r } = await through((g) => async (cmd, args) => {
      const out = await g.call(cmd, args);
      if (cmd === "click") {
        g.gone = true;
        throw new Error(`No tab with id: ${TAB}.`);
      }
      return out;
    });
    expect(r.ok).toBe(false);
    expect(r.text).toBe(UNSURE);
    expect(g.sendClicks).toBe(1);
    expect(sent).toEqual([]);
  });
  it("the click throws and nothing shows: never 'Sent.'", async () => {
    const { g, sent, send } = await setup({ after: "click_throws" });
    expect(await send()).toMatchObject({ ok: false, text: UNSURE });
    expect(g.sendClicks).toBe(1);
    expect(sent).toEqual([]);
  });
});

describe("P6: more than 5 recipients are never asked about", () => {
  const LOTS = "That's a lot of people. Check it and hit Send yourself.";
  const five = ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"];
  it.each([
    ["six in To", { to: [ME, ...five] }],
    ["three each in To and Bcc", { to: [ME, "a@x.com", "b@x.com"], bcc: ["c@x.com", "d@x.com", "e@x.com"] }],
  ] as [string, Partial<Compose>][])("the draft now has %s: the line, no question, never a click", async (_n, over) => {
    const { g, askId, send } = await setup(over);
    const r = await send(askId);
    expect(r).toMatchObject({ ok: false, text: LOTS });
    expect(r.changedTo).toBeUndefined();
    await send(r.askId ?? askId);
    await send();
    expect(g.sendClicks).toBe(0);
  });
  it("six that were somehow remembered and match: still no click", async () => {
    const { g, send } = await setup({ to: [ME, ...five] }, { to: [ME, ...five].join(", ") });
    expect((await send()).ok).toBe(false);
    expect(g.sendClicks).toBe(0);
  });
  it("PINS: five read out are sent", async () => {
    const all = [ME, ...five.slice(0, 4)];
    const { g, send } = await setup({ to: all }, { to: all.join(", ") });
    expect(await send()).toMatchObject({ ok: true, text: "Sent." });
    expect(g.sendClicks).toBe(1);
  });
});

describe("P11: 'with Bob on it' is not self", () => {
  it.each(["email me with Bob on it", "email me with Professor Lee on it", "send me an email with Bob on it", "email myself with my roommate on it"])("'%s'", async (request) => {
    const { toSelf } = await load();
    expect(toSelf(request, "me", "Jake Engstrom")).toBe(false);
  });
  it("PINS: 'email me with the reading list' is still self", async () => {
    const { toSelf } = await load();
    expect(toSelf("email me with the reading list", "me", "Jake Engstrom")).toBe(true);
  });
});

describe("its logs carry no address, subject or body", () => {
  it("across every outcome", async () => {
    for (const over of [{}, { to: ["bob@x.com"] }, { to: [] }, { gone: true }, { after: "nothing" }, { after: "hang" }, { buttons: [] }, { oldExtension: true }, { typed: { to: "walrus" } }] as Partial<Compose>[]) {
      const { send } = await setup({ body: "secret walrus body", ...over });
      await send();
    }
    const all = JSON.stringify(logs);
    for (const x of [ME, "bob@x.com", "zebra", "walrus", "mail.google.com/mail"]) expect(all, x).not.toContain(x);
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

describe("G6: self only when the student is the ONLY recipient", () => {
  it.each([
    ["email me and Professor Weltman about Friday", "me"],
    ["email me and Professor Weltman about Friday", "Professor Weltman"],
    ["send an email to me and Bob", "me"],
    ["send an email to me and Bob", "Bob"],
    ["email myself and Bob the list", "myself"],
    ["draft an email to Bob and me saying hi", "me"],
    ["reply to the email to me from Professor Weltman saying I'll be there", "Professor Weltman"],
    ["send Sam the note to me from Dr. Lee", "Sam"],
    ["write a note to myself and send it to coach", "coach"],
    ["write a note to myself and send it to coach", "me"],
    ["send a copy to my professor and an email to me", "my professor"],
    ["send an email to me, Bob and Sue", "me"],
    ["email me and cc Bob", "me"],
  ])("not self: %s (to %s)", async (request, to) => {
    const { toSelf } = await load();
    expect(toSelf(request, to, "Jake Engstrom")).toBe(false);
  });
  it.each([
    ["email me saying bring bob and me", "me"],
    ["email myself about me and Bob", "myself"],
  ])("self: %s", async (request, to) => {
    const { toSelf } = await load();
    expect(toSelf(request, to, "Jake Engstrom")).toBe(true);
  });
});
