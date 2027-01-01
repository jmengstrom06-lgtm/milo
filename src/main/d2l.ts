// D2L, the direct way: Brightspace's own data feed, read with the student's signed-in session (the same
// session Milo's D2L sign-in panel uses). No screenshots, no AI, about a second. Read-only: nothing here
// can submit, post or change anything.
//
// Mapped from TCU's D2L (tcu.brightspace.com), but these are standard Brightspace addresses, so it works
// at any D2L school.

import { app, BrowserWindow, session } from "electron";
import { log as bb } from "./blackbox";
import { bridgeConnected, call as ext } from "./bridge";
import type { GradeSheet } from "./gradeMath";
import type { Assignment } from "./school";
import { resolveClass } from "./classResolve";

const LP = "1.64"; // platform API version (falls back below if a school runs an older one)
const LE = "1.100"; // learning environment API version
const PARTITION = "persist:milo-research"; // where the student signed in to D2L inside Milo

export type Course = { id: number; name: string; short: string; code: string; subject: string };

// ---------- plumbing ----------
// D2L only answers its data feed from inside one of its own pages (a plain request gets 403), so Milo keeps
// one hidden D2L page open in his signed-in session and asks from there.
let origin: string | null = null;
let page: BrowserWindow | null = null;
let pageAt = 0;
export class SignInNeeded extends Error {}
/** D2L itself answered 401 or 403 for one class's list: signed out, or only that class is closed to the student. */
export class ClassRefused extends SignInNeeded {}

// ---------- load on D2L: a hard ceiling on data requests in flight, from every part of Milo together ----------
// Two pools: the foreground (what a student is waiting on: the class list, the calendar, whoami, a grade) and the
// background (turn-in and posting status). Each holds at most POOL_MAX requests, and a request keeps its place until
// D2L really answers (a stuck one keeps counting), so at most 2 x POOL_MAX are ever in flight. A stuck status read can
// never hold up the foreground: it only fills its own pool. Waiting for a place counts toward a request's own time
// limit, so nothing waits forever behind stuck requests. A request may carry a priority (lower first: the due list
// gives each status read how far its item is from now), so the nearest work's status lands first; the rest are
// first come, first served.
const POOL_MAX = 4;
type Waiter = { go: () => void; prio: number };
type Pool = { busy: number; waiting: Waiter[]; draining?: boolean };
const FG: Pool = { busy: 0, waiting: [] };
const BG: Pool = { busy: 0, waiting: [] };
/** Free places go to the waiting requests, best priority first. Run once the requests made together are all in line. */
function drainSoon(pool: Pool) {
  if (pool.draining) return;
  pool.draining = true;
  queueMicrotask(() => {
    pool.draining = false;
    while (pool.busy < POOL_MAX && pool.waiting.length) {
      pool.busy++;
      pool.waiting.shift()!.go();
    }
  });
}
/** Wait for a place in the pool (by priority, then first come, first served). False = none came within `ms`. */
function takePlace(pool: Pool, ms: number, prio?: number): Promise<boolean> {
  if (prio === undefined && pool.busy < POOL_MAX && !pool.waiting.length) {
    pool.busy++;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const w: Waiter = {
      prio: prio ?? Infinity,
      go: () => {
        clearTimeout(t);
        resolve(true);
      },
    };
    const t = setTimeout(() => {
      const i = pool.waiting.indexOf(w);
      if (i >= 0) pool.waiting.splice(i, 1);
      resolve(false);
    }, Math.max(0, ms));
    let i = pool.waiting.length;
    while (i > 0 && pool.waiting[i - 1].prio > w.prio) i--;
    pool.waiting.splice(i, 0, w);
    drainSoon(pool);
  });
}
const givePlace = (pool: Pool) => {
  const next = pool.waiting.shift();
  if (next) next.go(); // its place goes straight to the next request in line
  else pool.busy--;
};
const NO_ANSWER = Symbol("no answer");
/** One D2L data request in a pool: waits for a place, holds it until D2L really answers, and gives up waiting on it
 *  after `ms` in all (place included): NO_ANSWER. */
async function pooled<T>(pool: Pool, start: () => Promise<T>, ms: number, prio?: number): Promise<T | typeof NO_ANSWER> {
  const end = Date.now() + ms;
  if (!(await takePlace(pool, ms, prio))) return NO_ANSWER;
  let p: Promise<T>;
  try {
    p = start();
  } catch (e) {
    givePlace(pool);
    throw e;
  }
  p.then(
    () => givePlace(pool),
    () => givePlace(pool)
  );
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<typeof NO_ANSWER>((ok) => (t = setTimeout(() => ok(NO_ANSWER), Math.max(0, end - Date.now()))))]);
  } finally {
    clearTimeout(t);
  }
}
/** A foreground request (Chrome's extension has its own time limit): the answer, or an error if it never came. */
async function limited<T>(fn: () => Promise<T>, ms = 25000): Promise<T> {
  const r = await pooled(FG, fn, ms);
  if (r === NO_ANSWER) throw new Error("D2L isn't answering right now.");
  return r;
}

/** The sign-in bounces through several pages (school login, then back to D2L). Wait until it has
 *  really landed on a D2L page and stopped loading. */
async function settle(w: BrowserWindow, ms = 20000): Promise<string> {
  const t0 = Date.now();
  let last = "";
  let still = 0;
  while (Date.now() - t0 < ms) {
    const url = w.webContents.getURL();
    const landed = /\/d2l\/(home|lp\/homepage|le\/)/.test(url) && !w.webContents.isLoading();
    still = url === last && !w.webContents.isLoading() ? still + 1 : 0;
    last = url;
    if (landed && still >= 2) return url;
    if (still >= 6 && !w.webContents.isLoading() && url && url !== "about:blank") return url; // stopped somewhere else (a login page)
    await new Promise((r) => setTimeout(r, 400));
  }
  return w.webContents.getURL();
}
/** How long the sign-in check on Milo's D2L page (whoami) may take: no answer = D2L isn't answering (0). */
const FEED_CHECK_MS = 8000;
const feedStatus = async (w: BrowserWindow): Promise<number> => {
  const r = await pooled(FG, () => (w.webContents.executeJavaScript(pageGetJs(`/d2l/api/lp/${LP}/users/whoami`, "(r) => r.status"), true) as Promise<number>).catch(() => 0), FEED_CHECK_MS).catch(() => 0);
  return r === NO_ANSWER ? 0 : Number(r) || 0;
};
/** Opening Milo's D2L page (load, land, the whoami check) never takes longer than this. */
const OPEN_MS = 30000;
export const D2L_NOT_ANSWERING = "D2L isn't answering right now.";
/** A data request on Milo's D2L page is aborted after this long, so a stuck one always ends and gives its place in
 *  the request pool back (the pool's own time limit only stops waiting on it). */
export const PAGE_FETCH_ABORT_MS = 25000;
/** A string as a JavaScript string literal that is safe inside generated code: JSON.stringify, then the characters it
 *  leaves as they are that can end a script or a line (`<`, `>`, U+2028, U+2029) as \u escapes. (pure) */
