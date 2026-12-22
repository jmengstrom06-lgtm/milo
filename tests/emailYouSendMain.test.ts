// Email for launch: Milo writes, the student presses Send. Main's side (M1 to M4, M7, M13): main.ts's own
// milo:google-draft and milo:google-send, with the real composeEmail (only the AI, the mail lookup and the profile
// are faked). Tests only: the builder never edits them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ME, mailMain, toOf } from "./emailYouSendMainScope";

const h = vi.hoisted(() => ({
  logs: [] as unknown[][],
  ai: { to: "me", subject: "zebra budget", body: "secret walrus body" },
  lookup: "",
  profile: {} as Record<string, string>,
}));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-email-main", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => void h.logs.push(a), onLog: () => {} }));
vi.mock("../src/main/google", () => ({ findAddress: async () => h.lookup, gmailSearch: async () => [] }));
vi.mock("../src/main/profile", () => ({ getProfile: () => h.profile }));
vi.mock("../src/main/brain", () => ({ persona: () => "", callTool: async () => ({ ok: true, data: { ...h.ai } }) }));

const SELF = "Draft an email to myself in Gmail saying test.";
const READY = (who: string) => `Your email to ${who} is ready in Gmail. Look it over, then press Send when you're happy with it.`;
const BLANK = "Your email is open in Gmail. Add the address, look it over, then press Send when you're happy with it.";
const DRAFTS = (who: string) => `Your email to ${who} is in your Gmail drafts. Look it over, then press Send when you're happy with it.`;
const NEVER = "I leave sending to you, so nothing goes out by mistake. It's ready in Gmail: just press Send.";
const YOURS = "What's your email? Or say open it blank.";
const PROF = "What's Professor Weltman's email? Or say open it blank.";
const REQ = "email Professor Weltman that I will miss Friday";

beforeEach(() => {
  h.logs.length = 0;
  h.ai = { to: "me", subject: "zebra budget", body: "secret walrus body" };
  h.lookup = "";
});
const world = async (to = "me", o: Parameters<typeof mailMain>[1] & { lookup?: string } = {}) => {
  h.ai.to = to;
  h.lookup = o.lookup ?? "";
  return mailMain(h, o);
};

// ---- M1 --------------------------------------------------------------------------------------------------------------
type Who = {
  selfEmail: (o: { profile: { email?: string; school_email?: string }; account: { email: string; guest: boolean } }) => string;
  toSelf: (request: string, to: string, name?: string) => boolean;
};
const who = async () => (await import(/* @vite-ignore */ ["..", "src", "main", "emailWho"].join("/"))) as Who;

describe("M1: src/main/emailWho.ts", () => {
  it("selfEmail: profile, else a real account's (never a guest's), else school, else empty", async () => {
    const { selfEmail } = await who();
    const acct = { email: "acct@tcu.edu", guest: false };
    expect(selfEmail({ profile: { email: ME, school_email: "s@tcu.edu" }, account: acct })).toBe(ME);
    expect(selfEmail({ profile: { school_email: "s@tcu.edu" }, account: acct })).toBe("acct@tcu.edu");
    expect(selfEmail({ profile: { school_email: "s@tcu.edu" }, account: { ...acct, guest: true } })).toBe("s@tcu.edu");
    expect(selfEmail({ profile: {}, account: { ...acct, guest: true } })).toBe("");
  });
  it.each([
    [SELF, "me"],
    ["email myself the list", "myself"],
    ["send me an email saying call mom", "me"],
    ["Milo, email me that the lab is due", "me"],
    ["write an email to myself about Friday", "Jake"],
  ])("toSelf: '%s'", async (request, to) => expect((await who()).toSelf(request, to, "Jake Engstrom")).toBe(true));
  it.each([
    ["email me and Bob", "me"],
    ["email me and Professor Weltman about Friday", "me"],
    ["email my professor and tell him to email me", "my professor"],
    ["send an email to me and Bob saying hi", "me"],
    ["write a note to myself and send it to coach", "coach"],
    ["email me with Bob on it", "me"],
    ["email Bob and me", "Bob"],
    ["reply to the email to me from Professor Weltman saying I'll be there", "Professor Weltman"],
    ["email Sam that he should email me", "Sam"],
    ["email Sam saying hi", "Sam"],
  ])("not only the student: '%s'", async (request, to) => expect((await who()).toSelf(request, to, "Jake Engstrom")).toBe(false));

  it("'to myself' fills in their address (profile)", async () => {
    const w = await world();
    const r = await w.draft(SELF);
    expect(w.urls().map(toOf)).toEqual([ME]);
    expect(r.text).toBe(READY("you"));
  });
  it("no profile email: a real account's", async () => {
    const w = await world("me", { profile: { name: "Jake Engstrom" }, account: { email: "acct@tcu.edu", guest: false, signedIn: true } });
    await w.draft(SELF);
    expect(w.urls().map(toOf)).toEqual(["acct@tcu.edu"]);
  });
});

