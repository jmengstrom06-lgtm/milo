// The phone's engine in a world of its own, for the tests: the same files Metro bundles (phoneFiles.js), with only what the
// iPhone's JavaScript has around them (no Buffer, no crypto, no Node), a disk and a Keychain that outlive the app, and an internet that
// can be pulled out. Two phones are two worlds. Also the Mac's own syncing code, in Node, with a folder of its own.
import { build, type Plugin } from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import type { Core } from "../src/core/api";
import { memoryDisk } from "../src/mac/memoryDisk";

const here = path.dirname(new URL(import.meta.url).pathname), app = path.join(here, ".."), root = path.join(app, "..");
const { instead, ours } = createRequire(import.meta.url)("../phoneFiles.js") as { instead: (name: string, from: string) => string | null; ours: (name: string, from: string) => boolean };
const asMetro: Plugin = {
  name: "phone",
  setup(b) {
    b.onResolve({ filter: /.*/ }, async (a) => {
      if (a.pluginData === "again") return undefined;
      if (/\/native$/.test(a.path) && a.importer.includes("/mobile/src/")) return { path: path.join(here, "native.ts") };
      if (a.path === "react" && a.importer.endsWith("/core/box.ts")) return { path: "react", namespace: "hooks" }; // (a hook, read outside of a screen)
      if (/\.css$/.test(a.path)) return { path: a.path, namespace: "none" };
      const f = instead(a.path, a.importer);
      return f ? { path: f } : ours(a.path, a.importer) ? b.resolve(a.path, { resolveDir: app, kind: a.kind, importer: path.join(app, "index.js"), pluginData: "again" }) : undefined;
    });
    b.onLoad({ filter: /.*/, namespace: "hooks" }, () => ({ contents: "export const useSyncExternalStore = (_on, get) => get();", loader: "js" }));
    b.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: "", loader: "js" }));
  },
};
const made = new Map<string, Promise<vm.Script>>();
function script(name: string, make: () => ReturnType<typeof build>): Promise<vm.Script> {
  if (!made.has(name)) made.set(name, make().then((r) => new vm.Script(r.outputFiles![0].text, { filename: `${name}.js` })));
  return made.get(name)!;
}
const phoneScript = (entry = "../src/core/index.ts") => script(entry, () => build({ entryPoints: [path.join(here, entry)], bundle: true, write: false, format: "cjs", platform: "browser", mainFields: ["react-native", "browser", "module", "main"], conditions: ["react-native"], nodePaths: [path.join(app, "node_modules")], target: "es2022", define: { "process.env.NODE_ENV": '"production"' }, plugins: [asMetro], logLevel: "error", jsx: "automatic", supported: { "dynamic-import": false } }));

export type World = {
  /** outlive the app */ disk: Map<string, Uint8Array | string>; dirs: Set<string>; keychain: Map<string, string>;
  online: boolean; reloads: number; name: string; native: Record<string, unknown>;
};
export const newWorld = (name = "iPhone"): World => ({ disk: new Map(), dirs: new Set(), keychain: new Map(), online: true, reloads: 0, name, native: {} });
export type Phone = { core: Core; w: World; inside: any; /** the whole app closed and opened again */ reopen: () => Promise<Phone>; front: (yes: boolean) => void; net: (yes: boolean) => void; link: (url: string) => void; kill: () => void; g: any };

