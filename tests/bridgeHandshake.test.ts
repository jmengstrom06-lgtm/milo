// The app and its Chrome extension prove to each other that they know this launch's secret before anything flows.
// Runs the real bridge.ts and the real extension/background.js (chrome.* stubbed) over real sockets on free ports,
// in temp folders. Fake peers speak the protocol by hand.

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { checklist, type Probe } from "../src/main/checkup";

type Bridge = typeof import("../src/main/bridge") & { stopBridge: () => unknown; extensionTooOld: () => boolean };
type Cfg = Record<string, unknown> & { port: number; token: string };

const ORIGIN = "chrome-extension://hdijeeoabiejhlbcjjdlkanhpkcnngce";
const OUT_OF_DATE = "Milo's Chrome extension is out of date. Update it in Chrome, then try again.";
const BACKGROUND = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");

let root = "";
let bridgeFile = "";
let template: Record<string, unknown> = {}; // what the app writes, so a fake app's connection file has the same fields
const saved = { HOME: process.env.HOME, MILO_LOGS: process.env.MILO_LOGS };
let cleanups: (() => unknown)[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: () => unknown, label: string, ms = 3000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error(`waited ${ms} ms for: ${label}`);
    await sleep(15);
  }
}
const readJson = (f: string): Cfg | null => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const parse = (s: string): any => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const nonce = () => crypto.randomBytes(32).toString("hex");
const mac = (key: string, role: "app" | "ext", port: number, extN: string, appN: string) => crypto.createHmac("sha256", key).update(`milo-bridge-2|${role}|${port}|${extN}|${appN}`).digest("hex");

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    s.on("connect", () => (s.destroy(), resolve(true)));
    s.on("error", () => resolve(false));
  });

// ---------- the real app ------------------------------------------------------

async function loadBridge() {
  vi.resetModules(); // each load is its own launch: its own secret, its own state
  const b = (await import("../src/main/bridge")) as unknown as Bridge;
  cleanups.push(() => b.stopBridge?.());
  return b;
}
const extDir = () => fs.mkdtempSync(path.join(root, "ext-"));
async function startApp(dir = extDir(), port?: number) {
  const b = await loadBridge();
  const asked = port ?? (await freePort());
  const file = path.join(dir, "config.json");
  const before = readJson(file)?.token; // another copy's file in the same folder is not this one's
  b.startBridge(dir, asked);
  let cfg: Cfg | null = null;
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    cfg = readJson(file);
    if (cfg && cfg.token !== before && cfg.port >= asked && (await listening(cfg.port))) break;
    await sleep(15);
  }
  if (!cfg) throw new Error("the app never wrote its connection file");
  return { b, dir, file, cfg, port: cfg.port, token: cfg.token };
}

// ---------- the real extension ------------------------------------------------

