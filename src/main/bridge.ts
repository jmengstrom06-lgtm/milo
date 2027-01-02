// Bridge to Milo's Chrome extension: a WebSocket on 127.0.0.1 that only the extension can join. Milo writes a secret
// for the extension at every launch, and both sides prove they know it before anything flows. The secret itself is
// never sent: each side answers the other's fresh number (version 2 of the handshake, the same in extension/background.js).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { log as bb } from "./blackbox";
import { EXTENSION_OLD } from "./checkup";

let client: WebSocket | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; sock: WebSocket }>();
/** Chrome is there and does not answer. (Told apart by its name: d2l.ts stops waiting on it for a while.) */
export class ChromeTimeout extends Error {
  name = "ChromeTimeout";
}
const token = crypto.randomBytes(24).toString("hex");

const VERSION = 2; // of the handshake; also in the connection files, so the extension knows what this Milo speaks
const PROVE_MS = 5000; // a socket gets this long to prove itself
const MAX_WAITING = 8; // sockets that haven't yet, at once
const MAX_UNPROVEN = 4096; // bytes one may send before it has
const HEX64 = /^[0-9a-f]{64}$/;
const proofOf = (who: "app" | "ext", port: number, extN: string, appN: string) => crypto.createHmac("sha256", token).update(`milo-bridge-2|${who}|${port}|${extN}|${appN}`).digest("hex");
/** Equal, in the same time whatever differs. */
const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const BRIDGE_FILE = path.join(os.homedir(), "Library", "Application Support", "Milo", "bridge.json");

/** Milo's extension IDs: the one you load by hand while building, and the Chrome Web Store one.
 *  After the first store upload, put its ID here (Developer Dashboard > Package) and ship an update. */
const STORE_EXTENSION_ID = ""; // ← the Chrome Web Store Item ID goes here after Google approves it
export const EXTENSION_IDS = ["hdijeeoabiejhlbcjjdlkanhpkcnngce", STORE_EXTENSION_ID].filter((x) => /^[a-p]{32}$/.test(x));
const HOST = "app.milo.bridge";

