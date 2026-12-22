// Dec 22 live test, PR E: main's side. milo:google-draft and milo:google-send-open (run from main.ts on recorders and
// a fake Gmail tab), the web-task planner's "already approved" rule (webagent.ts), the dead server key
// (gateway.ts) and the checkup. Tests only: the builder never edits them. Free: no network, no Electron, no AI.
//
// Names the builder adds (match exactly):
//   ipcMain.handle("milo:google-draft", (_e, request: string, opts?: { blank?: boolean }))
//   ipcMain.handle("milo:google-send-open", ...)   made with gmailSender from "./gmailSend" (call = the bridge)
//   preload: google.draft(request, opts?) and google.sendOpen()
//   gateway.ts: export function brainKeyRejected(): boolean
//   checkup.ts: Probe.keyRejected?: boolean
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGmail, ME, SEND_LABEL, TAB, type Compose } from "./liveEmailFakeGmail";

const h = vi.hoisted(() => ({
  logs: [] as unknown[][],
  plans: [] as unknown[],
  seen: [] as { task: string; history: string[] }[],
  clicks: [] as unknown[],
  snap: { url: "https://mail.google.com/mail/u/0/", elements: [{ id: "1", tag: "div", role: "button", label: "Send", inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } }] as unknown[] },
  backend: null as null | (() => Promise<Response | null>),
  dir: "",
}));
vi.mock("electron", () => ({ app: { getPath: () => h.dir || "/tmp", getVersion: () => "0.0.0", isPackaged: false, getAppPath: () => "/tmp" }, shell: {}, clipboard: {} }));
vi.mock("../src/main/blackbox", () => ({ log: (...a: unknown[]) => void h.logs.push(a), onLog: () => {} }));
vi.mock("../src/main/brain", () => ({
  webActions: async (task: string, _page: string, history: string[]) => {
    h.seen.push({ task, history: [...history] });
    return { ok: true, data: [h.plans.shift() ?? { action: "done", say: "", text: "Done." }] };
  },
}));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => true,
  call: async (cmd: string, args: unknown) => {
    if (cmd === "click") h.clicks.push(args);
    if (cmd === "snapshot") return { tabId: 1, title: "t", total: 1, text: "", canvasHeavy: false, focused: null, scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 0, zoom: 1 }, ...h.snap };
    if (cmd === "tabs") return [];
    return {};
  },
}));
vi.mock("../src/main/hands", () => ({ activateApp: async () => {}, quitApp: async () => {} }));
vi.mock("../src/main/account", () => ({ backend: async () => (h.backend ? h.backend() : null) }));
vi.mock("../src/main/usage", () => ({ guard: (model: string) => ({ model }), record: () => {} }));

import { checklist, type Probe } from "../src/main/checkup";
import { TURN_IN_LINE } from "../src/main/commit";

h.dir = mkdtempSync(join(tmpdir(), "milo-live-email-"));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = readFileSync(resolve(ROOT, "src/main/main.ts"), "utf8");
beforeEach(() => {
  h.logs.length = 0;
  h.plans.length = 0;
  h.seen.length = 0;
  h.clicks.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// =====================================================================================================================
// Running main.ts's own handlers
// =====================================================================================================================
const js = (code: string) => transformSync(code, { loader: "ts" }).code.trim().replace(/;$/, "");
/** The end of the bracket opened at `open` (skips strings, template text and comments). */
function closeOf(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === "\\") i++;
    } else if (c === "/" && s[i + 1] === "/") i = s.indexOf("\n", i);
    else if (c === "/" && s[i + 1] === "*") i = s.indexOf("*/", i + 2) + 1;
    else if (c === "/" && /[(,=:&|!?]\s*$/.test(s.slice(Math.max(0, i - 6), i))) {
      for (i++; i < s.length && s[i] !== "/" && s[i] !== "\n"; i++) if (s[i] === "\\") i++;
    } else if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i;
  }
  throw new Error(`no matching bracket at ${open}`);
}
/** A top-level declaration of main.ts. */
function topDecl(name: string): string | null {
  const fn = new RegExp(`^(?:async )?function ${name}\\b`, "m").exec(MAIN);
  if (fn) {
    const paren = MAIN.indexOf("(", fn.index);
    const brace = MAIN.indexOf("{\n", closeOf(MAIN, paren));
    return MAIN.slice(fn.index, closeOf(MAIN, brace) + 1);
  }
  const v = new RegExp(`^(?:const|let) ${name}\\b`, "m").exec(MAIN);
  if (!v) return null;
  let depth = 0;
  for (let i = v.index; i < MAIN.length; i++) {
    const c = MAIN[i];
    if (c === "(" || c === "[" || c === "{") (i = closeOf(MAIN, i)), depth;
    else if (c === '"' || c === "'" || c === "`") for (i++; MAIN[i] !== c; i++) MAIN[i] === "\\" && i++;
    else if (c === ";" || (c === "\n" && MAIN[i - 1] !== "=")) return MAIN.slice(v.index, i).replace(/;$/, "") + ";";
  }
  return null;
}
/** main.ts's code with `env` as its world. Names not in env: main's own top-level declarations, then a recorder. */
function mainScope(env: Record<string, unknown>, missing: string[]) {
  const scope: Record<string, unknown> = new Proxy(env, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      const d = topDecl(k);
      if (d) {
        t[k] = undefined;
        t[k] = new Function("scope", `with (scope) { ${js(d)};\nreturn ${k}; }`)(scope);
        return t[k];
      }
      missing.push(k);
      return (t[k] = () => undefined);
    },
    set: (t, k, v) => ((t[k as string] = v), true),
  });
  return scope;
}
const handlerSrc = (channel: string) => {
  const at = MAIN.indexOf(`ipcMain.handle("${channel}"`);
  if (at < 0) throw new Error(`main.ts has no handler for ${channel}`);
  const open = MAIN.indexOf("(", at);
  const inner = MAIN.slice(open + 1, closeOf(MAIN, open));
  return inner.slice(inner.indexOf(",") + 1).trim().replace(/,$/, "");
};