/** background.js with its own chrome.*, timers and sockets. `cfg` is what the app's connection file says now. */
function loadExtension(cfg: () => unknown, how: "file" | "native" = "file") {
  let dead = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sockets: Sock[] = [];
  const opened: string[] = []; // what a command did in Chrome
  const badge = { text: "", title: "" };
  const wakers: (() => void)[] = [];
  const event = { addListener: (f: any) => void wakers.push(f), removeListener: () => {} };
  const quiet = { addListener: () => {}, removeListener: () => {} };
  const chrome = {
    runtime: {
      lastError: undefined as undefined | { message: string },
      sendNativeMessage: (_host: string, _msg: unknown, cb: (r: unknown) => void) =>
        queueMicrotask(() => {
          if (how === "native") return cb(cfg());
          chrome.runtime.lastError = { message: "no native host" };
          cb(undefined);
          chrome.runtime.lastError = undefined;
        }),
      getURL: (f: string) => `chrome-extension://test/${f}`,
      getManifest: () => ({ version: "0.2.0" }),
      onStartup: quiet,
      onInstalled: quiet,
    },
    alarms: { create: () => {}, onAlarm: event },
    windows: { onCreated: quiet, onFocusChanged: quiet, update: async () => ({}) },
    tabs: {
      onActivated: quiet,
      onUpdated: quiet,
      query: async () => [{ id: 1, title: "A page", url: "https://example.test/", active: true, windowId: 1 }],
      get: async () => ({ id: 1, status: "complete" }),
      create: async ({ url }: { url: string }) => (opened.push(url), { id: 2 }),
    },
    action: {
      setBadgeText: ({ text }: { text: string }) => void (badge.text = text),
      setTitle: ({ title }: { title: string }) => void (badge.title = title),
      setBadgeBackgroundColor: () => {},
    },
  };
  class Sock extends WebSocket {
    sent: string[] = [];
    got: string[] = [];
    address: string;
    constructor(url: string) {
      super(url, { origin: ORIGIN });
      this.address = url;
      this.on("error", () => {});
      this.on("message", (d) => this.got.push(String(d)));
      sockets.push(this);
      if (dead) this.terminate();
    }
    send(d: any, ...rest: any[]) {
      this.sent.push(String(d));
      (super.send as any)(d, ...rest);
    }
  }
  const later = (make: typeof setTimeout) => (fn: () => void, ms?: number) => {
    const t = make(() => !dead && fn(), ms);
    timers.add(t);
    return t;
  };
  const fetchFile = async () => {
    const c = cfg();
    if (!c) throw new Error("no file");
    return { json: async () => c };
  };
  new Function("chrome", "WebSocket", "fetch", "self", "setTimeout", "setInterval", "clearTimeout", "clearInterval", BACKGROUND)(
    chrome, Sock, fetchFile, {}, later(setTimeout), later(setInterval as typeof setTimeout), clearTimeout, clearInterval
  );
  const stop = () => {
    dead = true;
    for (const t of timers) clearTimeout(t);
    for (const s of sockets) s.terminate();
  };
  cleanups.push(stop);
  return { sockets, opened, badge, stop, wake: () => wakers.forEach((f) => f()) };
}

async function pair(how: "file" | "native" = "file") {
  const app = await startApp();
  const ext = loadExtension(() => readJson(how === "native" ? bridgeFile : app.file), how);
  await until(() => app.b.bridgeConnected(), "the real extension to be connected");
  return { app, ext };
}

// ---------- fake peers --------------------------------------------------------

/** A hand-driven extension: a raw socket with what it received and whether it is closed. */
async function peer(url: string, origin = ORIGIN) {
  const ws = new WebSocket(url, { origin });
  const p = {
    ws,
    got: [] as string[],
    closed: false,
    say: (m: unknown) => ws.readyState === WebSocket.OPEN && ws.send(typeof m === "string" || Buffer.isBuffer(m) ? m : JSON.stringify(m)),
    async hello(n = nonce()) {
      p.say({ hello: 2, n });
      await until(() => p.got.length || p.closed, "the app's answer to hello");
      return { n, reply: parse(p.got[0] ?? "") };
    },
  };
  ws.on("message", (d) => p.got.push(String(d)));
  ws.on("error", () => {});
  ws.on("close", () => (p.closed = true));
  cleanups.push(() => ws.terminate());
  await until(() => ws.readyState !== WebSocket.CONNECTING || p.closed, "the socket to open or be refused");
  return p;
}
const appUrl = (port: number) => `ws://127.0.0.1:${port}/`;

type Seen = { sock: WebSocket; url: string; headers: string; got: string[]; closed: boolean; extN: string };
/** A hand-driven app on its own port. `answer` runs once for each hello. */
async function fakeApp(answer: (c: Seen, port: number) => void, verify?: (url: string) => boolean) {
  const port = await freePort();
  const wss = new WebSocketServer({ host: "127.0.0.1", port, verifyClient: verify ? ({ req }, done) => done(verify(req.url ?? ""), 401) : undefined });
  const conns: Seen[] = [];
  const asked: string[] = [];
  wss.on("headers", (_h, req) => asked.push(req.url ?? ""));
  wss.on("connection", (sock, req) => {
    const c: Seen = { sock, url: req.url ?? "", headers: JSON.stringify(req.headers), got: [], closed: false, extN: "" };
    conns.push(c);
    sock.on("error", () => {});
    sock.on("close", () => (c.closed = true));
    sock.on("message", (d) => {
      c.got.push(String(d));
      const m = parse(String(d));
      if (m?.hello === 2 && !c.extN) {
        c.extN = m.n;
        answer(c, port);
      }
    });
  });
  await new Promise((r) => wss.once("listening", r));
  cleanups.push(() => (wss.clients.forEach((c) => c.terminate()), wss.close()));
  return { port, conns, asked };
}
const newCfg = (port: number, token: string): Cfg => ({ ...template, port, token });
const tell = (c: Seen, m: unknown) => c.sock.readyState === WebSocket.OPEN && c.sock.send(typeof m === "string" ? m : JSON.stringify(m));
const commands = (c: Seen) => {
  tell(c, { id: 1, cmd: "ping" });
  tell(c, { id: 2, cmd: "new_tab", args: { url: "https://example.test/x" } });
};