/** What a phone's JavaScript has around it. `poor`: only what Hermes and React Native surely have. */
export function around(w: World, server: string, env: Record<string, string> = {}, poor = true) {
  const timers = new Set<NodeJS.Timeout>(), g: any = {};
  const wrap = (f: typeof setTimeout | typeof setInterval) => (fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => { const t = f(() => { if (!dead) fn(...a); }, ms) as NodeJS.Timeout; timers.add(t); return Object.assign(Number(t), {}) && t; };
  let dead = false;
  const calls = new Set<AbortController>();
  Object.assign(g, {
    console, setTimeout: wrap(setTimeout), setInterval: wrap(setInterval), clearTimeout: (t: NodeJS.Timeout) => (timers.delete(t), clearTimeout(t)), clearInterval: (t: NodeJS.Timeout) => (timers.delete(t), clearInterval(t)), queueMicrotask,
    URL, URLSearchParams, Headers, ReadableStream, AbortController, DOMException, TextEncoder, performance,
    fetch: async (u: string, i: RequestInit = {}) => {
      if (!w.online || dead) throw new TypeError("Network request failed");
      if (!String(u).startsWith(server)) throw new Error(`the phone asked ${u}, which isn't the stand-in`);
      const stop = new AbortController();
      calls.add(stop);
      try {
        return await fetch(u, { ...i, signal: i.signal ? AbortSignal.any([i.signal, stop.signal]) : stop.signal });
      } finally {
        calls.delete(stop);
      }
    },
    process: { env: { EXPO_PUBLIC_AEVOS_SERVER: server, EXPO_PUBLIC_AEVOS_ANON: "anon", ...env } },
    __phone: { keychain: w.keychain, random: (a: Uint8Array<ArrayBuffer>) => webcrypto.getRandomValues(a), name: w.name, onNet: [], onFront: [], onLink: [], get reloads() { return w.reloads; }, set reloads(n: number) { w.reloads = n; }, ...w.native },
  });
  if (poor) {
    g.TextDecoder = class { encoding = "utf-8"; decode(b?: Uint8Array) { return b ? Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("utf8") : ""; } }; // (knows no pieces)
    g.AbortSignal = AbortSignal;
    g.Response = class { status = 200; constructor(public b?: unknown) {} }; // (React Native's: whole bodies only)
  } else Object.assign(g, { TextDecoder, AbortSignal, Response, structuredClone, crypto: webcrypto, atob, btoa });
  return { g, kill: () => { dead = true; for (const t of timers) clearTimeout(t); for (const c of calls) c.abort(); } };
}
/** Run a bundled file in such a world: its exports. */
export async function inside(entry: string, g: any): Promise<any> {
  const s = await phoneScript(entry), ctx = vm.createContext(g);
  vm.runInContext("globalThis.module = { exports: {} }; globalThis.exports = module.exports;", ctx);
  s.runInContext(ctx);
  return ctx.module.exports;
}
export async function phone(server: string, w = newWorld(), env: Record<string, string> = {}, entry = "./inside.ts"): Promise<Phone> {
  const { g, kill } = around(w, server, env);
  g.__world = w;
  // (the disk is there before the app: disk.ts takes this one)
  g.__aevosDisk = memoryDisk(w.disk, w.dirs);
  const x = await inside(entry, g);
  await x.core.start();
  const me: Phone = {
    core: x.core as Core, w, inside: x, g, kill,
    reopen: async () => { kill(); return phone(server, w, env, entry); },
    front: (yes) => { for (const f of g.__phone.onFront) f(yes); },
    net: (yes) => { w.online = yes; for (const f of g.__phone.onNet) f({ isConnected: yes, isInternetReachable: yes }); },
    link: (url) => { for (const f of g.__phone.onLink) f(url); },
  };
  return me;
}
/** Sign in with an email on this phone. */
export async function signIn(p: Phone, email: string): Promise<void> {
  const a = await p.core.account.sendCode(email);
  if (!a.ok) throw new Error(a.text);
  const b = await p.core.account.verify(email, "123456");
  if (!b.ok) throw new Error(b.text);
}

// ---------- the student's Mac ----------
export type Mac = { x: any; dir: string; sync: () => Promise<void>; close: () => void; g: any };
/** The Mac's real files (account, sync, library, classes, the window's chatDriver ...) in Node, with a folder of their own. */
/** `as`: a session that is there already, on a server with a key of its own (tools/phone-live.mjs). */
export async function macApp(server: string, email: string, dir = fs.mkdtempSync(path.join(os.tmpdir(), "aevos-mac-")), as?: { anon: string; session: object }): Promise<Mac> {
  const s = await script("mac", () => build({
    entryPoints: [path.join(here, "macApp.ts")], bundle: true, write: false, format: "cjs", platform: "node", target: "es2022", logLevel: "error", packages: "external", supported: { "dynamic-import": false },
    plugins: [{ name: "mac", setup(b) { b.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "e" })); b.onLoad({ filter: /.*/, namespace: "e" }, () => ({ contents: "const w={isDestroyed:()=>false,webContents:{send:(...a)=>globalThis.__told?.(...a)}};export const app={getPath:()=>globalThis.__dir,isPackaged:true,getAppPath:()=>'/',on(){},getVersion:()=>'1'},ipcMain={handle(){},on(){}},BrowserWindow={getAllWindows:()=>[]},dialog={},shell={},nativeImage={},clipboard={},ClipboardItem=class{},safeStorage={isEncryptionAvailable:()=>false},screen={},net={},session={},desktopCapturer={},systemPreferences={},powerMonitor={},globalShortcut={},Tray={},Menu={},Notification={},utilityProcess={}", loader: "js" })); } }],
  }));
  const keep = new Map<string, string>(), g: any = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask, Buffer, URL, URLSearchParams, Headers, Response, Request, ReadableStream, AbortController, AbortSignal, DOMException, TextEncoder, TextDecoder, performance, structuredClone, crypto: webcrypto, atob, btoa, fetch, Blob,
    process: { env: { MILO_SUPABASE_URL: server, MILO_SUPABASE_ANON: as?.anon ?? "anon", HOME: dir, NODE_ENV: "production" }, platform: "darwin", cwd: () => dir, on() {}, versions: process.versions, arch: "arm64", nextTick: process.nextTick },
    localStorage: { getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => void keep.set(k, String(v)), removeItem: (k: string) => void keep.delete(k) },
    require: createRequire(path.join(root, "package.json")), __dir: dir, __dirname: dir, __filename: path.join(dir, "x.js"),
  };
  const ctx = vm.createContext(g);
  vm.runInContext("globalThis.global = globalThis; globalThis.module = { exports: {} }; globalThis.exports = module.exports;", ctx);
  s.runInContext(ctx);
  const x = ctx.module.exports;
  if (as) fs.writeFileSync(path.join(dir, "account.json"), JSON.stringify(as.session)), x.seated();
  else await x.signIn(email);
  return { x, dir, g, sync: () => x.sync(), close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
export const until = async (what: () => unknown, ms = 8000, step = 20): Promise<void> => { for (const from = Date.now(); !(await what()); await new Promise((r) => setTimeout(r, step))) if (Date.now() - from > ms) throw new Error(`waited ${ms} ms for ${what}`); };