type Draft = { to: string; subject: string; body: string; found: boolean };
type Reply = Record<string, unknown> & { ok: boolean; text: string };
type Opts = { draft?: Partial<Draft>; helper?: boolean; gmailApi?: boolean; profile?: Record<string, string>; account?: { email: string; guest: boolean; signedIn: boolean }; gmail?: Partial<Compose> };
const world = async (o: Opts = {}) => {
  const data: Draft = { to: "Jake", subject: "zebra budget", body: "secret walrus body", found: false, ...o.draft };
  const g = new FakeGmail(o.gmail);
  const did: unknown[] = [];
  const tracked: unknown[] = [];
  const opened: string[] = [];
  const apiDrafts: Draft[] = [];
  const helper = o.helper !== false;
  const sendModule = await import(/* @vite-ignore */ ["..", "src", "main", "gmailSend"].join("/")).catch(() => ({}));
  const env: Record<string, unknown> = {
    ...(sendModule as Record<string, unknown>),
    composeEmail: async () => ({ ok: true, data: { ...data } }),
    hasGmail: () => !!o.gmailApi,
    gmailDraft: async (d: Draft) => (apiDrafts.push({ ...d }), { draftId: "d1", link: "https://mail.google.com/d1" }),
    bridgeConnected: () => helper,
    ext: (cmd: string, args?: Record<string, unknown>) => (helper ? g.call(cmd, args) : Promise.reject(new Error("Chrome extension not connected"))),
    call: undefined,
    openUrl: async (url: string) => void opened.push(url),
    shell: { openExternal: async (url: string) => void opened.push(url) },
    did: (e: unknown) => (did.push(e), "a1"),
    track: (...a: unknown[]) => void tracked.push(a),
    bb: (...a: unknown[]) => void h.logs.push(a),
    getProfile: () => o.profile ?? { name: "Jake Engstrom", email: ME },
    account: () => o.account ?? { email: ME, guest: false, signedIn: true },
    googleStatus: () => ({ ready: true, connected: false, email: null }),
    GoogleNotConnected: class extends Error {},
  };
  env.call = env.ext;
  const missing: string[] = [];
  const scope = mainScope(env, missing);
  const handler = (channel: string) => new Function("scope", `with (scope) { return ${js(`(${handlerSrc(channel)})`)}; }`)(scope) as (...a: unknown[]) => Promise<Reply>;
  const run = async (p: Promise<Reply>) => {
    await vi.advanceTimersByTimeAsync(20_000);
    return p;
  };
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  return {
    g, did, tracked, opened, apiDrafts, missing,
    draft: (request: string, opts?: unknown) => run(handler("milo:google-draft")({}, request, opts)),
    sendOpen: () => run(handler("milo:google-send-open")({})),
    /** every address Milo opened in a browser, by either road */
    urls: () => [...opened, ...g.calls.filter((c) => c.cmd === "new_tab").map((c) => String(c.args.url))],
  };
};
const toOf = (url: string) => new URL(url).searchParams.get("to") ?? "";
const SELF = "Draft an email to myself in Gmail saying test.";

