// Reading Canvas, Blackboard and Moodle for real, inside the app (Electron). D2L keeps its own path (d2l.ts);
// nothing here touches it.
//
// Sign-in works like D2L: the student signs in on their school's own page inside Milo (the same saved session
// Milo's D2L sign-in uses), or Milo reads with the sign-in they already have in Chrome through the extension.
// Every request is checked first (registry.lmsUrlOk: https, the student's exact school host, a read-only data
// path). GET only: nothing here can submit, post or change anything.
//
// A failed read never wipes anything: the last good store stays (merge.ts), and the caller is told it's stale.

import { app, BrowserWindow, safeStorage, session } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "../blackbox";
import { bridgeConnected, call as ext } from "../bridge";
import { readBlackboard } from "./blackboardAdapter";
import { readCanvas } from "./canvasAdapter";
import { LmsFailed, LmsSignIn, type LmsResponse, type Transport } from "./http";
import { mergeStore } from "./merge";
import { localTz, type ClassStore } from "./model";
import { readMoodle } from "./moodleAdapter";
import { moodleLaunchUrl, moodleTokenFrom, newPassport } from "./moodleToken";
import { checkSetting, LMS_INFO, lmsUrlOk, signInNavOk, type LmsSetting } from "./registry";

const PARTITION = "persist:milo-research"; // the same signed-in session as Milo's D2L sign-in

// ---------- transports ----------
type ExtAnswer = { s: number; t: string; b: string | null; url?: string; h?: Record<string, string>; redirect?: boolean };
/** Through Chrome's extension (the student's own Chrome sign-in). Null when Chrome can't answer. */
async function viaChrome(s: LmsSetting, url: string, binary: boolean, maxBytes: number): Promise<LmsResponse | null> {
  if (!bridgeConnected()) return null;
  try {
    const r = await ext<ExtAnswer>("lms_fetch", { kind: s.kind, pin: s.host, url, binary, maxBytes }, binary ? 30000 : 12000);
    // a redirect isn't "signed out": Chrome just won't follow it with the sign-in. Use Milo's own sign-in for this
    // one request; nothing global changes (no Chrome wait, no sign-in prompt)
    if (r.redirect) return null;
    return { status: r.s, headers: { ...(r.h ?? {}), "content-type": r.t }, body: r.b ?? "", url: r.url };
  } catch {
    return null; // an older extension without lms_fetch, or Chrome busy
  }
}

let page: BrowserWindow | null = null;
let pageHost = "";
/** Milo's own hidden page on the school's site, in the saved session. */
async function lmsPage(s: LmsSetting): Promise<BrowserWindow> {
  if (page && !page.isDestroyed() && pageHost === s.host) return page;
  if (page && !page.isDestroyed()) page.destroy();
  page = new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  page.webContents.setAudioMuted(true);
  pageHost = s.host;
  await page.loadURL(`https://${s.host}/`).catch(() => {});
  return page;
}
async function viaMilo(s: LmsSetting, url: string, binary: boolean, maxBytes: number): Promise<LmsResponse> {
  const w = await lmsPage(s);
  const js = `fetch(${JSON.stringify(url)}, { headers: { Accept: ${JSON.stringify(binary ? "*/*" : "application/json")} }, credentials: "include" }).then(async (r) => {
    const h = {}; for (const k of ["content-type", "link", "retry-after", "www-authenticate"]) { const v = r.headers.get(k); if (v) h[k] = v; }
    if (!${binary}) return { s: r.status, h, b: await r.text(), url: r.url };
    const u = new Uint8Array(await r.arrayBuffer());
    if (u.length > ${Math.floor(maxBytes)}) return { s: 413, h, b: "", url: r.url };
    let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return { s: r.status, h, b: btoa(t), url: r.url };
  }).catch(() => ({ s: 0, h: {}, b: "", url: "" }))`;
  type R = { s: number; h: Record<string, string>; b: string; url: string };
  const r = await Promise.race([w.webContents.executeJavaScript(js, true) as Promise<R>, new Promise<R>((ok) => setTimeout(() => ok({ s: 0, h: {}, b: "", url: "" }), 20000))]);
  return { status: r.s, headers: r.h, body: r.b, url: r.url || undefined };
}

/** The transport for this student's LMS: checks every address, Chrome first, then Milo's own sign-in. */
export function transportFor(s: LmsSetting): Transport {
  return async (url, req = {}) => {
    if (!lmsUrlOk(s, url)) throw new Error("not the student's class site"); // never read anything else
    const binary = !!req.binary;
    const max = req.maxBytes ?? 12e6;
    const c = await viaChrome(s, url, binary, max);
    if (c && c.status !== 401 && c.status !== 403 && c.status !== 0) return c;
    if (s.kind === "moodle") return c ?? (await plainGet(url, binary, max)); // the token is in the address
    return viaMilo(s, url, binary, max);
  };
}
/** Moodle's web services need no cookies (the token is in the address): a plain read from the app. */
async function plainGet(url: string, binary: boolean, max: number): Promise<LmsResponse> {
  const r = await session.fromPartition(PARTITION).fetch(url, { method: "GET", redirect: "follow" });
  const h: Record<string, string> = {};
  r.headers.forEach((v, k) => (h[k] = v));
  if (!binary) return { status: r.status, headers: h, body: (await r.text()).slice(0, 4e6), url: r.url };
  const buf = Buffer.from(await r.arrayBuffer());
  return buf.length > max ? { status: 413, headers: h, body: "", url: r.url } : { status: r.status, headers: h, body: buf.toString("base64"), url: r.url };
}

