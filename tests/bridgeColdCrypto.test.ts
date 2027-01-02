// The first use of Chrome's crypto on a busy Mac can take longer than the 5 s the two sides give each other to prove
// themselves. The extension gets it ready before it calls Milo, so the first call is the one that connects. It waits 30 s for that
// at most, then starts over.
// The real bridge.ts and the real extension/background.js (chrome.* stubbed) over a real socket, as in bridgeHandshake.test.ts.

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

const BACKGROUND = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
const saved = { HOME: process.env.HOME, MILO_LOGS: process.env.MILO_LOGS };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let cleanups: (() => unknown)[] = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
  for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});

const freePort = () =>
  new Promise<number>((ok) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => ok(port));
    });
  });

/** A launch of the app on a free port, in a temp home. */
async function startApp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-cold-"));
  process.env.HOME = root;
  process.env.MILO_LOGS = path.join(root, "logs");
  vi.resetModules();
  const b = await import("../src/main/bridge");
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }), () => b.stopBridge());
  const dir = path.join(root, "ext");
  fs.mkdirSync(dir);
  b.startBridge(dir, await freePort());
  return { b, file: path.join(dir, "config.json") };
}

/** background.js, in a Chrome whose crypto goes through `slow` first. */
function loadExtension(file: string, slow: (op: string) => Promise<void>, long?: { ms: number; asked: number[] }) {
  let dead = false;
  const sockets: WebSocket[] = [], timers: NodeJS.Timeout[] = [], wakers: (() => void)[] = [];
  const badge = { title: "" };
  const quiet = { addListener: () => {} };
  const chrome = {
    runtime: { lastError: undefined as undefined | { message: string }, getURL: (f: string) => f, onStartup: quiet, onInstalled: quiet, sendNativeMessage: () => { throw new Error("no native host"); } },
    alarms: { create: () => {}, onAlarm: { addListener: (f: () => void) => void wakers.push(f) } },
    windows: { onCreated: quiet, onFocusChanged: quiet },
    tabs: { onActivated: quiet, onUpdated: quiet },
    action: { setBadgeText: () => {}, setBadgeBackgroundColor: () => {}, setTitle: (t: { title: string }) => void (badge.title = t.title) },
  };
  class Sock extends WebSocket {
    constructor(url: string) {
      super(url, { origin: "chrome-extension://hdijeeoabiejhlbcjjdlkanhpkcnngce" });
      this.on("error", () => {});
      sockets.push(this);
    }
  }
  const op = (name: "importKey" | "sign" | "verify") => async (...a: unknown[]) => (await slow(name), (crypto.webcrypto.subtle[name] as (...x: unknown[]) => unknown)(...a));
  const webcrypto = { getRandomValues: (a: Uint8Array) => crypto.webcrypto.getRandomValues(a), subtle: { importKey: op("importKey"), sign: op("sign"), verify: op("verify") } };
  const later = (make: typeof setTimeout) => (fn: () => void, ms?: number) => {
    const short = long && make === setTimeout && ms! >= 10_000; // (a test needn't sit out a long wait: noted, and cut to `long.ms`)
    if (short) long.asked.push(ms!);
    const t = make(() => !dead && fn(), short ? long.ms : ms);
    timers.push(t);
    return t;
  };
  new Function("chrome", "WebSocket", "fetch", "self", "crypto", "setTimeout", "setInterval", BACKGROUND)(
    chrome, Sock, async () => ({ json: async () => JSON.parse(fs.readFileSync(file, "utf8")) }), {}, webcrypto, later(setTimeout), later(setInterval as typeof setTimeout)
  );
  cleanups.push(() => ((dead = true), timers.forEach((t) => clearTimeout(t)), sockets.forEach((s) => s.terminate())));
  return { sockets, badge, wake: () => wakers.forEach((f) => f()) };
}

it("a slow first use of crypto costs no call: the first one connects", async () => {
  const app = await startApp();
  const cold = new Set(["importKey", "sign", "verify"]); // each slow once, together longer than the 5 s
  const ext = loadExtension(app.file, async (op) => void (cold.delete(op) && (await sleep(2000))));
  const end = Date.now() + 14_000;
  while (!app.b.bridgeConnected() && Date.now() < end) (await sleep(50), ext.wake()); // (woken meanwhile: still one call)
  expect(app.b.bridgeConnected()).toBe(true);
  expect(ext.sockets.length).toBe(1);
  expect(ext.badge.title).toBe("Milo: connected");
}, 20_000);

it("crypto that never answers is given up after 30 s, and the next try connects", async () => {
  const app = await startApp();
  const long = { ms: 500, asked: [] as number[] };
  let first = true, tooLate = (_: Error) => {};
  const ext = loadExtension(app.file, async () => {
    if (first) (first = false, await new Promise((_, no) => (tooLate = no)));
  }, long);
  const end = Date.now() + 8000;
  while (!app.b.bridgeConnected() && Date.now() < end) (await sleep(50), ext.wake()); // (an alarm or a tab alone can't free it)
  expect(app.b.bridgeConnected()).toBe(true);
  expect(ext.badge.title).toBe("Milo: connected");
  expect(ext.sockets.length).toBe(1);
  expect(long.asked[0]).toBe(30_000);
  // what was given up answers after all, badly: nobody minds
  tooLate(new Error("much too late"));
  await sleep(200);
  ext.wake();
  await sleep(200);
  expect(app.b.bridgeConnected()).toBe(true);
  expect(ext.sockets.length).toBe(1);
}, 15_000);

it("crypto that fails at first is tried again", async () => {
  const app = await startApp();
  let fails = 1;
  const ext = loadExtension(app.file, async () => {
    if (fails-- > 0) throw new Error("not yet");
  });
  const end = Date.now() + 6000;
  while (!app.b.bridgeConnected() && Date.now() < end) await sleep(50);
  expect(app.b.bridgeConnected()).toBe(true);
  expect(ext.sockets.length).toBe(1);
}, 10_000);