describe("E1: 'to myself' goes to the student's own address", () => {
  it("web path: the compose link has it, and he says 'to you'", async () => {
    const w = await world();
    const r = await w.draft(SELF);
    expect(w.urls().map(toOf), w.missing.join(",")).toEqual([ME]);
    expect(r.text).not.toMatch(/Add Jake/);
    expect(r.text).toBe(`It's written and open in Gmail, to you, subject "zebra budget". Want me to send it?`);
  });
  it("no profile email: the account's", async () => {
    const w = await world({ profile: { name: "Jake Engstrom" }, account: { email: "acct@tcu.edu", guest: false, signedIn: true } });
    await w.draft(SELF);
    expect(w.urls().map(toOf)).toEqual(["acct@tcu.edu"]);
  });
  it("a guest account's address is never used: asks, opens nothing", async () => {
    const w = await world({ profile: { name: "Jake Engstrom" }, account: { email: "guest1@milo.app", guest: true, signedIn: true } });
    const r = await w.draft(SELF);
    expect(r.ok).toBe(false);
    expect(r.needAddress).toBeTruthy();
    expect(r.text).toMatch(/open it blank\.$/);
    expect(w.urls()).toEqual([]);
  });
  it("Gmail-API path: the draft goes to the student, no asking", async () => {
    const w = await world({ gmailApi: true });
    const r = await w.draft(SELF);
    expect(w.apiDrafts.map((d) => d.to)).toEqual([ME]);
    expect(r).toMatchObject({ ok: true, draftId: "d1" });
  });
  it("PINS: someone else's address is used as said", async () => {
    const w = await world({ draft: { to: "bob@x.com", found: true } });
    await w.draft("email bob@x.com saying hi");
    expect(w.urls().map(toOf)).toEqual(["bob@x.com"]);
  });
});

describe("E2: no address: ask first, never an empty draft", () => {
  const REQ = "email Professor Weltman that I will miss Friday";
  const data = { to: "Professor Weltman", found: false };
  it.each([true, false])("helper connected = %s: needAddress, nothing opened, nothing logged as done", async (helper) => {
    const w = await world({ helper, draft: data });
    const r = await w.draft(REQ);
    expect(r).toMatchObject({ ok: false, needAddress: "Professor Weltman", text: "What's Professor Weltman's email? Or say open it blank." });
    expect(w.urls()).toEqual([]);
    expect(w.did).toEqual([]);
  });
  it("'open it blank': opens with an empty To, says so, asks no send question", async () => {
    const w = await world({ draft: data });
    const r = await w.draft(REQ, { blank: true });
    expect(r.ok).toBe(true);
    expect(w.urls().length).toBe(1);
    expect(toOf(w.urls()[0])).toBe("");
    expect(r.text).toMatch(/address|blank/i);
    expect(r.text).not.toMatch(/Want me to send it/);
  });
});