// ---------- the student's Moodle token (theirs, encrypted on this Mac) ----------
const tokenFile = () => path.join(app.getPath("userData"), "lms-moodle.bin");
function loadToken(host: string): string | null {
  try {
    const v = JSON.parse(safeStorage.decryptString(fs.readFileSync(tokenFile()))) as { host: string; token: string };
    return v.host === host ? v.token : null;
  } catch {
    return null;
  }
}
/** False when it can't be kept safely (no encryption on this Mac): never written in the clear. */
function saveToken(host: string, token: string): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  try {
    fs.writeFileSync(tokenFile(), safeStorage.encryptString(JSON.stringify({ host, token })), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}
/** Forget the Moodle token (the school changed, or the student signed out). */
export function deleteMoodleToken() {
  try {
    fs.rmSync(tokenFile(), { force: true });
  } catch {
    /* nothing kept */
  }
}
/** The student signs in on their Moodle's own page; Moodle hands Milo an app token for them. */
export function moodleSignIn(s: LmsSetting): Promise<boolean> {
  const site = `https://${s.host}`;
  const passport = newPassport();
  return new Promise((done) => {
    const w = new BrowserWindow({ width: 900, height: 760, title: "Sign in to Moodle", webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false } });
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      if (!w.isDestroyed()) w.destroy();
      bb("lms", "moodle_signin", { ok });
      done(ok);
    };
    // no pop-ups, and only the school's own pages and its sign-in services
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const look = (e: { preventDefault: () => void }, url: string) => {
      if (/^https?:/i.test(url)) {
        if (!signInNavOk(s.host, url)) {
          e.preventDefault();
          bb("lms", "moodle_signin_blocked", { host: (() => { try { return new URL(url).hostname; } catch { return "?"; } })() });
        }
        return;
      }
      e.preventDefault();
      const token = moodleTokenFrom(url, site, passport);
      finish(!!token && saveToken(s.host, token));
    };
    w.webContents.on("will-redirect", look);
    w.webContents.on("will-navigate", look);
    w.on("closed", () => finish(false));
    void w.loadURL(moodleLaunchUrl(site, passport)).catch(() => {});
  });
}

// ---------- the store ----------
/** The last good store, for one LMS and one school host only (a new setting starts clean). */
let last: { key: string; store: ClassStore } | null = null;
const keyOf = (s: LmsSetting) => `${s.kind}:${s.host}`;
/** The setting changed or the student signed out: drop what was read and the Moodle token. */
export function forgetLms() {
  last = null;
  deleteMoodleToken();
}
export type LmsRead = { ok: true; store: ClassStore; stale: boolean } | { ok: false; signin: boolean; store: ClassStore | null };
/** Read the student's classes from their LMS and merge them over the last read. Never throws; a failure keeps the
 *  last store (stale: true) so nothing the student saw disappears. */
export async function readLms(setting: unknown, now = Date.now()): Promise<LmsRead> {
  const s = checkSetting(setting);
  if (!s || s.kind === "d2l") return { ok: false, signin: false, store: null };
  if (last && last.key !== keyOf(s)) last = null; // another school or LMS: never mix their classes
  const prev = last?.store ?? null;
  const t = transportFor(s);
  const base = `https://${s.host}`;
  const o = { now, tz: localTz() };
  const t0 = Date.now();
  try {
    let fresh: ClassStore;
    if (s.kind === "canvas") fresh = await readCanvas(t, base, o);
    else if (s.kind === "blackboard") fresh = await readBlackboard(t, base, o);
    else {
      const token = loadToken(s.host);
      if (!token) return { ok: false, signin: true, store: prev };
      fresh = await readMoodle(t, base, token, o);
    }
    const merged = mergeStore(prev, fresh);
    last = { key: keyOf(s), store: merged };
    bb("lms", "read", { lms: s.kind, classes: fresh.courses.length, ms: Date.now() - t0, unread: fresh.courses.flatMap((c) => c.unread.map((u) => `${c.course.short}:${u}`)).slice(0, 10) });
    return { ok: true, store: merged, stale: merged.courses.some((c) => c.unread.length > 0) };
  } catch (e) {
    const signin = e instanceof LmsSignIn;
    bb("lms", "read_failed", { lms: s.kind, signin, status: e instanceof LmsFailed ? e.status : null });
    return { ok: false, signin, store: prev };
  }
}
export const lmsName = (s: LmsSetting) => LMS_INFO[s.kind].name;