export const jsString = (s: string) => JSON.stringify(String(s)).replace(/[<>\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** The JavaScript for one read-only GET on Milo's D2L page, aborted after `ms` (AbortController). `then` is what to
 *  make of the response `r` (an expression). */
const pageGetJs = (url: string, then: string, ms = PAGE_FETCH_ABORT_MS, json = true) =>
  `(() => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ${Math.max(1000, Math.round(ms))}); return fetch(${jsString(url)}, { ${json ? `headers: { Accept: "application/json" }, ` : ""}credentials: "include", signal: c.signal }).then(${then}).finally(() => clearTimeout(t)); })()`;

let opening: Promise<BrowserWindow> | null = null;
function d2lPage(portal: string): Promise<BrowserWindow> {
  if (page && !page.isDestroyed() && Date.now() - pageAt < 30 * 60e3 && /\/d2l\//.test(page.webContents.getURL())) return Promise.resolve(page);
  if (!opening) {
    // a page that never finishes opening ends with an honest error (never "sign in"), and the next read opens afresh
    let t: ReturnType<typeof setTimeout> | undefined;
    const mine: Promise<BrowserWindow> = Promise.race([openD2lPage(portal), new Promise<never>((_, no) => (t = setTimeout(() => no(new Error(D2L_NOT_ANSWERING)), OPEN_MS)))]).finally(() => {
      clearTimeout(t);
      if (opening === mine) opening = null;
    });
    opening = mine;
  }
  return opening;
}
async function openD2lPage(portal: string): Promise<BrowserWindow> {
  // other requests may still be using the old page: retire it in a minute instead of killing it mid-request
  const old = page;
  if (old && !old.isDestroyed()) setTimeout(() => !old.isDestroyed() && old !== page && old.destroy(), 60e3);
  page = null;
  const start = new URL(/^https?:\/\//.test(portal) ? portal : `https://${portal}`).origin;
  page = new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  page.webContents.setAudioMuted(true);
  page.loadURL(`${start}/d2l/home`).catch(() => {});
  const mine = page;
  const url = await settle(mine);
  if (!url || url === "about:blank") {
    // the page never loaded at all (D2L or the school's sign-in is stuck): D2L isn't answering, never "sign in"
    if (page === mine) page = null;
    setTimeout(() => !mine.isDestroyed() && mine.destroy(), 60e3);
    bb("d2l", "page_never_loaded", {});
    throw new Error(D2L_NOT_ANSWERING);
  }
  const status = /\/d2l\//.test(url) ? await feedStatus(mine) : 0;
  if (page !== mine) throw new Error(D2L_NOT_ANSWERING); // this open ran past its time limit and was replaced
  pageAt = Date.now();
  const title = page.webContents.getTitle().slice(0, 60);
  bb("d2l", "page", { host: new URL(url || start).host, path: new URL(url || start).pathname.slice(0, 40), title, whoami: status });
  if (status !== 200) {
    const dead = page;
    page = null;
    setTimeout(() => !dead.isDestroyed() && dead.destroy(), 60e3);
    // a login page (or the school's sign-in) = not signed in inside Milo; anything else = D2L is having a moment
    if (status === 401 || status === 403 || !/\/d2l\/(home|lp\/homepage|le\/)/.test(url)) throw new SignInNeeded("Sign in to D2L first.");
    bb("d2l", "page_no_answer", { status });
    throw new Error(D2L_NOT_ANSWERING);
  }
  origin = new URL(url).origin;
  return page;
}

// ---------- the student's own Chrome (first choice: no Milo sign-in at all) ----------
// Milo's Chrome extension reads D2L with the sign-in the student already has in Chrome.
// Only if that's not possible (no Chrome / extension, or signed out there too) does Milo use his own sign-in.
type Via = "chrome" | "milo";
let via: Via | null = null;
let chromeOutUntil = 0; // after Chrome says "signed out", don't ask it again for a few seconds
/** Chrome's extension timed out once: don't wait on it for a while (Milo's own D2L page answers meanwhile). */
let chromeSlowUntil = 0;
const CHROME_SLOW_MS = 5 * 60e3;
let chromeOkAt = 0; // the last time Chrome answered with real data
/** Milo's own D2L page said "sign in": don't open it alongside Chrome for a while (it would only say so again). */
let miloOutUntil = 0;
const MILO_OUT_MS = 10 * 60e3;
let lastChrome: { status: number; type: string; where: string } | null = null;
/** What Chrome said last time (for the self-test and the log). */
export const lastChromeAnswer = () => lastChrome;
export const resetChromeWait = () => (chromeOutUntil = 0);
const originOf = (portal: string) => new URL(/^https?:\/\//.test(portal) ? portal : `https://${portal}`).origin;
function using(v: Via) {
  if (via !== v) bb("d2l", "source", { via: v });
  via = v;
}
export const d2lVia = () => via;
type Raw = { s: number; t: string; b: string | null; url?: string };
/** Chrome's answer, asked twice before giving up: right after Milo starts, the first answer can be a page instead of data. */
/** Chrome's extension naps (Chrome stops idle extensions) and reconnects within a few seconds: wait for it. */
let chromeAbsentAt = 0; // Chrome's extension wasn't there: ask again (and wait for it) only once a minute
async function bridgeReady(ms = 5000): Promise<boolean> {
  if (bridgeConnected()) return true;
  if (Date.now() - chromeAbsentAt < 60e3) return false;
  if (waitingChrome) return waitingChrome;
  waitingChrome = waitForChrome(ms).finally(() => (waitingChrome = null));
  return waitingChrome;
}
let waitingChrome: Promise<boolean> | null = null;
async function waitForChrome(ms: number): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 250));
    if (bridgeConnected()) {
      bb("d2l", "chrome_reconnected", { waitedMs: Date.now() - t0 });
      return true;
    }
  }
  chromeAbsentAt = Date.now();
  bb("d2l", "chrome_not_connected", {});
  return false;
}
async function chromeFetch(portal: string, path: string, binary = false, maxBytes = 12e6, text = false): Promise<Raw | null> {
  if (Date.now() < chromeOutUntil) return null; // just said "signed out": don't ask again yet
  if (!(await bridgeReady())) return null;
  const first = await chromeFetchOnce(portal, path, binary, maxBytes, text);
  if (first || !bridgeConnected()) return first;
  await new Promise((r) => setTimeout(r, 1200));
  chromeOutUntil = 0;
  const second = await chromeFetchOnce(portal, path, binary, maxBytes, text);
  if (second) bb("d2l", "chrome_retry_ok", {});
  return second;
}
/** The address of a sign-in page. Whole words, so "Lesson 3.pdf" and "Association.html" ("sso") are not one. */
const SIGN_IN_ADDRESS = /okta|login|(?<![a-z])(?:web)?sso(?![a-z])|saml|microsoftonline/i;
/** Was a request sent on to a sign-in page? `final`: the address the answer came from. A file that was asked for by such a
 *  name ("Login help.pdf") and came from there is that file. (pure) */
export function sentToSignIn(final: string | undefined, asked: string): boolean {
  if (!final || !SIGN_IN_ADDRESS.test(final)) return false;
  const place = (u: string) => {
    try {
      const x = new URL(u, final);
      return decodeURIComponent(x.origin + x.pathname);
    } catch {
      return u;
    }
  };
  return place(final) !== place(asked);
}
async function chromeFetchOnce(portal: string, path: string, binary = false, maxBytes = 12e6, text = false): Promise<Raw | null> {
  if (!bridgeConnected() || Date.now() < chromeOutUntil || Date.now() < chromeSlowUntil) return null;
  const url = /^https?:/.test(path) ? path : `${originOf(portal)}${path}`;
  try {
    const r = await limited(() => ext<Raw>("d2l_fetch", { url, binary, maxBytes, text }, binary ? 30000 : 12000), binary ? 32000 : 14000);
    if (r.s === 401 || r.s === 403) refused.add(path);
    const signedOut = r.s === 401 || r.s === 403 || (!binary && !text && r.s === 200 && !r.t.includes("json")) || sentToSignIn(r.url, url);
    if (signedOut) {
      chromeOutUntil = Date.now() + 15e3;
      let where = "";
      try {
        where = r.url ? new URL(r.url).host + new URL(r.url).pathname.slice(0, 30) : "";
      } catch {
        /* ignore */
      }
      lastChrome = { status: r.s, type: r.t.slice(0, 40), where };
      bb("d2l", "chrome_signed_out", lastChrome);
      return null;
    }
    lastChrome = { status: r.s, type: r.t.slice(0, 40), where: "" };
    if (r.s === 200) chromeOkAt = Date.now();
    return r;
  } catch (e) {
    lastChrome = { status: -1, type: "", where: (e as Error).message.slice(0, 80) };
    // (a big file can take its whole time: that says nothing about the rest)
    if (!binary && ((e as Error).name === "ChromeTimeout" || /time ?d? ?out|timeout/i.test(lastChrome.where))) {
      // it timed out once: stop waiting on it for a while (Milo's own page answers), until it reconnects
      chromeSlowUntil = Date.now() + CHROME_SLOW_MS;
      bb("d2l", "chrome_slow", { forS: CHROME_SLOW_MS / 1000 });
    }
    bb("d2l", "chrome_failed", { error: lastChrome.where }); // an old extension without d2l_fetch, or Chrome busy
    return null;
  }
}
/** Signed in somewhere Milo can use? Chrome first, then Milo's own. */
export async function signedInVia(portal: string): Promise<Via | null> {
  const c = await chromeFetch(portal, `/d2l/api/lp/${LP}/users/whoami`);
  if (c && c.s === 200) {
    using("chrome");
    return "chrome";
  }
  try {
    await d2lPage(portal);
    using("milo");
    return "milo";
  } catch {
    return null;
  }
}

// ---------- signed in or not: one answer for all of Milo, told to every window the moment it changes ----------
export type D2lState = "ok" | "signin";
let d2lState: D2lState | null = null;
let statePortal = "";
const stateListeners: ((s: D2lState) => void)[] = [];
export const onD2lState = (fn: (s: D2lState) => void) => void stateListeners.push(fn);
export const currentD2lState = () => d2lState;
function setD2lState(s: D2lState) {
  if (s === d2lState) return;
  d2lState = s;
  bb("d2l", "state", { s });
  for (const f of stateListeners) f(s);
  if (s === "signin") watchSignIn();
}
/** Signed out: keep checking (Chrome every few seconds, Milo's own sign-in now and then) so the moment the
 *  student signs in, everything updates by itself. Stops after 15 minutes. */
let watching: ReturnType<typeof setInterval> | null = null;
function watchSignIn() {
  if (watching || !statePortal) return;
  const t0 = Date.now();
  let ticks = 0;
  watching = setInterval(async () => {
    ticks++;
    if (d2lState === "ok" || Date.now() - t0 > 15 * 60e3) {
      clearInterval(watching!);
      watching = null;
      return;
    }
    if (bridgeConnected()) {
      chromeOutUntil = 0;
      chromeSlowUntil = 0;
      const c = await chromeFetchOnce(statePortal, `/d2l/api/lp/${LP}/users/whoami`).catch(() => null);
      if (c?.s === 200) {
        using("chrome");
        bb("d2l", "signed_back_in", { via: "chrome", afterS: Math.round((Date.now() - t0) / 1000) });
        return setD2lState("ok");
      }
    }
    if (ticks % 8 === 0) {
      pageAt = 0;
      const ok = await d2lPage(statePortal).then(() => true).catch(() => false);
      if (ok) {
        using("milo");
        bb("d2l", "signed_back_in", { via: "milo", afterS: Math.round((Date.now() - t0) / 1000) });
        setD2lState("ok");
      }
    }
  }, 4000);
}
/** The Chrome extension just (re)connected: if Milo thought D2L was signed out, look again right away. */
export function recheckOnConnect() {
  chromeSlowUntil = 0; // it's back: worth asking again
  if (d2lState !== "signin" || !statePortal) return;
  chromeOutUntil = 0;
  chromeAbsentAt = 0;
  void chromeFetchOnce(statePortal, `/d2l/api/lp/${LP}/users/whoami`).then((c) => c?.s === 200 && (using("chrome"), setD2lState("ok"))).catch(() => {});
}

/** The addresses D2L answered 401 or 403 for, until they are asked again. */
const refused = new Set<string>();
let answers = 0; // how many times D2L gave data
/** Every D2L read: Chrome's sign-in first, then Milo's own. If Milo's says "sign in" but Chrome's extension
 *  connected meanwhile (it often wakes up a second late at startup), ask Chrome once more before saying so.
 *  `oneClass`: a refusal while D2L answered something else is about that class, not the sign-in. */
async function api<T>(portal: string, path: string, oneClass = false): Promise<T> {
  statePortal = portal || statePortal;
  const before = answers;
  refused.delete(path);
  try {
    const r = await apiInner<T>(portal, path);
    answers++;
    setD2lState("ok");
    return r;
  } catch (e) {
    if (e instanceof SignInNeeded && bridgeConnected()) {
      chromeOutUntil = 0;
      chromeSlowUntil = 0; // (slow a while ago is not signed out: asked once more before saying so)
      chromeAbsentAt = 0;
      const c = await chromeFetchOnce(portal, path).catch(() => null);
      if (c?.s === 200 && c.b) {
        using("chrome");
        bb("d2l", "chrome_late_ok", { path: path.split("?")[0].slice(0, 60) });
        answers++;
        setD2lState("ok");
        return JSON.parse(c.b) as T;
      }
    }
    if (e instanceof SignInNeeded && !(oneClass && refused.has(path) && answers > before)) setD2lState("signin");
    throw e;
  }
}
type Ans<T> = { ok: true; v: T } | { ok: false; e: unknown };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Chrome's answer as data: real data, a definite "not there" (404) / D2L error, or nothing (null). */
function chromeAns<T>(c: Raw | null, path: string): Ans<T> | null {
  if (!c) return null;
  if (c.s === 200 && c.b) {
    try {
      return { ok: true, v: JSON.parse(c.b) as T };
    } catch {
      return null;
    }
  }
  if (c.s === 404 || c.s >= 500) return { ok: false, e: new Error(`D2L said ${c.s} for ${path}`) };
  return null;
}
const unwrap = <T>(a: Ans<T>): T => {
  if (a.ok) return a.v;
  throw a.e;
};
/** Chrome's extension and Milo's own D2L page, asked at the same time: whichever answers first with real data
 *  wins, so a napping or stuck extension never adds seconds of silence. When Chrome answered recently it gets a
 *  short head start (most reads then never open Milo's page). Read-only GETs either way. */
async function apiInner<T>(portal: string, path: string): Promise<T> {
  const now = Date.now();
  const chromeOn = now >= chromeSlowUntil && now >= chromeOutUntil && (bridgeConnected() || now - chromeAbsentAt >= 60e3);
  if (!chromeOn) return miloGet<T>(portal, path);
  const chromeP: Promise<Ans<T> | null> = chromeFetch(portal, path).then((c) => chromeAns<T>(c, path), () => null);
  const raceMilo = now >= miloOutUntil;
  if (!raceMilo) {
    // Milo's own page just said "sign in": Chrome alone, then Milo's page (it re-checks sign-in) only if Chrome had nothing
    const c = await chromeP;
    if (c?.ok) using("chrome");
    if (c) return unwrap(c);
    return miloGet<T>(portal, path);
  }
  if (now - chromeOkAt < 10 * 60e3) {
    const early = await Promise.race([chromeP, sleep(800).then(() => "late" as const)]);
    if (early !== "late") {
      if (early?.ok) using("chrome");
      if (early) return unwrap(early);
      return miloGet<T>(portal, path);
    }
  }
  const miloP: Promise<Ans<T>> = miloGet<T>(portal, path, false).then(
    (v) => ({ ok: true as const, v }),
    (e) => {
      if (e instanceof SignInNeeded) miloOutUntil = Date.now() + MILO_OUT_MS;
      return { ok: false as const, e };
    }
  );
  const won = await new Promise<{ from: Via; a: Ans<T> }>((resolve) => {
    let c: Ans<T> | null | undefined;
    let m: Ans<T> | undefined;
    const both = () => {
      if (c === undefined || m === undefined) return;
      // neither had data: Chrome's definite answer ("not there") over Milo's, else Milo's (it knows about sign-in)
      resolve(c && !c.ok ? { from: "chrome", a: c } : { from: "milo", a: m });
    };
    chromeP.then((x) => {
      c = x;
      if (x?.ok) resolve({ from: "chrome", a: x });
      else both();
    });
    miloP.then((x) => {
      m = x;
      if (x.ok) resolve({ from: "milo", a: x });
      else both();
    });
  });
  if (won.a.ok) {
    using(won.from);
    if (won.from === "milo") miloOutUntil = 0;
  }
  return unwrap(won.a);
}
/** A web page where D2L data should be is the school's sign-in page: D2L (or the school) bounced the request to a
 *  login page, or the page asks for a password. (pure) */
export function looksLikeLogin(r: { u?: string; t: string; b: string }): boolean {
  if (/\/d2l\/(lp\/auth\/)?login|okta|\bsso\b|saml|microsoftonline|shibboleth|duosecurity|\/login\b/i.test(r.u ?? "")) return true;
  return /html/i.test(r.t) && /<input[^>]+type=["']?password|<form[^>]+login/i.test(r.b);
}
/** How long one main read on Milo's page waits for D2L (its place in line included). */
const MILO_GET_MS = 20000;
/** Milo's own signed-in D2L page (the hidden window). Only a 401, a 403 or a bounce to the login page means "sign in";
 *  a D2L error (5xx, plain or a web page) or no answer is "D2L isn't answering right now", never a sign-out. */
async function miloGet<T>(portal: string, path: string, mark = true): Promise<T> {
  type R = { s: number; t: string; b: string; at: string; u?: string };
  const ask = async (): Promise<R> => {
    const w = await d2lPage(portal).catch((e) => {
      if (e instanceof SignInNeeded) bb("d2l", "signin_needed", { chrome: bridgeConnected() });
      throw e;
    });
    if (mark) using("milo");
    // absolute URL: the hidden page may have wandered off D2L (a session refresh, the school's login), and a
    // relative fetch from there hits the wrong site and looks like "signed out"
    const url = /^https?:/.test(path) ? path : `${origin || originOf(portal)}${path}`;
    // a request can never hang: a page that went away = "gone", no answer in time = "timeout"
    const r = await pooled(
      FG,
      () =>
        (w.webContents.executeJavaScript(pageGetJs(url, `async (r) => ({ s: r.status, t: r.headers.get("content-type") || "", b: await r.text(), at: location.host, u: r.url || "" })`), true) as Promise<R>).catch(() => ({ s: 0, t: "", b: "", at: "gone" })),
      MILO_GET_MS
    );
    return r === NO_ANSWER ? { s: 0, t: "", b: "", at: "timeout" } : r;
  };
  type Verdict = "data" | "missing" | "signin" | "error" | "unclear";
  const judge = (r: R): Verdict => {
    if (r.s === 200 && r.t.includes("json")) return "data";
    if (r.s === 404) return "missing"; // that thing isn't there (e.g. no final grade yet): an answer, not a sign-in problem
    if (r.s === 401 || r.s === 403) return refused.add(path), "signin";
    // D2L's own error (even a 5xx web page with a password form on it), or no answer: not a sign-out
    if (r.s >= 500 || (r.s === 0 && r.at === "timeout")) return "error";
    if (looksLikeLogin(r)) return "signin";
    return "unclear"; // a page that went away, a web page where data should be: look once more
  };
  let r = await ask();
  let v = judge(r);
  if (v === "unclear") {
    bb("d2l", "api_miss", { path: path.split("?")[0], status: r.s, type: r.t.slice(0, 40), pageAt: r.at });
    // one fresh look: reopen the hidden page (it re-checks sign-in, and says "sign in" if that's the trouble) and ask again
    pageAt = 0;
    r = await ask();
    v = judge(r);
    bb("d2l", v === "data" ? "api_retry_ok" : "api_retry_miss", { path: path.split("?")[0], status: r.s, pageAt: r.at });
  }
  if (v === "data") return JSON.parse(r.b) as T;
  if (v === "missing") throw new Error(`D2L said 404 for ${path}`);
  if (v === "signin") {
    pageAt = 0; // session expired: reopen (and re-check sign-in) next time
    throw new SignInNeeded("Sign in to D2L first.");
  }
  bb("d2l", "api_error", { path: path.split("?")[0], status: r.s, pageAt: r.at });
  throw new Error(D2L_NOT_ANSWERING);
}

// ---------- calendar link (the backup that never signs out) ----------
/** D2L's personal calendar feed link (".../feed.ics?token=..."), read from its "Subscribe" page while signed in.
 *  Saved by the app so "what's due" keeps working even when every sign-in has run out. Null if the school turned it off. */
/** The D2L page where the student presses Reset once to make their calendar link. */
export async function subscribePageUrl(portal: string): Promise<string> {
  const org = await api<{ Identifier: string }>(portal, `/d2l/api/lp/${LP}/organization/info`);
  return `${originOf(portal)}/d2l/le/calendar/${org.Identifier}/subscribe/subscribeDialogLaunch?subscriptionOptionId=-1`;
}
export async function calendarFeedUrl(portal: string): Promise<string | null> {
  const org = await api<{ Identifier: string }>(portal, `/d2l/api/lp/${LP}/organization/info`);
  const path = `/d2l/le/calendar/${org.Identifier}/subscribe/subscribeDialogLaunch?subscriptionOptionId=-1`;
  let html: string | null = null;
  const c = await chromeFetch(portal, path, false, 12e6, true);
  if (c && c.s === 200) html = c.b;
  else {
    const w = await d2lPage(portal);
    // aborted after PAGE_FETCH_ABORT_MS like every page fetch: a stuck Subscribe page ends as "no link"
    html = (await w.webContents.executeJavaScript(`${pageGetJs(path, "(r) => (r.ok ? r.text() : null)", PAGE_FETCH_ABORT_MS, false)}.catch(() => null)`, true)) as string | null;
  }
  const url = findFeedUrl(html ?? "", originOf(portal));
  bb("d2l", "feed_link", { found: !!url });
  return url;
}
/** The feed link inside the Subscribe page, plain or JSON-escaped; only with a real token. (pure) */
export function findFeedUrl(html: string, origin: string): string | null {
  const t = html.replace(/\\\//g, "/");
  const m = t.match(/(https:\/\/[^"'\s<>]+)?(\/d2l\/le\/calendar\/feed\/user\/feed\.ics\?token=[A-Za-z0-9%_\-]{8,})/);
  if (!m) return null;
  return `${m[1] ? m[1].replace(/\/d2l.*$/, "") : origin}${m[2]}`;
}

// ---------- names ----------
/** "Statistical Analysis 035/045/065 (Weltman)" -> "Statistical Analysis"; the lab section -> "... Lab". */
export function shortName(name: string, code = ""): string {
  let s = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (/\s[A-Z]\s+\d{1,2}-\d{1,2}$/.test(s) || /\bLAB\b/i.test(s) || / 1\d\d$/.test(code)) s = s.replace(/\s[A-Z]\s+\d{1,2}-\d{1,2}$/, "").replace(/\s+LAB\b.*$/i, "").trim() + " Lab";
  return s.replace(/\s+\d{3}(\/\d{3})*$/, "").replace(/\s+Lab Lab$/, " Lab").trim();
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "stats" -> Statistical Analysis, "geology" -> Understanding the Earth (GEOL), "OB" -> Organizational Behavior,
 *  and whole sentences ("its writing as inquiry, the week 13 one"). One resolver for every feature
 *  (classResolve.ts); this is its no-context form. Null when nothing names a class or two really fit. */
export function matchCourse(said: string, courses: Course[]): Course | null {
  return resolveClass(said, courses).course;
}

// ---------- courses ----------
let courseCache: { at: number; list: Course[] } | null = null;
export async function courses(portal: string): Promise<Course[]> {
  if (courseCache && Date.now() - courseCache.at < 6 * 3600e3) return courseCache.list;
  type E = { Items: { OrgUnit: { Id: number; Name: string; Code: string }; Access?: { CanAccess?: boolean; EndDate?: string | null } }[]; PagingInfo?: { HasMoreItems: boolean; Bookmark: string } };
  const all: E["Items"] = [];
  let bookmark = "";
  for (let i = 0; i < 5; i++) {
    const e = await api<E>(portal, `/d2l/api/lp/${LP}/enrollments/myenrollments/?orgUnitTypeId=3${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`);
    all.push(...e.Items);
    if (!e.PagingInfo?.HasMoreItems) break;
    bookmark = e.PagingInfo.Bookmark;
  }
  const now = Date.now();
  const list = all
    .filter((i) => i.Access?.CanAccess && i.Access?.EndDate && Date.parse(i.Access.EndDate) > now) // this term's real classes (not the tutorial)
    .map((i) => {
      const code = i.OrgUnit.Code ?? "";
      const subject = (code.match(/\b([A-Z]{3,5})\d{4,5}\b/) ?? [])[1] ?? "";
      return { id: i.OrgUnit.Id, name: i.OrgUnit.Name, short: shortName(i.OrgUnit.Name, code), code, subject };
    });
  courseCache = { at: Date.now(), list };
  bb("d2l", "courses", { n: list.length });
  return list;
}

// ---------- due dates ----------
const pad = (n: number) => String(n).padStart(2, "0");
const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const human = (d: Date) => d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const kindOf = (t: string) => (/\b(final exam|midterm|exam|test)\b/i.test(t) ? "exam" : /\bquiz/i.test(t) ? "quiz" : /\b(discussion|post|reply)\b/i.test(t) ? "discussion" : "assignment");

/** A due date from D2L's calendar, as D2L gives it (the instant, not yet in anyone's time zone). `entity`: the
 *  dropbox folder, quiz or discussion topic it belongs to (D2L's AssociatedEntity), so its status is read for
 *  exactly this item, never another with the same name. */
export type CalendarDue = { title: string; courseId: number; course: string; end: string; kind: string; url?: string; entity?: { type: "dropbox" | "quiz" | "topic"; id: number }; code?: string };
const entityOf = (a?: { AssociatedEntityType?: string; AssociatedEntityId?: number } | null): CalendarDue["entity"] => {
  const type = /dropbox/i.test(a?.AssociatedEntityType ?? "") ? "dropbox" : /quiz/i.test(a?.AssociatedEntityType ?? "") ? "quiz" : /topic/i.test(a?.AssociatedEntityType ?? "") ? "topic" : null;
  return type && a?.AssociatedEntityId ? { type, id: Number(a.AssociatedEntityId) } : undefined;
};
/** How far back the due list (classData.dueRead) reads D2L's calendar: past-due work not turned in is shown for a
 *  week (lms/when.ts PAST_SHOWN), so a bit further back than that. Everything else reads from yesterday. */
export const CALENDAR_BACK_DAYS = 14;
/** Every due-date event across all classes in D2L's calendar (`back` days back, yesterday by default, through
 *  `days` ahead), one per course + title + due time (a weekly "Reflection" is one entry per week). */
export async function calendarDue(portal: string, days = 60, now = Date.now(), back = 1): Promise<CalendarDue[]> {
  return (await calendarRead(portal, days, now, back)).due;
}
/** D2L's calendar, read once: the due dates (calendarDue), and (`closes`) every quiz that only says when it closes
 *  (EventType 3, "Quiz 9 - Availability Ends", with no due event of its own): work, but never in the due list, so it
 *  is read apart (classData.dueRead's `closing`). Only GETs. */
export async function calendarRead(portal: string, days = 60, now = Date.now(), back = 1): Promise<{ due: CalendarDue[]; closes: CalendarDue[] }> {
  const cs = await courses(portal);
  if (!cs.length) return { due: [], closes: [] };
  type Ev = { Title: string; OrgUnitId: number; EndDateTime: string; EventType: number; CalendarEventViewUrl?: string; AssociatedEntity?: { AssociatedEntityType?: string; AssociatedEntityId?: number } | null };
  const from = new Date(now - back * 86400e3).toISOString();
  const to = new Date(now + days * 86400e3).toISOString();
  const r = await api<{ Objects: Ev[] }>(portal, `/d2l/api/le/${LE}/calendar/events/myEvents/?orgUnitIdsCSV=${cs.map((c) => c.id).join(",")}&startDateTime=${from}&endDateTime=${to}`);
  const byId = new Map(cs.map((c) => [c.id, c]));
  const out = new Map<string, CalendarDue>();
  const ends: CalendarDue[] = [];
  for (const e of r.Objects ?? []) {
    const c = byId.get(e.OrgUnitId);
    const course = c?.short ?? "";
    const entity = entityOf(e.AssociatedEntity);
    // D2L's own course code ("MARK30153-015"): a calendar feed that names the class by its code is matched exactly
    const code = c?.code ? { code: c.code } : {};
    if (e.EventType !== 6 && !/\bdue\b/i.test(e.Title)) {
      // 3 = when it closes: a quiz's close date, kept apart (a due date of its own wins below)
      if (e.EventType === 3 && entity?.type === "quiz") ends.push({ title: e.Title.replace(/\s*[-–(]\s*(availability ends|ends)\)?\s*$/i, "").trim(), courseId: e.OrgUnitId, course, end: e.EndDateTime, kind: "closes", url: e.CalendarEventViewUrl, entity, ...code });
      continue; // 6 = a due date
    }
    const title = e.Title.replace(/\s*[-–]\s*due$/i, "").trim();
    out.set(`${course}|${title}|${Date.parse(e.EndDateTime)}`.toLowerCase(), { title, courseId: e.OrgUnitId, course, end: e.EndDateTime, kind: kindOf(title), url: e.CalendarEventViewUrl, ...(entity ? { entity } : {}), ...code });
  }
  const due = [...out.values()].sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
  // a close with no due event of its own (by its quiz, else its class and title), still open
  const own = (x: CalendarDue, y: CalendarDue) => x.courseId === y.courseId && (x.entity && y.entity ? x.entity.type === y.entity.type && x.entity.id === y.entity.id : x.title.toLowerCase() === y.title.toLowerCase());
  const closes = ends.filter((x, i) => Date.parse(x.end) >= now && !due.some((d) => own(d, x)) && ends.findIndex((y) => own(y, x)) === i).sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
  return { due, closes };
}
/** The calendar entry as the radar's item (local wall-clock date). (pure) */
export function calendarAssignment(e: CalendarDue, done?: boolean | null, checked = false): Assignment {
  const d = new Date(e.end);
  return { title: e.title, course: e.course, due: human(d), due_iso: localIso(d), kind: e.kind, url: e.url, source: "feed", ...(e.code ? { code: e.code } : {}), ...(done != null ? { done } : {}), ...(checked ? { checked: true } : {}) };
}
/** Everything due across all classes, from D2L's calendar (yesterday through `days` ahead). */
export async function dueSoon(portal: string, days = 60): Promise<Assignment[]> {
  return (await calendarDue(portal, days)).map((e) => calendarAssignment(e)).sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? ""));
}

// ---------- grades ----------
type GObj = { Id: number; Name: string; GradeType: string; Weight: number; MaxPoints: number; CategoryId: number };
type GCat = { Id: number; Name: string; Weight: number };
type GVal = { GradeObjectIdentifier: string; GradeObjectName: string; PointsNumerator: number | null; PointsDenominator: number | null; DisplayedGrade: string };

/** A class's grades as a grade sheet: weights and scores exactly as D2L has them. Null if nothing's posted. */
export async function gradeSheet(portal: string, c: Course, exam = "final"): Promise<{ sheet: GradeSheet; examItem: string | null } | null> {
  const L = `/d2l/api/le/${LE}/${c.id}`;
  const [objs, cats, vals, fin] = await Promise.all([
    api<GObj[]>(portal, `${L}/grades/`).catch(() => [] as GObj[]),
    api<GCat[]>(portal, `${L}/grades/categories/`).catch(() => [] as GCat[]),
    api<GVal[]>(portal, `${L}/grades/values/myGradeValues/`).catch(() => [] as GVal[]),
    api<{ DisplayedGrade?: string }>(portal, `${L}/grades/final/values/myGradeValue`).catch(() => null),
  ]);
  if (!objs.length) return null;
  const valOf = new Map(vals.map((v) => [String(v.GradeObjectIdentifier), v]));
  const pctOf = (o: GObj) => {
    const v = valOf.get(String(o.Id));
    return v && v.PointsNumerator != null && v.PointsDenominator ? (100 * v.PointsNumerator) / v.PointsDenominator : null;
  };
  const current = fin?.DisplayedGrade ? parseFloat(fin.DisplayedGrade) : null;
  const weightedCats = cats.filter((k) => k.Weight > 0);
  let parts: { name: string; weight: number; percent: number | null }[];
  if (weightedCats.length) {
    parts = weightedCats.map((k) => {
      const items = objs.filter((o) => o.CategoryId === k.Id);
      const got = items.map((o) => ({ p: pctOf(o), max: o.MaxPoints || 1 })).filter((x) => x.p != null);
      const pts = got.reduce((n, x) => n + x.max, 0);
      return { name: k.Name, weight: k.Weight, percent: got.length ? got.reduce((n, x) => n + x.p! * x.max, 0) / pts : null };
    });
  } else {
    parts = objs.filter((o) => o.Weight > 0).map((o) => ({ name: o.Name, weight: o.Weight, percent: pctOf(o) }));
  }
  if (!parts.length) return null;
  // the exam they asked about: by name ("final", "exam 4"), else the one big ungraded item left
  const want = norm(exam);
  let examPart = parts.find((p) => norm(p.name) === want) ?? parts.find((p) => norm(p.name).includes(want) && p.percent == null) ?? null;
  if (!examPart && /final/.test(want)) {
    const open = parts.filter((p) => p.percent == null);
    if (open.length === 1) examPart = open[0];
  }
  const sheet: GradeSheet = {
    course: c.short,
    categories: parts.map((p) => ({ name: p.name, weight: p.weight, percent: p.percent })),
    final: examPart ? { name: examPart.name, weight: examPart.weight, possible: null } : null,
    current_percent: current != null && isFinite(current) ? current : null,
  };
  bb("d2l", "grades", { course: c.short, parts: parts.length, graded: parts.filter((p) => p.percent != null).length, exam: examPart?.name ?? null });
  return { sheet, examItem: examPart?.name ?? null };
}

// ---------- pages Milo can jump straight to ----------
export function links(origin_: string, ou: number) {
  const o = origin ?? origin_;
  return {
    home: `${o}/d2l/home/${ou}`,
    content: `${o}/d2l/le/content/${ou}/Home`,
    assignments: `${o}/d2l/lms/dropbox/user/folders_list.d2l?ou=${ou}&isprv=0`,
    grades: `${o}/d2l/lms/grades/my_grades/main.d2l?ou=${ou}`,
    quizzes: `${o}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${ou}`,
    discussions: `${o}/d2l/le/${ou}/discussions/List`,
    announcements: `${o}/d2l/lms/news/main.d2l?ou=${ou}`,
    calendar: `${o}/d2l/le/calendar/${ou}`,
  };
}

/** Is Milo signed in to D2L right now? (startup check + self-test) */
export async function d2lCheck(portal: string): Promise<{ ok: boolean; signin: boolean; text: string; via?: Via; chrome: boolean }> {
  statePortal = portal || statePortal;
  const c = await chromeFetch(portal, `/d2l/api/lp/${LP}/users/whoami`);
  const chrome = bridgeConnected(); // after asking: the extension may have just woken up
  if (c && c.s === 200) {
    using("chrome");
    setD2lState("ok");
    return { ok: true, signin: false, text: "", via: "chrome", chrome };
  }
  try {
    await d2lPage(portal);
    using("milo");
    setD2lState("ok");
    return { ok: true, signin: false, text: "", via: "milo", chrome };
  } catch (e) {
    if (e instanceof SignInNeeded) {
      // the extension may have connected while Milo's own sign-in was being tried
      if (bridgeConnected()) {
        chromeOutUntil = 0;
        chromeAbsentAt = 0;
        const again = await chromeFetchOnce(portal, `/d2l/api/lp/${LP}/users/whoami`).catch(() => null);
        if (again?.s === 200) {
          using("chrome");
          setD2lState("ok");
          return { ok: true, signin: false, text: "", via: "chrome", chrome: true };
        }
      }
      bb("d2l", "signin_needed", { chrome });
      setD2lState("signin");
    }
    return { ok: false, signin: e instanceof SignInNeeded, text: (e as Error).message, chrome };
  }
}

/** Stay signed in: D2L and the school's login (Okta, Microsoft) use "session" cookies that vanish when Milo
 *  quits, so students had to sign in after every restart. Keep them for 14 days, like "keep me signed in",
 *  only in Milo's own storage on this Mac. */
export function keepSignedIn() {
  const ses = session.fromPartition(PARTITION);
  const SCHOOL = /brightspace|d2l|desire2learn|okta|microsoftonline|login\.live|duosecurity/i;
  ses.cookies.on("changed", (_e, c, _cause, removed) => {
    if (removed || !c.session || !SCHOOL.test(c.domain ?? "")) return;
    const host = (c.domain ?? "").replace(/^\./, "");
    ses.cookies
      .set({
        url: `${c.secure ? "https" : "http"}://${host}${c.path ?? "/"}`,
        name: c.name,
        value: c.value,
        ...(c.hostOnly ? {} : { domain: c.domain }),
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        expirationDate: Math.floor(Date.now() / 1000) + 14 * 86400,
      })
      .catch(() => {});
  });
  // write them to disk now and then (and the moment Milo quits)
  setInterval(() => void ses.cookies.flushStore().catch(() => {}), 60e3);
  app.on("before-quit", () => void ses.cookies.flushStore().catch(() => {}));
}

// ---------- course files (syllabus) ----------
type Topic = { Title: string; Url: string; TypeIdentifier: string; LastModifiedDate?: string };
type Mod = { Title: string; Topics?: Topic[]; Modules?: Mod[] };
/** Every file/page in a course's Content, with where it sits ("Administrative > Syllabus"). */
export async function contentTopics(portal: string, c: Course): Promise<(Topic & { path: string })[]> {
  const toc = await api<{ Modules: Mod[] }>(portal, `/d2l/api/le/${LE}/${c.id}/content/toc`);
  const out: (Topic & { path: string })[] = [];
  const walk = (mods: Mod[] = [], p = "") => {
    for (const m of mods) {
      for (const t of m.Topics ?? []) out.push({ ...t, path: p + m.Title });
      walk(m.Modules, `${p}${m.Title} > `);
    }
  };
  walk(toc.Modules);
  return out;
}
/** A file download on Milo's D2L page ends when nothing has arrived for this long (a stalled one ends in about 25 s;
 *  one still arriving is never cut off), and in any case by FILE_MAX_MS. */
export const FILE_IDLE_MS = PAGE_FETCH_ABORT_MS;
export const FILE_MAX_MS = 180000;
/** What the page says for a file over `maxBytes` (never base64: "!" isn't in it). */
const TOO_BIG = "!big";
/** The JavaScript for one read-only file GET on Milo's D2L page: base64, null if it isn't there, TOO_BIG over `maxBytes`.
 *  Aborted (AbortController) when nothing arrives for `idleMs`, or after `maxMs` in all; read chunk by chunk, so the
 *  idle clock restarts with every chunk and a file over the cap stops as soon as it passes it. */
const fileGetJs = (url: string, maxBytes: number, idleMs = FILE_IDLE_MS, maxMs = FILE_MAX_MS) =>
  `(() => {
    const c = new AbortController();
    let idle;
    const kick = () => { clearTimeout(idle); idle = setTimeout(() => c.abort(), ${Math.max(1000, Math.round(idleMs))}); };
    const all = setTimeout(() => c.abort(), ${Math.max(1000, Math.round(maxMs))});
    kick();
    return fetch(${JSON.stringify(url)}, { credentials: "include", signal: c.signal })
      .then(async (r) => {
        if (!r.ok) return null;
        // sent on to the sign-in page: that page is not the file
        if (r.redirected && ${SIGN_IN_ADDRESS}.test(r.url)) { c.abort(); return null; }
        kick();
        const parts = [];
        let n = 0;
        if (r.body && r.body.getReader) {
          const rd = r.body.getReader();
          for (;;) {
            const { done, value } = await rd.read();
            if (done) break;
            kick();
            n += value.length;
            if (n > ${maxBytes}) { c.abort(); return "${TOO_BIG}"; }
            parts.push(value);
          }
        } else {
          const u = new Uint8Array(await r.arrayBuffer());
          n = u.length;
          if (n > ${maxBytes}) return "${TOO_BIG}";
          parts.push(u);
        }
        const u = new Uint8Array(n);
        let o = 0;
        for (const p of parts) { u.set(p, o); o += p.length; }
        let s = "";
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return btoa(s);
      })
      .finally(() => { clearTimeout(idle); clearTimeout(all); });
  })()`;
/** Download a course file through the signed-in D2L page. Base64, or null if too big / not there. `tooBig` is called
 *  when it is there and over `maxBytes`: asking again won't help. */
export async function fileBase64(portal: string, url: string, maxBytes = 12e6, tooBig?: () => void): Promise<string | null> {
  const c = await chromeFetch(portal, url, true, maxBytes);
  if (c?.s === 413) tooBig?.(); // (the extension's own answer for a file over the limit)
  if (c) return c.s === 200 ? c.b : null;
  const w = await d2lPage(portal);
  // a slow download that keeps arriving completes; one that stalls ends as null about FILE_IDLE_MS after its last chunk
  const b64 = (await w.webContents.executeJavaScript(`${fileGetJs(url, maxBytes)}.catch(() => null)`, true)) as string | null;
  if (b64 === TOO_BIG) return tooBig?.(), null;
  return b64;
}

// ---------- discussions ----------
export type DTopic = { forumId: number; topicId: number; forum: string; name: string; prompt: string; due: string | null; end: string | null; locked: boolean };
export type DPost = { id: number; parentId: number | null; userId: number; who: string; subject: string; text: string; at: string };
const strip = (html = "") =>
  html
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
/** Who the student is in D2L (to find their own past posts, and topics they haven't posted in). */
export async function myUserId(portal: string): Promise<number | null> {
  const me = await api<{ Identifier?: string }>(portal, `/d2l/api/lp/${LP}/users/whoami`).catch(() => null);
  return me?.Identifier ? Number(me.Identifier) : null;
}
/** Every discussion topic in a course, with its prompt. */
export async function discussionTopics(portal: string, c: Course): Promise<DTopic[]> {
  type F = { ForumId: number; Name: string; IsHidden?: boolean };
  type T = { TopicId: number; Name: string; Description?: { Text?: string; Html?: string }; DueDate?: string | null; EndDate?: string | null; IsLocked?: boolean; IsHidden?: boolean };
  const forums = (await api<F[]>(portal, `/d2l/api/le/${LE}/${c.id}/discussions/forums/`)).filter((f) => !f.IsHidden);
  const out: DTopic[] = [];
  for (const f of forums.slice(0, 15)) {
    const topics = await api<T[]>(portal, `/d2l/api/le/${LE}/${c.id}/discussions/forums/${f.ForumId}/topics/`).catch(() => [] as T[]);
    for (const t of topics) if (!t.IsHidden) out.push({ forumId: f.ForumId, topicId: t.TopicId, forum: f.Name, name: t.Name, prompt: strip(t.Description?.Html || t.Description?.Text || ""), due: t.DueDate ?? null, end: t.EndDate ?? null, locked: !!t.IsLocked });
  }
  return out;
}
export async function topicPosts(portal: string, c: Course, t: Pick<DTopic, "forumId" | "topicId">): Promise<DPost[]> {
  type P = { PostId: number; ParentPostId?: number | null; PostingUserId?: number; PostingUserDisplayName?: string; Subject?: string; Message?: { Text?: string; Html?: string }; DatePosted?: string; IsDeleted?: boolean };
  const posts = await api<P[]>(portal, `/d2l/api/le/${LE}/${c.id}/discussions/forums/${t.forumId}/topics/${t.topicId}/posts/`);
  return posts
    .filter((p) => !p.IsDeleted)
    .map((p) => ({ id: p.PostId, parentId: p.ParentPostId ?? null, userId: p.PostingUserId ?? 0, who: p.PostingUserDisplayName ?? "", subject: p.Subject ?? "", text: strip(p.Message?.Html || p.Message?.Text || ""), at: p.DatePosted ?? "" }));
}
export const topicUrl = (portal: string, ou: number, topicId: number) => `${originOf(portal)}/d2l/le/${ou}/discussions/topics/${topicId}/View`;

/** A write to D2L from its page, given up after 25 s. s 0 = nobody knows if it arrived. */
const writeJs = (path: string, how: string) =>
  `(() => { const x = localStorage.getItem("XSRF.Token") || ""; const c = new AbortController(); const t = setTimeout(() => c.abort(), ${PAGE_FETCH_ABORT_MS}); return fetch(${JSON.stringify(path)}, { credentials: "include", signal: c.signal, ${how} }).then(async (r) => ({ s: r.status, b: await r.text() })).catch(() => ({ s: 0, b: "" })).finally(() => clearTimeout(t)); })()`;
/** Post to a topic (only ever after the student says yes). Through Milo's own signed-in D2L page, which has the
 *  session's anti-forgery token. Null = it surely did not post (not signed in there, D2L said no): the caller hands the
 *  student the draft instead. "unsure" = D2L never said, and it may well be there: nobody may be told to post it again. */
export async function postToTopic(portal: string, ou: number, t: Pick<DTopic, "forumId" | "topicId">, post: { subject: string; html: string; parentId?: number | null }): Promise<{ postId: number } | "unsure" | null> {
  const w = await d2lPage(portal).catch(() => null);
  if (!w) return null;
  const path = `/d2l/api/le/${LE}/${ou}/discussions/forums/${t.forumId}/topics/${t.topicId}/posts/`;
  const body = { ParentPostId: post.parentId ?? null, Subject: post.subject.slice(0, 200), Message: { Content: post.html, Type: "Html" }, IsAnonymous: false };
  const r = (await w.webContents
    .executeJavaScript(writeJs(path, `method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", "X-Csrf-Token": x }, body: ${JSON.stringify(JSON.stringify(body))}`), true)
    .catch(() => null)) as { s: number; b: string } | null;
  bb("d2l", "post", { status: r?.s ?? 0 });
  if (!r || r.s === 0 || r.s >= 500) {
    // it may have arrived: look for it in the topic itself
    const back = await topicPosts(portal, { id: ou } as Course, t).catch(() => null), me = back && (await myUserId(portal));
    const words = plainWords(strip(post.html)), there = me ? back!.find((p) => p.userId === me && p.parentId === (post.parentId ?? null) && plainWords(p.text) === words) : undefined;
    bb("d2l", "post_unsure", { found: !!there });
    return there ? { postId: there.id } : "unsure";
  }
  if (r.s < 200 || r.s >= 300) return null;
  try {
    return { postId: Number(JSON.parse(r.b).PostId) };
  } catch {
    return { postId: 0 };
  }
}
const plainWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Take a post back (Undo). */
export async function deletePost(portal: string, ou: number, t: Pick<DTopic, "forumId" | "topicId">, postId: number): Promise<boolean> {
  const w = await d2lPage(portal).catch(() => null);
  if (!w) return false;
  const path = `/d2l/api/le/${LE}/${ou}/discussions/forums/${t.forumId}/topics/${t.topicId}/posts/${postId}`;
  const r = (await w.webContents.executeJavaScript(writeJs(path, `method: "DELETE", headers: { "X-Csrf-Token": x }`), true).catch(() => null)) as { s: number } | null;
  return r?.s === 200;
}

// ---------- assignments (the prompt + rubric behind a paper) ----------
export type DAssignment = { id: number; course: Course; name: string; due: string | null; instructions: string; rubric: string; attachments: { fileId: number; name: string; size: number }[] };
type DFolder = {
  Id: number;
  Name: string;
  DueDate?: string | null;
  IsHidden?: boolean;
  CustomInstructions?: { Text?: string; Html?: string };
  Attachments?: { FileId: number; FileName: string; Size?: number }[];
  Assessment?: { ScoreDenominator?: number | null; Rubrics?: DRubric[] };
};
type DRubric = {
  Name?: string;
  Description?: { Text?: string };
  CriteriaGroups?: { Name?: string; Levels?: { Id: number; Name?: string; Points?: number | null }[]; Criteria?: { Name?: string; Cells?: { LevelId?: number; Description?: { Text?: string }; Points?: number | null }[] }[] }[];
};
/** A rubric as plain lines: each criterion with what its best level asks for. (pure) */
export function rubricText(rs: DRubric[] = []): string {
  const out: string[] = [];
  for (const r of rs) {
    out.push(`Rubric: ${r.Name ?? "rubric"}`);
    for (const g of r.CriteriaGroups ?? []) {
      const levels = g.Levels ?? [];
      const top = levels.reduce((a, l) => ((l.Points ?? 0) > (a?.Points ?? -1) ? l : a), levels[0]);
      for (const c of g.Criteria ?? []) {
        const best = c.Cells?.find((x) => x.LevelId === top?.Id) ?? c.Cells?.[0];
        const desc = (best?.Description?.Text ?? "").replace(/\s+/g, " ").trim();
        const pts = best?.Points ?? top?.Points;
        out.push(`- ${c.Name ?? "criterion"}${pts !== undefined && pts !== null ? ` (${pts} pts)` : ""}${desc ? `: ${desc}` : ""}`);
      }
    }
  }
  return out.join("\n").slice(0, 5000);
}
/** The assignments (dropbox folders) in a class, with instructions and rubric; an empty list if they can't be read. */
export const assignmentsFor = (portal: string, c: Course): Promise<DAssignment[]> => assignmentsOrFail(portal, c).catch(() => []);
/** The same, but a list that can't be read throws (ClassRefused when D2L said 401 or 403 for it). A 404 is a class
 *  with no dropbox: an empty list. */
export async function assignmentsOrFail(portal: string, c: Course): Promise<DAssignment[]> {
  const path = `/d2l/api/le/${LE}/${c.id}/dropbox/folders/`;
  const fs = await api<DFolder[]>(portal, path, true).catch((e: Error) => {
    if (e.message.startsWith("D2L said 404 ")) return [] as DFolder[];
    throw e instanceof SignInNeeded && refused.has(path) ? new ClassRefused(e.message) : e;
  });
  return (fs ?? [])
    .filter((f) => !f.IsHidden)
    .map((f) => ({
      id: f.Id,
      course: c,
      name: f.Name,
      due: f.DueDate ?? null,
      instructions: (f.CustomInstructions?.Text || strip(f.CustomInstructions?.Html ?? "")).replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000),
      rubric: rubricText(f.Assessment?.Rubrics),
      attachments: (f.Attachments ?? []).map((a) => ({ fileId: a.FileId, name: a.FileName, size: a.Size ?? 0 })),
    }));
}
/** Is the sign-in still good, after a class refused? Chrome's, else Milo's page if there is one: it opens no window and
 *  changes no state. No answer within `ms` is a no. */
export async function stillSignedIn(portal: string, ms: number): Promise<boolean> {
  const path = `/d2l/api/lp/${LP}/users/whoami`;
  const look = async () => {
    chromeOutUntil = 0; // (the refusal itself set it)
    if ((await chromeFetchOnce(portal, path))?.s === 200) return true;
    const w = opening ? await opening : page;
    if (!w || w.isDestroyed() || !/\/d2l\//.test(w.webContents.getURL())) return false;
    return (await pooled(FG, () => w.webContents.executeJavaScript(pageGetJs(path, `async (r) => r.status === 200 && /"Identifier"/.test(await r.text())`), true) as Promise<boolean>, ms)) === true;
  };
  return Promise.race([look().catch(() => false), sleep(Math.max(0, ms)).then(() => false)]);
}
/** The link to an assignment attachment (the prompt PDF / Word file). */
export const assignmentFileUrl = (portal: string, ou: number, folderId: number, fileId: number) => `${originOf(portal)}/d2l/api/le/${LE}/${ou}/dropbox/folders/${folderId}/attachments/${fileId}`;

/** Read-only GET of any D2L data address (Chrome's sign-in first, then Milo's). For classData.ts. */
export const d2lGet = <T>(portal: string, path: string) => api<T>(portal, path);
/** An extra a feature can do without (a class's announcements): its answer, or null. A 403, or a web page where
 *  JSON should be, means "not there" and nothing else: it never marks Chrome or Milo as signed out. */
export async function d2lOptional<T>(portal: string, path: string): Promise<T | null> {
  const url = /^https?:/.test(path) ? path : `${originOf(portal)}${path}`;
  type R = { s: number; t: string; b: string | null };
  try {
    let r: R | null = null;
    if (bridgeConnected() && Date.now() >= chromeOutUntil) r = await limited(() => ext<Raw>("d2l_fetch", { url, binary: false, maxBytes: 2e6, text: false }, 12000));
    else if (via === "milo") {
      const w = await d2lPage(portal);
      r = (await limited(() => w.webContents.executeJavaScript(pageGetJs(url, `async (r) => ({ s: r.status, t: r.headers.get("content-type") || "", b: await r.text() })`), true))) as R;
    }
    return r && r.s === 200 && r.t.includes("json") && r.b ? (JSON.parse(r.b) as T) : null;
  } catch {
    return null;
  }
}
/** How long one background status read waits for D2L before it counts as "status unknown". */
export const STATUS_MS = 12000;
/** A background status read (a class's dropbox folder list, "my submissions", discussion posts, quiz attempts): the
 *  data, or undefined = "status unknown". A 403, a web page where JSON should be, an error or no answer within `ms`
 *  is "status unknown" and nothing else: it never changes the sign-in state, never puts Chrome or Milo's page in the
 *  "signed out" box, never reopens Milo's page. It asks the sign-in that answered last (Chrome's, or Milo's page if
 *  it is already open), then the other one if it is known good. Read-only GET, under the request cap. */
export async function d2lStatus<T>(portal: string, path: string, ms = STATUS_MS, prio?: number): Promise<T | undefined> {
  const url = /^https?:/.test(path) ? path : `${origin || originOf(portal)}${path}`;
  type R = { s: number; t: string; b: string | null };
  const data = (r: R | null): T | undefined => {
    if (!r || r.s !== 200 || !r.t.includes("json") || !r.b) return undefined;
    try {
      return JSON.parse(r.b) as T;
    } catch {
      return undefined;
    }
  };
  // the whole read (its place in line included) never takes longer than `ms`
  const end = Date.now() + ms;
  const left = () => Math.max(0, end - Date.now());
  const inBg = async (start: () => Promise<R>): Promise<R | null> => {
    const r = await pooled(BG, () => start().catch(() => null), left(), prio).catch(() => null);
    return r === NO_ANSWER ? null : r;
  };
  const fromChrome = async () => {
    const now = Date.now();
    if (!bridgeConnected() || now < chromeOutUntil || now < chromeSlowUntil || !left()) return undefined;
    return data(await inBg(() => ext<Raw>("d2l_fetch", { url, binary: false, maxBytes: 2e6, text: false }, left())));
  };
  const fromMilo = async () => {
    const w = page && !page.isDestroyed() && /\/d2l\//.test(page.webContents.getURL()) ? page : null;
    if (!w || !left()) return undefined;
    const js = pageGetJs(url, `async (r) => ({ s: r.status, t: r.headers.get("content-type") || "", b: await r.text() })`);
    return data(await inBg(() => w.webContents.executeJavaScript(js, true) as Promise<R>));
  };
  const chromeGood = () => Date.now() - chromeOkAt < 10 * 60e3;
  if (via === "milo") return (await fromMilo()) ?? (chromeGood() ? await fromChrome() : undefined);
  return (await fromChrome()) ?? (await fromMilo());
}
let meCache: { portal: string; id: number } | null = null;
/** Who the student is in D2L, read once (as a status read: it never signs anyone out). Null if it can't be read. */
export async function myUserIdQuiet(portal: string, prio?: number): Promise<number | null> {
  if (meCache?.portal === portal) return meCache.id;
  const me = await d2lStatus<{ Identifier?: string }>(portal, `/d2l/api/lp/${LP}/users/whoami`, undefined, prio);
  const id = me?.Identifier ? Number(me.Identifier) : null;
  if (id) meCache = { portal, id };
  return id;
}
export const D2L_LE = LE;
export const d2lOrigin = (portal: string) => origin ?? originOf(portal);
export { strip as d2lStrip };