describe("E3 and E4: the open draft, through the handlers", () => {
  it("helper connected: sendable, and send-open sends that tab once", async () => {
    const w = await world();
    const r = await w.draft(SELF);
    expect(r).toMatchObject({ ok: true, opened: true, sendable: true, to: ME, subject: "zebra budget" });
    const s = await w.sendOpen();
    expect(s, w.missing.join(",")).toMatchObject({ ok: true, text: "Sent." });
    expect(w.g.clicked()).toEqual([SEND_LABEL]);
    expect(w.g.calls.find((c) => c.cmd === "click")!.args.tabId).toBe(TAB);
    expect(w.did.length, "the draft, then the send").toBe(2);
    await w.sendOpen();
    expect(w.g.clicked().length).toBe(1);
  });
  it("to someone else: he reads the address out", async () => {
    const w = await world({ draft: { to: "bob@x.com", found: true } });
    const r = await w.draft("email bob@x.com saying hi");
    expect(r.text).toBe(`It's written and open in Gmail, to bob@x.com, subject "zebra budget". Want me to send it?`);
  });
  it("helper not connected: not sendable, no question, and send-open clicks nothing", async () => {
    const w = await world({ helper: false });
    const r = await w.draft(SELF);
    expect(r).toMatchObject({ ok: true, sendable: false });
    expect(r.text).toMatch(/Check it and hit Send when you're ready\.$/);
    expect(r.text).not.toContain("?");
    expect(w.opened.length).toBe(1);
    expect((await w.sendOpen()).ok).toBe(false);
    expect(w.g.clicked()).toEqual([]);
  });
  it("nothing drafted: send-open clicks nothing", async () => {
    const w = await world();
    expect((await w.sendOpen()).ok).toBe(false);
    expect(w.g.clicked()).toEqual([]);
  });
  it("no log or metric from draft or send carries the address, subject or body", async () => {
    const w = await world();
    await w.draft(SELF);
    await w.sendOpen();
    const all = JSON.stringify([h.logs, w.tracked]);
    for (const s of [ME, "zebra", "walrus", "in Gmail saying"]) expect(all, s).not.toContain(s);
  });
  it("preload passes both calls through", () => {
    const pre = readFileSync(resolve(ROOT, "src/main/preload.ts"), "utf8");
    expect(pre).toMatch(/sendOpen:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("milo:google-send-open"\)/);
    expect(pre).toMatch(/draft:[^\n]*ipcRenderer\.invoke\("milo:google-draft",\s*request,\s*opts\)/);
  });
});

// =====================================================================================================================
// E6: an approved web task
// =====================================================================================================================
describe("E6: runWebTask after the student's yes", () => {
  const YES = "\n(The student said yes, go ahead with what you asked about.)";
  const FIRST = "(The student already said yes to this. Do it now. Ask only if something needed is missing.)";
  const AGAIN = "(They already said yes. Do the step now.)";
  let nth = 0;
  const run = async (name: string) => {
    // (a remembered task is replayed by its shape, numbers blanked: every run gets its own words)
    const word = "abcdefghijklmnopqrstuvwxyz"[nth++];
    const task = name.replace("\n", ` ${word}${word}\n`);
    const { runWebTask } = await import("../src/main/webagent");
    return runWebTask(task, [], () => {}, () => false, async () => {});
  };
  const ask = (text: string) => ({ action: "ask", say: "", text });
  const click = { action: "click", id: "1", say: "Sending" };

  it("the planner is told up front", async () => {
    await run(`finish the first chore${YES}`);
    expect(h.seen[0].history[0]).toBe(FIRST);
  });
  it.each([
    "Want me to send it as is?", "Should I send it?", "It's filled in. Ready to send it?", "Shall I go ahead and send?", "OK to send it now?",
  ])("'%s' while approved: planned again, then it sends", async (q) => {
    h.plans.push(ask(q), click);
    const r = await run(`send the note about ${q.length} apples${YES}`);
    expect(r.status).toBe("done");
    expect(h.clicks.length).toBe(1);
    expect(h.seen[1].history).toContain(AGAIN);
  });
  it("a second approval ask is passed on", async () => {
    h.plans.push(ask("Want me to send it?"), ask("Want me to send it?"), click);
    const r = await run(`send the second letter${YES}`);
    expect(r).toMatchObject({ status: "ask", text: "Want me to send it?" });
    expect(h.seen.length).toBe(2);
    expect(h.clicks).toEqual([]);
  });
  it("once per run, not once per step", async () => {
    h.plans.push(ask("Want me to send it?"), { action: "scroll", direction: "down", say: "" }, ask("Should I send it?"), click);
    const r = await run(`send the third parcel${YES}`);
    expect(r).toMatchObject({ status: "ask", text: "Should I send it?" });
    expect(h.clicks).toEqual([]);
  });
  it.each(["Who should it go to?", "What should the subject say?", "Which account should I use?"])("a missing fact ('%s') is passed on at once", async (q) => {
    h.plans.push(ask(q), click);
    const r = await run(`send a postcard number ${q.length}${YES}`);
    expect(r).toMatchObject({ status: "ask", text: q });
    expect(h.seen.length).toBe(1);
  });
  it("PINS: not approved, the question is passed on and no yes is claimed", async () => {
    h.plans.push(ask("Want me to send it?"));
    const r = await run("send the unapproved memo\n");
    expect(r).toMatchObject({ status: "ask", text: "Want me to send it?" });
    expect(h.seen.length).toBe(1);
    expect(JSON.stringify(h.seen[0].history)).not.toMatch(/already said yes/);
  });
  it.each([false, true])("PINS: graded work on D2L is never turned in, even approved (asks first = %s)", async (asksFirst) => {
    const was = h.snap;
    h.snap = { url: "https://d2l.tcu.brightspace.com/d2l/lms/dropbox", elements: [{ id: "1", tag: "button", label: "Submit", inView: true, rect: { x: 1, y: 1, w: 1, h: 1 } }] };
    if (asksFirst) h.plans.push(ask("Should I submit it?"));
    h.plans.push(click);
    const r = await run(`turn in the worksheet ${asksFirst}${YES}`);
    h.snap = was;
    expect(h.clicks).toEqual([]);
    expect(r.status).toBe("ask");
    if (!asksFirst) expect(r.text).toBe(TURN_IN_LINE);
  });
});

// =====================================================================================================================
// E10: a dead server key
// =====================================================================================================================
describe("E10: the server's key is rejected", () => {
  const BODY = { system: "s", messages: [{ role: "user", content: "hi" }] };
  const gateway = async (statuses: (number | null)[], key: string) => {
    vi.resetModules();
    vi.stubEnv("ANTHROPIC_API_KEY", key);
    const direct = vi.fn(async (_url: string, _init?: unknown) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", direct);
    h.backend = async () => {
      const s = statuses.length > 1 ? statuses.shift()! : statuses[0];
      return s === null ? null : new Response("{}", { status: s });
    };
    const g = (await import("../src/main/gateway")) as unknown as { anthropic: (b: unknown) => Promise<Response>; brainKeyRejected: () => boolean };
    return { g, direct };
  };
  afterEach(() => void (h.backend = null));
  it.each([401, 403])("%i with a developer key: falls back to it, and remembers", async (status) => {
    const { g, direct } = await gateway([status], "sk-local");
    expect((await g.anthropic(BODY)).status).toBe(200);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(String(direct.mock.calls[0][0])).toContain("api.anthropic.com");
    expect(g.brainKeyRejected()).toBe(true);
  });
  it("401 with no local key: passed on, nothing called directly, remembered", async () => {
    const { g, direct } = await gateway([401], "");
    expect((await g.anthropic(BODY)).status).toBe(401);
    expect(direct).not.toHaveBeenCalled();
    expect(g.brainKeyRejected()).toBe(true);
  });
  it("a good answer later clears it", async () => {
    const { g } = await gateway([401, 200], "");
    await g.anthropic(BODY);
    await g.anthropic(BODY);
    expect(g.brainKeyRejected()).toBe(false);
  });
  it("PINS: a 429 is passed on, never to the local key", async () => {
    const { g, direct } = await gateway([429], "sk-local");
    expect((await g.anthropic(BODY)).status).toBe(429);
    expect(direct).not.toHaveBeenCalled();
  });
  it("starts false", async () => {
    const { g } = await gateway([200], "");
    expect(g.brainKeyRejected()).toBe(false);
  });
});

describe("E10: the checkup says so", () => {
  const good: Probe = {
    devKey: false, signedIn: true, aiServer: true, portal: "", d2l: null,
    google: { ready: true, connected: false, works: null, reconnect: false },
    chrome: { running: false, extension: true }, perms: { screen: true, hands: true, mic: true },
  };
  const ai = (p: Record<string, unknown>) => checklist({ ...good, ...p } as Probe).find((i) => i.id === "ai")!;
  const DEAD = "Milo's server key stopped working. Jake has to replace it.";
  it.each([false, true])("signed in, key rejected (dev key = %s): broken, with the line", (devKey) => {
    expect(ai({ devKey, keyRejected: true })).toMatchObject({ ok: false, detail: DEAD });
  });
  it("signed in with a developer key and a good server: the developer line is not used", () => {
    expect(ai({ devKey: true })).toMatchObject({ ok: true, detail: "Connected." });
  });
  it("PINS: signed out with a developer key: the developer line", () => {
    expect(ai({ devKey: true, signedIn: false, aiServer: null })).toMatchObject({ ok: true, detail: "Using this Mac's developer key." });
  });
  it("probeCheckup asks the server even with a developer key, and passes the rejection on", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-local");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (asked.push(url), new Response(JSON.stringify({ anthropic: true }), { status: 200 })));
    const env: Record<string, unknown> = {
      account: () => ({ signedIn: true, email: ME, guest: false }),
      SUPABASE_URL: "https://server.example.test", SUPABASE_ANON: "anon",
      brainKeyRejected: () => true,
      refreshGoogleConfig: async () => true,
      googleStatus: () => ({ ready: true, connected: false }),
      isRunning: async () => false,
      bridgeConnected: () => true,
      pauseState: () => ({ on: false }),
      systemPreferences: { getMediaAccessStatus: () => "granted", isTrustedAccessibilityClient: () => true },
    };
    const missing: string[] = [];
    const probe = (mainScope(env, missing).probeCheckup as (p: string) => Promise<Record<string, unknown>>);
    const p = await probe("");
    expect(asked.join(" ")).toContain("/functions/v1/milo/health");
    expect(p.keyRejected).toBe(true);
    expect(p.aiServer).toBe(true);
  });
});