/** Tell Chrome (and Brave, Edge, Chromium) how Milo's extension can find Milo: Chrome's official "native messaging". */
export function registerNativeHost(helperPath: string | null) {
  if (process.platform !== "darwin" || !helperPath) return;
  const manifest = {
    name: HOST,
    description: "Lets Milo's browser extension find Milo on this Mac",
    path: helperPath,
    type: "stdio",
    allowed_origins: EXTENSION_IDS.map((id) => `chrome-extension://${id}/`),
  };
  const browsers = ["Google/Chrome", "Google/Chrome Beta", "Chromium", "BraveSoftware/Brave-Browser", "Microsoft Edge"];
  for (const b of browsers) {
    const root = path.join(os.homedir(), "Library", "Application Support", b);
    if (!fs.existsSync(root)) continue; // not installed
    try {
      const dir = path.join(root, "NativeMessagingHosts");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${HOST}.json`), JSON.stringify(manifest, null, 2));
    } catch (e) {
      bb("bridge", "native_host_failed", { browser: b, error: (e as Error).message });
    }
  }
  bb("bridge", "native_host", { ids: EXTENSION_IDS.length, helper: helperPath });
}

const connectListeners: (() => void)[] = [];
/** Run something whenever Milo's Chrome extension (re)connects. */
export const onExtensionConnected = (fn: () => void) => void connectListeners.push(fn);
export const bridgeConnected = () => !!client && client.readyState === WebSocket.OPEN;

let tooOld = false;
/** An older version of the extension knocked (it can't prove itself the way this Milo asks), and no good one has come since. */
export const extensionTooOld = () => tooOld;

let server: WebSocketServer | null = null;
let files: string[] = []; // where this run's port and secret are
const waiting = new Set<WebSocket>(); // not proven yet, oldest first

/** Only for the copy of Milo that holds the single-instance lock: what an earlier run left in the files goes first, unread. */
export function startBridge(extensionDir: string, port = 47321) {
  files = [path.join(extensionDir, "config.json"), BRIDGE_FILE];
  for (const f of files) remove(f);
  listen(port);
}

/** Milo is quitting: no more connections, and the files with this run's port and secret go (another copy's stay). */
export function stopBridge() {
  const wss = server;
  server = null;
  for (const f of files) if (isOurs(f)) remove(f);
  files = [];
  for (const c of wss?.clients ?? []) c.terminate();
  wss?.close();
}

function remove(file: string) {
  try {
    fs.rmSync(file, { force: true });
  } catch (e) {
    bb("bridge", "config_remove_failed", { error: (e as Error).message });
  }
}
function isOurs(file: string) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))?.token === token;
  } catch {
    return false; // not there, or not a file of ours
  }
}

function listen(port: number, tries = 0) {
  const wss = new WebSocketServer({
    host: "127.0.0.1",
    port,
    verifyClient: ({ origin, req }, done) => {
      const ext = (origin ?? "").startsWith("chrome-extension://");
      // version 1 of the extension says the secret in the address: it is turned away, and the student hears why
      const said = /[?&]token=([0-9a-f]+)/.exec(req.url ?? "")?.[1];
      const old = ext && !!said && same(said, token);
      if (old && !tooOld) bb("bridge", "extension_too_old");
      if (old) tooOld = true;
      else if (!ext) bb("bridge", "rejected_connection", { origin });
      done(ext && !said, 401);
    },
  });
  server = wss;
  wss.on("listening", () => {
    if (server !== wss) return; // stopped meanwhile
    try {
      const body = JSON.stringify({ v: VERSION, port, token });
      // For the Chrome Web Store version: Chrome asks Milo's native host, which reads BRIDGE_FILE (only Milo's extension can ask).
      fs.mkdirSync(path.dirname(BRIDGE_FILE), { recursive: true });
      for (const f of files) fs.writeFileSync(f, body, { mode: 0o600 });
      bb("bridge", "listening", { port });
    } catch (e) {
      bb("bridge", "config_write_failed", { error: (e as Error).message });
    }
  });
  wss.on("error", (err: NodeJS.ErrnoException) => {
    if (server !== wss) return;
    if (err.code === "EADDRINUSE" && tries < 5) listen(port + 1, tries + 1);
    else bb("bridge", "server_error", { error: err.message });
  });
  wss.on("connection", (sock, req) => {
    trace("connection");
    sock.on("error", () => {}); // (a broken frame: ws closes the socket itself)
    waiting.add(sock);
    if (waiting.size > MAX_WAITING) drop([...waiting][0], "crowded"); // the oldest: a real one needs only a moment
    const late = setTimeout(() => drop(sock, "late"), PROVE_MS);
    let bytes = 0;
    const count = (d: Buffer) => void ((bytes += d.length) > MAX_UNPROVEN && drop(sock, "too_big"));
    req.socket.on("data", count); // what comes in, whole message or not
    const settled = () => {
      waiting.delete(sock);
      clearTimeout(late);
      req.socket.off("data", count);
    };
    sock.on("close", settled);
    let extN = "";
    const appN = crypto.randomBytes(32).toString("hex");
    const prove = (raw: Buffer) => {
      if (!waiting.has(sock)) return; // already dropped
      if (raw.length > MAX_UNPROVEN) return drop(sock, "too_big");
      let m: { hello?: unknown; n?: unknown; proof?: unknown } | null = null;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        /* not ours: dropped below */
      }
      if (!extN) {
        if (m?.hello !== VERSION || typeof m.n !== "string" || !HEX64.test(m.n)) return drop(sock, "no_hello");
        extN = m.n;
        trace("hello_in");
        setImmediate(() => trace("answer_out"));
        return sock.send(JSON.stringify({ hello: VERSION, n: appN, proof: proofOf("app", port, extN, appN) }));
      }
      if (typeof m?.proof !== "string" || !same(m.proof, proofOf("ext", port, extN, appN))) return drop(sock, "bad_proof");
      trace("proof_in");
      settled();
      sock.off("message", prove);
      accept(sock);
    };
    sock.on("message", prove);
  });
}

const trace = (ev: string, data: Record<string, unknown> = {}) => void (process.env.MILO_SMOKE === "1" && bb("bridge", `trace_${ev}`, data));
if (process.env.MILO_SMOKE === "1") {
  let last = Date.now();
  setInterval(() => {
    const n = Date.now();
    if (n - last > 400) trace("app_stood_still", { ms_: n - last });
    last = n;
  }, 100).unref();
}

/** A socket that hasn't proven itself goes, without a word. */
function drop(sock: WebSocket, why: string) {
  if (!waiting.delete(sock)) return;
  bb("bridge", "unproven_closed", { why });
  sock.terminate();
}

/** It proved itself: this is the extension from now on. */
function accept(sock: WebSocket) {
  client?.close();
  client = sock;
  tooOld = false;
  bb("bridge", "extension_connected");
  for (const f of connectListeners) setTimeout(() => f(), 300);
  const ping = setInterval(() => call("ping", {}, 5000).catch(() => {}), 20000); // keeps Chrome's worker awake
  sock.on("message", (raw) => {
    let m: { id: number; ok: boolean; data?: unknown; error?: string } | null;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const p = m && pending.get(m.id);
    if (!m || !p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m.data);
    else p.reject(new Error(m.error || "Extension error"));
  });
  sock.on("close", () => {
    clearInterval(ping);
    // what was asked of it can't be answered any more: say so now, not when its time is up
    for (const [id, p] of pending) if (p.sock === sock) (pending.delete(id), clearTimeout(p.timer), p.reject(new Error("Chrome extension disconnected")));
    if (client === sock) client = null;
    bb("bridge", "extension_disconnected");
  });
}

/** Ask the extension to do something. Rejects if it isn't connected or doesn't answer in time. */
export function call<T = any>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 10000): Promise<T> {
  if (!bridgeConnected()) return Promise.reject(new Error(tooOld ? EXTENSION_OLD : "Chrome extension not connected"));
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new ChromeTimeout(`Chrome didn't answer (${cmd})`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, sock: client! });
    client!.send(JSON.stringify({ id, cmd, args }));
  });
}