// ---- M2 --------------------------------------------------------------------------------------------------------------
describe("M2: a made-up address is never used", () => {
  it.each([false, true])("the AI made one up (Gmail API = %s): he asks, nothing opened or drafted", async (gmailApi) => {
    const w = await world("weltman@tcu.edu", { gmailApi });
    const r = await w.draft(REQ);
    expect(r.ok).toBe(false);
    expect(r.needAddress).toBeTruthy();
    expect(r.text).toMatch(/^What's .*email\? Or say open it blank\.$/);
    expect(r.text).not.toContain("weltman@tcu.edu");
    expect([w.urls(), w.apiDrafts, w.did]).toEqual([[], [], []]);
  });
  it("one real and one made up: still asks", async () => {
    const w = await world("bob@x.com, dean@tcu.edu");
    const r = await w.draft("email bob@x.com and the dean saying hi");
    expect(r.needAddress).toBeTruthy();
    expect(w.urls()).toEqual([]);
  });
  it.each([
    ["typed", "email bob@x.com saying hi", "bob@x.com", "", "bob@x.com"],
    ["spoken", "email weltman at tcu dot edu saying hi", "weltman@tcu.edu", "", "weltman@tcu.edu"],
    ["the answer to his question", `${REQ} (send it to weltman@tcu.edu)`, "weltman@tcu.edu", "", "weltman@tcu.edu"],
    ["from a real lookup", "email Sam saying hi", "Sam", "sam@y.com", "sam@y.com"],
  ])("%s: used, and read out", async (_n, request, to, lookup, want) => {
    const w = await world(to, { lookup });
    const r = await w.draft(request);
    expect(w.urls().map(toOf), r.text).toEqual([want]);
    expect(r.text).toBe(READY(want));
  });
});

// ---- M3 --------------------------------------------------------------------------------------------------------------
describe("M3: no address: he asks before opening anything", () => {
  it.each([
    [true, false],
    [false, false],
    [true, true],
  ])("a person (helper = %s, Gmail API = %s)", async (helper, gmailApi) => {
    const w = await world("Professor Weltman", { helper, gmailApi });
    const r = await w.draft(REQ);
    expect(r).toMatchObject({ ok: false, needAddress: "Professor Weltman", text: PROF });
    expect([w.urls(), w.apiDrafts, w.did]).toEqual([[], [], []]);
  });
  it.each([false, true])("themselves with no known address (Gmail API = %s); a guest's is never used", async (gmailApi) => {
    const w = await world("me", { gmailApi, profile: { name: "Jake Engstrom" }, account: { email: "guest1@milo.app", guest: true, signedIn: true } });
    const r = await w.draft(SELF);
    expect(r).toMatchObject({ ok: false, text: YOURS });
    expect(r.needAddress).toBeTruthy();
    expect([w.urls(), w.apiDrafts, w.did]).toEqual([[], [], []]);
  });
  it("the address they give for themselves is used", async () => {
    const w = await world("me", { profile: { name: "Jake Engstrom" } });
    await w.draft(`${SELF} (send it to jake@mail.com)`);
    expect(w.urls().map(toOf)).toEqual(["jake@mail.com"]);
  });
  it.each(["email me and Bob", "email me and Professor Weltman about Friday"])("'%s' never comes down to the student alone", async (request) => {
    const w = await world("me");
    const r = await w.draft(request);
    expect(r.needAddress).toBeTruthy();
    expect(w.urls()).toEqual([]);
  });
  it("'email my professor and tell him to email me' is not to the student", async () => {
    const w = await world("my professor");
    const r = await w.draft("email my professor and tell him to email me");
    expect(r.needAddress).toBeTruthy();
    expect(w.urls()).toEqual([]);
  });
  it.each([
    ["Professor Weltman", REQ, false],
    ["me", SELF, false],
    ["weltman@tcu.edu", REQ, false],
    ["Professor Weltman", REQ, true],
  ])("{ blank: true } (AI said '%s', case %#): opens with an empty To", async (to, request, gmailApi) => {
    const w = await world(to, { gmailApi, profile: { name: "Jake Engstrom" } });
    const r = await w.draft(request, { blank: true });
    expect(r).toMatchObject({ ok: true, opened: true, text: BLANK });
    expect(w.urls().length).toBe(1);
    expect(toOf(w.urls()[0])).toBe("");
    expect(r).not.toHaveProperty("draftId");
  });
});

// ---- M4 --------------------------------------------------------------------------------------------------------------
describe("M4: what he says when it is open", () => {
  it.each([true, false])("helper connected = %s: the same lines, the email text not read out", async (helper) => {
    const w = await world("me", { helper });
    const r = await w.draft(SELF);
    expect(r).toMatchObject({ ok: true, opened: true, text: READY("you") });
    expect(r.text).not.toContain("walrus");
    expect(r).not.toHaveProperty("draftId");
    expect(w.urls().length).toBe(1);
    expect(w.commands.map((c) => c.cmd).filter((c) => c !== "new_tab" && c !== "gmail_compose"), "nothing is clicked or typed").toEqual([]);
  });
  it("to someone else, without the helper: their address", async () => {
    const w = await world("bob@x.com", { helper: false });
    expect((await w.draft("email bob@x.com saying hi")).text).toBe(READY("bob@x.com"));
  });
});

// ---- M7 --------------------------------------------------------------------------------------------------------------
describe("M7: Gmail API drafts", () => {
  it.each([
    ["me", SELF, "you", ME],
    ["bob@x.com", "email bob@x.com saying hi", "bob@x.com", "bob@x.com"],
  ])("to %s: in their drafts, no send question, no draftId", async (to, request, said, sentTo) => {
    const w = await world(to, { gmailApi: true });
    const r = await w.draft(request);
    expect(w.apiDrafts.map((d) => d.to)).toEqual([sentTo]);
    expect(r).toMatchObject({ ok: true, text: DRAFTS(said) });
    expect(r).not.toHaveProperty("draftId");
  });
  it("milo:google-send stays, and refuses: nothing is sent", async () => {
    const w = await world("me", { gmailApi: true });
    await w.draft(SELF);
    const r = await w.send("d1");
    expect(r).toMatchObject({ ok: false, text: NEVER });
    expect(w.apiSends).toEqual([]);
  });
});

// ---- M13 -------------------------------------------------------------------------------------------------------------
describe("M13: main's logs and metrics carry no address, subject, body or words", () => {
  it.each([
    ["me", SELF, {}],
    ["me", SELF, { gmailApi: true }],
    ["Professor Weltman", REQ, {}],
    ["bob@x.com", "email bob@x.com saying hi", { helper: false }],
  ])("PINS: to %s (%#)", async (to, request, o) => {
    const w = await world(to, o);
    await w.draft(request);
    await w.draft(request, { blank: true });
    await w.send("d1").catch(() => {});
    const all = JSON.stringify([h.logs, w.tracked]);
    for (const x of [ME, "bob@x.com", "zebra", "walrus", "Weltman", "saying"]) expect(all, x).not.toContain(x);
    for (const e of w.did) expect(`${e.title} ${e.detail ?? ""}`).not.toContain("walrus");
  });
  it("preload passes the blank option through", async () => {
    const { readFileSync } = await import("node:fs");
    const { transformSync } = await import("esbuild");
    const calls: unknown[][] = [];
    let api: Record<string, { draft: (...a: unknown[]) => void }> = {};
    const pre = transformSync(readFileSync(new URL("../src/main/preload.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
    const electron = { contextBridge: { exposeInMainWorld: (_n: string, a: typeof api) => (api = a) }, ipcRenderer: { invoke: (...a: unknown[]) => void calls.push(a), on: () => {}, send: () => {}, removeListener: () => {} }, webUtils: {} };
    new Function("require", "module", "exports", pre)(() => electron, { exports: {} }, {});
    api.google.draft("r", { blank: true });
    expect(calls).toEqual([["milo:google-draft", "r", { blank: true }]]);
  });
});