// ---------- setup -------------------------------------------------------------

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-bridge-"));
  process.env.HOME = path.join(root, "home");
  process.env.MILO_LOGS = path.join(root, "logs");
  fs.mkdirSync(process.env.HOME);
  if (os.homedir() !== process.env.HOME) throw new Error("home is not the temp folder: not running");
  bridgeFile = path.join(process.env.HOME, "Library", "Application Support", "Milo", "bridge.json");
  const app = await startApp();
  template = app.cfg;
  app.b.stopBridge?.();
  cleanups = [];
});
afterEach(async () => {
  for (const f of cleanups.reverse()) await f();
  cleanups = [];
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---------- the two real sides ------------------------------------------------

describe("the app and the extension connect", () => {
  it.each(["file", "native"] as const)("connects through the %s route and commands go through, without the secret on the wire", async (how) => {
    const { app, ext } = await pair(how);
    await expect(app.b.call("status")).resolves.toMatchObject({ d2l: true });
    await expect(app.b.call("new_tab", { url: "" })).resolves.toMatchObject({ ok: true });
    expect(ext.opened).toHaveLength(1);
    expect(app.b.extensionTooOld()).toBe(false);
    const s = ext.sockets[0];
    expect(s.address).toBe(appUrl(app.port));
    expect([...s.sent, ...s.got].join("\n")).not.toContain(app.token);
    // version 2 on the wire: hello, the app's proof, ours, and only then commands
    const hello = parse(s.sent[0]);
    const reply = parse(s.got[0]);
    expect(hello).toMatchObject({ hello: 2, n: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(reply).toMatchObject({ hello: 2, n: expect.stringMatching(/^[0-9a-f]{64}$/), proof: mac(app.token, "app", app.port, hello.n, reply.n) });
    expect(parse(s.sent[1]).proof).toBe(mac(app.token, "ext", app.port, hello.n, reply.n));
  });

  it("runs connect listeners only after the proof", async () => {
    const app = await startApp();
    let ran = 0;
    app.b.onExtensionConnected(() => ran++);
    const p = await peer(appUrl(app.port));
    const { n, reply } = await p.hello();
    await sleep(450); // listeners run 300 ms after a client is accepted
    expect(ran).toBe(0);
    p.say({ proof: mac(app.token, "ext", app.port, n, reply.n) });
    await until(() => ran === 1 && app.b.bridgeConnected(), "the listener");
  });

  it("carries a large answer once proven", async () => {
    const app = await startApp();
    const p = await peer(appUrl(app.port));
    const { n, reply } = await p.hello();
    p.say({ proof: mac(app.token, "ext", app.port, n, reply.n) });
    await until(() => app.b.bridgeConnected(), "connected");
    p.ws.on("message", (d) => {
      const m = parse(String(d));
      if (m?.cmd === "snapshot") p.say({ id: m.id, ok: true, data: "x".repeat(1e6) });
    });
    await expect(app.b.call("snapshot")).resolves.toHaveLength(1e6);
  });

  it("works on the next port when the first is taken", async () => {
    const taken = await freePort();
    const other = net.createServer().listen(taken, "127.0.0.1");
    await new Promise((r) => other.once("listening", r));
    cleanups.push(() => other.close());
    const app = await startApp(extDir(), taken);
    expect(app.port).not.toBe(taken);
    loadExtension(() => readJson(app.file));
    await until(() => app.b.bridgeConnected(), "connected on the next port");
  });

  it("uses fresh numbers on every connection, on both sides", async () => {
    const { app, ext } = await pair();
    ext.sockets[0].terminate();
    await until(() => !app.b.bridgeConnected(), "the drop");
    await until(() => (ext.wake(), ext.sockets.length >= 2 && app.b.bridgeConnected()), "the reconnect", 5000);
    const [a, b] = [ext.sockets[0], ext.sockets.at(-1)!];
    expect(parse(a.sent[0]).n).not.toBe(parse(b.sent[0]).n);
    expect(parse(a.got[0]).n).not.toBe(parse(b.got[0]).n);
  });
});

// ---------- a fake app --------------------------------------------------------

/** The extension dropped this fake app: nothing but its hello went out, nothing was obeyed, badge "off". */
async function refused(app: Awaited<ReturnType<typeof fakeApp>>, ext: ReturnType<typeof loadExtension>, token: string, ms = 3000) {
  await until(() => app.conns[0]?.closed, "the extension to close on the fake app", ms);
  const c = app.conns[0];
  await until(() => ext.badge.text === "off", "badge off");
  expect(c.got).toHaveLength(1);
  expect(parse(c.got[0])).toMatchObject({ hello: 2 });
  expect(ext.opened).toEqual([]);
  expect([c.url, c.headers, ...c.got].join("\n")).not.toContain(token);
}

describe("the extension and an app that can't prove itself", () => {
  it("obeys a fake app that does hold the secret (the fake itself is sound)", async () => {
    const token = "a".repeat(48);
    const appN = nonce();
    const app = await fakeApp((c, port) => {
      tell(c, { hello: 2, n: appN, proof: mac(token, "app", port, c.extN, appN) });
      c.sock.on("message", (d) => parse(String(d))?.proof && commands(c));
    });
    const ext = loadExtension(() => newCfg(app.port, token));
    await until(() => app.conns[0]?.got.length === 4, "proof, pong and the command's answer");
    expect(parse(app.conns[0].got[1]).proof).toBe(mac(token, "ext", app.port, app.conns[0].extN, appN));
    expect(ext.opened).toHaveLength(1);
  });

  const token = "b".repeat(48);
  const appN = "c".repeat(64);
  const right = (c: Seen, port: number) => mac(token, "app", port, c.extN, appN);
  const answers: [string, (c: Seen, port: number) => unknown][] = [
    ["a proof made with another secret", (c, port) => ({ hello: 2, n: appN, proof: mac("d".repeat(48), "app", port, c.extN, appN) })],
    ["a proof made for another port", (c, port) => ({ hello: 2, n: appN, proof: right(c, port + 1) })],
    ["the extension's kind of proof", (c, port) => ({ hello: 2, n: appN, proof: mac(token, "ext", port, c.extN, appN) })],
    ["a proof for an earlier connection", (_c, port) => ({ hello: 2, n: appN, proof: mac(token, "app", port, "e".repeat(64), appN) })],
    ["no proof", () => ({ hello: 2, n: appN })],
    ["a proof that is not text", () => ({ hello: 2, n: appN, proof: 12 })],
    ["a proof that is not hex", () => ({ hello: 2, n: appN, proof: "zz".repeat(32) })],
    ["a short proof", (c, port) => ({ hello: 2, n: appN, proof: right(c, port).slice(0, 10) })],
    ["no number", (c, port) => ({ hello: 2, proof: right(c, port) })],
    ["null", () => "null"],
  ];
  it.each(answers)("drops an app that answers with %s", async (_name, answer) => {
    const app = await fakeApp((c, port) => (tell(c, answer(c, port)), commands(c)));
    const ext = loadExtension(() => newCfg(app.port, token));
    await refused(app, ext, token);
  });

  it("obeys no command sent in place of the app's proof", async () => {
    const app = await fakeApp((c) => commands(c));
    const ext = loadExtension(() => newCfg(app.port, token));
    await refused(app, ext, token, 9000);
  }, 15000);

  it("gives up after about 5 s on an app that stays silent or sends only noise", async () => {
    const silent = await fakeApp(() => {});
    const noisy = await fakeApp((c) => (tell(c, "not json"), tell(c, "[]")));
    const a = loadExtension(() => newCfg(silent.port, token));
    const b = loadExtension(() => newCfg(noisy.port, token));
    await Promise.all([refused(silent, a, token, 9000), refused(noisy, b, token, 9000)]);
  }, 15000);

  it("does not take a relay on another port for the app", async () => {
    const app = await startApp();
    const relay = await freePort();
    const wss = new WebSocketServer({ host: "127.0.0.1", port: relay });
    const through: string[] = [];
    wss.on("connection", (sock) => {
      const up = new WebSocket(appUrl(app.port), { origin: ORIGIN });
      const early: string[] = [];
      up.on("open", () => early.splice(0).forEach((m) => up.send(m)));
      up.on("message", (d) => sock.send(String(d)));
      up.on("error", () => {});
      up.on("close", () => sock.close());
      sock.on("close", () => up.close());
      sock.on("message", (d) => (through.push(String(d)), up.readyState === WebSocket.OPEN ? up.send(String(d)) : early.push(String(d))));
    });
    await new Promise((r) => wss.once("listening", r));
    cleanups.push(() => (wss.clients.forEach((c) => c.terminate()), wss.close()));
    const ext = loadExtension(() => newCfg(relay, app.token));
    await until(() => ext.sockets[0]?.readyState === WebSocket.CLOSED, "the extension to close on the relay");
    expect(through).toHaveLength(1);
    expect(app.b.bridgeConnected()).toBe(false);
  });
});

// ---------- a fake extension --------------------------------------------------

describe("the app and a socket that can't prove itself", () => {
  it("gets no command and is not the client", async () => {
    const app = await startApp();
    const p = await peer(appUrl(app.port));
    await p.hello();
    expect(app.b.bridgeConnected()).toBe(false);
    await expect(app.b.call("tabs", {}, 500)).rejects.toThrow("not connected");
    await sleep(100);
    expect(p.got).toHaveLength(1);
    expect(p.got[0]).not.toContain(app.token);
  });

  const wrong: [string, (token: string, port: number, n: string, appN: string) => unknown][] = [
    ["another secret", (_t, port, n, a) => mac("f".repeat(48), "ext", port, n, a)],
    ["another port", (t, port, n, a) => mac(t, "ext", port + 1, n, a)],
    ["the app's own proof", (t, port, n, a) => mac(t, "app", port, n, a)],
    ["a short proof", () => "ab"],
    ["a proof that is not hex", () => "zz".repeat(32)],
    ["a proof of the same length in wider letters", () => "é".repeat(64)],
    ["a number", () => 7],
    ["nothing", () => null],
  ];
  it.each(wrong)("is closed after sending %s", async (_name, proof) => {
    const app = await startApp();
    const p = await peer(appUrl(app.port));
    const { n, reply } = await p.hello();
    p.say({ proof: proof(app.token, app.port, n, reply.n) });
    await until(() => p.closed, "closed");
    expect(app.b.bridgeConnected()).toBe(false);
    expect(p.got).toHaveLength(1);
  });

  it("is closed after replaying a proof from an earlier connection", async () => {
    const app = await startApp();
    const first = await peer(appUrl(app.port));
    const { n, reply } = await first.hello();
    const proof = mac(app.token, "ext", app.port, n, reply.n);
    first.say({ proof });
    await until(() => app.b.bridgeConnected(), "the first, honest connection");
    first.ws.close();
    await until(() => !app.b.bridgeConnected(), "it to leave");
    const again = await peer(appUrl(app.port));
    await again.hello(n);
    again.say({ proof });
    await until(() => again.closed, "closed");
    expect(app.b.bridgeConnected()).toBe(false);
  });

  it("does not push out the connected extension", async () => {
    const { app, ext } = await pair();
    const p = await peer(appUrl(app.port));
    await p.hello();
    p.say({ proof: "0".repeat(64) });
    const q = await peer(appUrl(app.port));
    q.say({ id: 1, ok: true });
    await sleep(200);
    await expect(app.b.call("status")).resolves.toMatchObject({ d2l: true });
    expect(ext.sockets).toHaveLength(1);
    expect(ext.sockets[0].readyState).toBe(WebSocket.OPEN);
  });

  it("cannot answer for the connected extension", async () => {
    const app = await startApp();
    const good = await peer(appUrl(app.port));
    const { n, reply } = await good.hello();
    good.say({ proof: mac(app.token, "ext", app.port, n, reply.n) });
    await until(() => app.b.bridgeConnected(), "connected");
    const p = await peer(appUrl(app.port));
    const answer = app.b.call("tabs", {}, 600);
    const outcome = expect(answer).rejects.toThrow("didn't answer");
    await until(() => good.got.length === 2, "the command");
    p.say({ id: parse(good.got[1]).id, ok: true, data: "not yours" });
    await outcome;
  });

  it("is refused from an ordinary web page", async () => {
    const app = await startApp();
    const p = await peer(appUrl(app.port), "https://example.test");
    const q = await peer(`${appUrl(app.port)}?token=${app.token}`, "https://example.test");
    await until(() => p.closed && q.closed, "refused");
    expect(app.b.extensionTooOld()).toBe(false);
  });

  it("survives malformed input", async () => {
    const app = await startApp();
    const bad: unknown[] = ["", "not json", "null", "5", '"x"', "[]", "{}", { hello: 1 }, { hello: 2 }, { hello: 2, n: 5 }, { hello: 2, n: {} }, { proof: "0".repeat(64) }, { proof: 5 }, Buffer.from([0, 255, 1, 254])];
    for (const m of bad) {
      const p = await peer(appUrl(app.port));
      p.say(m);
      await sleep(20);
      p.say(m);
      await sleep(20);
      p.ws.terminate();
    }
    expect(app.b.bridgeConnected()).toBe(false);
    const ext = loadExtension(() => readJson(app.file));
    await until(() => app.b.bridgeConnected(), "the real one still gets in", 5000);
    ext.stop();
  });

  it("is closed at once for an oversized message before the proof", async () => {
    const app = await startApp();
    const plain = await peer(appUrl(app.port));
    plain.say("x".repeat(5000));
    const padded = await peer(appUrl(app.port));
    padded.say({ hello: 2, n: nonce(), pad: "x".repeat(5000) });
    await until(() => plain.closed && padded.closed, "closed well before the 5 s limit", 2500);
    expect(padded.got).toEqual([]);
  });

  it("is closed after about 5 s without a proof", async () => {
    const app = await startApp();
    const silent = await peer(appUrl(app.port));
    const half = await peer(appUrl(app.port));
    await half.hello();
    await sleep(2500);
    expect([silent.closed, half.closed]).toEqual([false, false]);
    await until(() => silent.closed && half.closed, "closed", 6500);
  }, 15000);

  it("can only have a few waiting at once, and they clear for the real one", async () => {
    const app = await startApp();
    const many = await Promise.all(Array.from({ length: 24 }, () => peer(appUrl(app.port))));
    await until(() => many.filter((p) => !p.closed).length <= 8, "no more than 8 waiting", 2500);
    await until(() => many.every((p) => p.closed), "the rest to time out", 7000);
    const ext = loadExtension(() => readJson(app.file));
    await until(() => (ext.wake(), app.b.bridgeConnected()), "the real one", 5000);
  }, 20000);

  it("keeps the connected extension through a crowd", async () => {
    const { app } = await pair();
    await Promise.all(Array.from({ length: 24 }, () => peer(appUrl(app.port))));
    await sleep(200);
    await expect(app.b.call("status")).resolves.toMatchObject({ d2l: true });
  });
});

// ---------- the connection files ----------------------------------------------

describe("the connection files", () => {
  const stale = (dir: string) => {
    fs.mkdirSync(path.dirname(bridgeFile), { recursive: true });
    for (const f of [path.join(dir, "config.json"), bridgeFile]) fs.writeFileSync(f, JSON.stringify({ port: 1, token: "old" }));
  };

  it("are removed at quit, and the connection ends", async () => {
    const { app, ext } = await pair();
    expect([fs.existsSync(app.file), fs.existsSync(bridgeFile)]).toEqual([true, true]);
    app.b.stopBridge();
    // no waiting: quitting does not wait for anything later
    expect([fs.existsSync(app.file), fs.existsSync(bridgeFile)]).toEqual([false, false]);
    await until(() => !app.b.bridgeConnected() && ext.sockets[0].readyState === WebSocket.CLOSED, "closed");
    await expect(app.b.call("tabs")).rejects.toThrow();
    await sleep(50);
    expect(await listening(app.port)).toBe(false);
  });

  it("missing at quit is no error, and quitting twice or without starting is fine", async () => {
    const app = await startApp();
    fs.rmSync(app.file, { force: true });
    fs.rmSync(bridgeFile, { force: true });
    expect(() => (app.b.stopBridge(), app.b.stopBridge())).not.toThrow();
    const never = await loadBridge();
    expect(() => never.stopBridge()).not.toThrow();
  });

  it("left over from a crash are gone before the app listens", async () => {
    const dir = extDir();
    stale(dir);
    const b = await loadBridge();
    const port = await freePort();
    b.startBridge(dir, port);
    // listening is only announced on a later tick, so what is gone here went before it
    const left = [readJson(path.join(dir, "config.json"))?.token, readJson(bridgeFile)?.token];
    expect(left).toEqual([undefined, undefined]);
    await until(() => readJson(bridgeFile)?.port === port, "the new files");
  });

  it("of the running app survive a second copy that quits", async () => {
    const app = await startApp();
    const second = await loadBridge();
    second.stopBridge();
    expect(readJson(app.file)?.token).toBe(app.token);
    expect(readJson(bridgeFile)?.token).toBe(app.token);
  });

  it("written by a later copy are not removed when the earlier one quits", async () => {
    const dir = extDir();
    const first = await startApp(dir);
    const second = await startApp(dir, await freePort());
    await until(() => readJson(bridgeFile)?.token === readJson(second.file)?.token && readJson(bridgeFile)?.token !== first.token, "the second's files");
    const theirs = readJson(second.file)!.token;
    first.b.stopBridge();
    expect(readJson(second.file)?.token).toBe(theirs);
    expect(readJson(bridgeFile)?.token).toBe(theirs);
  });
});

// ---------- old with new ------------------------------------------------------

describe("one side out of date", () => {
  it("an old extension is refused, the app knows, and a good one clears it", async () => {
    const app = await startApp();
    expect(app.b.extensionTooOld()).toBe(false);
    const old = await peer(`${appUrl(app.port)}?token=${app.token}`); // version 0.1.0
    await until(() => app.b.extensionTooOld(), "the app to notice");
    await until(() => old.closed, "refused");
    expect(old.got).toEqual([]);
    expect(app.b.bridgeConnected()).toBe(false);
    loadExtension(() => readJson(app.file));
    await until(() => app.b.bridgeConnected(), "the good one", 5000);
    expect(app.b.extensionTooOld()).toBe(false);
  });

  it("a new extension stays off with an old app and says what to update", async () => {
    const token = "9".repeat(48);
    // version 0.1.0 of the app, whose connection file holds only port and token
    const app = await fakeApp(() => {}, (url) => new URL(url, "http://127.0.0.1").searchParams.get("token") === token);
    const ext = loadExtension(() => ({ port: app.port, token }));
    await until(() => ext.badge.title === "Milo: update the Milo app", "the title", 7000);
    expect(ext.badge.text).toBe("off");
    expect(ext.opened).toEqual([]);
    expect(ext.sockets.flatMap((s) => [s.address, ...s.sent]).join("\n")).not.toContain(token);
    expect(app.conns).toEqual([]);
  }, 12000);

  it("the student is told the extension is out of date", () => {
    const probe = (chrome: Record<string, unknown>) =>
      checklist({ devKey: true, signedIn: true, aiServer: true, portal: "", d2l: null, google: { ready: false, connected: false, works: null, reconnect: false }, chrome, perms: { screen: true, hands: true, mic: true } } as unknown as Probe).find((i) => i.id === "chrome")!;
    expect(probe({ running: true, extension: false, windows: 1, tooOld: true })).toMatchObject({ ok: false, detail: OUT_OF_DATE });
    expect(probe({ running: true, extension: false, windows: 1, tooOld: false }).detail).not.toBe(OUT_OF_DATE);
  });

  it("the extension carries its new version", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "extension", "manifest.json"), "utf8"));
    expect(manifest.version).toBe("0.2.0");
  });
});
