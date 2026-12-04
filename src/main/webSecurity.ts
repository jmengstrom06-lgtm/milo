// Web pages inside Milo (research pages, the school sign-in, the hidden D2L page) get nothing they don't need:
// no camera, mic, location, notifications, devices, downloads or outside apps, no Milo internals, and only
// plain web addresses. Milo's own windows get the mic and copy-to-clipboard, and only for Milo's own pages.
// The decisions are plain functions (tested in tests/webSecurity.test.ts); the bottom half wires them in.

import { app, session as electronSession, type Session, type WebContents, type WebPreferences } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { log as bb } from "./blackbox";
import { SCHOOL_HOSTS, SCHOOL_PARTITION, WEB_PARTITION, WEBVIEW_PARTITIONS } from "./partitions";

/** app = Milo's own windows; school = the school sign-in; web = research pages (and any unknown session). */
export type SessionKind = "app" | "school" | "web";

const DEV_ORIGIN = "http://127.0.0.1:5173";
/** Milo's bundled page (the overlay and Home base load this file; dist/main -> dist/renderer). */
export const APP_INDEX = path.resolve(__dirname, "../renderer/index.html");

/** Milo's own page: his bundled index.html (any #view), or the dev server while developing. */
export function isAppUrl(url: string | null | undefined, dev: boolean, index = APP_INDEX): boolean {
  if (!url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "file:") {
    try {
      return path.resolve(fileURLToPath(u)) === path.resolve(index);
    } catch {
      return false;
    }
  }
  return dev && u.origin === DEV_ORIGIN;
}

/** A permission prompt (camera, mic, location, notifications...). Web sessions: always no. */
export function allowPermissionRequest(kind: SessionKind, permission: string, ctx: { url?: string | null; mediaTypes?: string[]; dev: boolean }): boolean {
  if (kind !== "app" || !isAppUrl(ctx.url, ctx.dev)) return false;
  if (permission === "media") return (ctx.mediaTypes ?? []).every((t) => t === "audio"); // the mic, never the camera
  return permission === "clipboard-sanitized-write"; // the Copy buttons
}

/** A quiet permission check (a page asking "may I?" without prompting). Same rules. */
export function allowPermissionCheck(kind: SessionKind, permission: string, ctx: { url?: string | null; mediaType?: string; dev: boolean }): boolean {
  if (kind !== "app" || !isAppUrl(ctx.url, ctx.dev)) return false;
  if (permission === "media") return ctx.mediaType !== "video";
  return permission === "clipboard-sanitized-write";
}

/** Where a web page may go. Main frame: http(s) or a blank page only. Inner frames may also use the
 *  page-made kinds (about:srcdoc, data:, blob:). Never file:, javascript: or an app's own scheme. */
export function allowedNavigation(url: string, isMainFrame = true): boolean {
  let p: string;
  try {
    p = new URL(url).protocol;
  } catch {
    return false;
  }
  if (p === "https:" || p === "http:") return true;
  if (isMainFrame) return url === "about:blank";
  return p === "about:" || p === "data:" || p === "blob:";
}

/** A new window from a web page: never inside Milo. Plain web links may open in the student's browser. */
export const opensInBrowser = (url: string) => /^https?:\/\//i.test(url);

/** A research page may send the student to their browser only right after they clicked or typed in it,
 *  and at most once every 3 seconds (so a page can't flood the browser with tabs). */
export const GESTURE_MS = 2000;
export const OPEN_EVERY_MS = 3000;
export const mayOpenInBrowser = (t: { now: number; lastGesture: number; lastOpen: number }) =>
  t.now - t.lastGesture <= GESTURE_MS && t.now - t.lastOpen >= OPEN_EVERY_MS;
const GESTURES = new Set(["mouseDown", "mouseUp", "keyDown", "rawKeyDown", "char", "gestureTap", "touchStart"]);

/** Where Milo's own window may go: only his own page. A web address opens in the browser instead. */
export function appNavigation(url: string, dev: boolean): "stay" | "browser" | "block" {
  if (isAppUrl(url, dev)) return "stay";
  return opensInBrowser(url) ? "browser" : "block";
}

/** A <webview> about to attach: lock its settings and say whether it may load at all.
 *  Only Milo's own windows may embed one, only in the two known partitions, only for a web address. */
export function vetWebview(embedder: SessionKind, prefs: Record<string, unknown>, params: Record<string, string | undefined>): boolean {
  delete prefs.preload;
  delete prefs.preloadURL;
  prefs.nodeIntegration = false;
  prefs.nodeIntegrationInSubFrames = false;
  prefs.nodeIntegrationInWorker = false;
  prefs.contextIsolation = true;
  prefs.sandbox = true;
  prefs.webSecurity = true;
  prefs.allowRunningInsecureContent = false;
  prefs.experimentalFeatures = false;
  prefs.webviewTag = false;
  delete params.preload;
  if (embedder !== "app") return false;
  const partition = params.partition ?? (typeof prefs.partition === "string" ? prefs.partition : undefined);
  if (!partition || !WEBVIEW_PARTITIONS.includes(partition)) return false;
  const src = params.src ?? "";
  return src === "" || allowedNavigation(src, true);
}

// ---------- wiring ----------

const dev = () => process.env.MILO_DEV === "1";
const kinds = new WeakMap<Session, SessionKind>();

/** Which kind a session is. Anything Milo didn't set up counts as "web" (everything denied). */
export function sessionKind(ses: Session): SessionKind {
  const known = kinds.get(ses);
  if (known) return known;
  if (ses === electronSession.defaultSession) return "app";
  if (ses === electronSession.fromPartition(SCHOOL_PARTITION)) return "school";
  return "web";
}

/** Set a session's permission and download rules. Safe to call more than once. */
export function hardenSession(ses: Session, kind: SessionKind) {
  if (kinds.has(ses)) return;
  kinds.set(ses, kind);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const d = details as { requestingUrl?: string; mediaTypes?: string[] } | undefined;
    const ok = allowPermissionRequest(kind, permission, { url: d?.requestingUrl ?? wc?.getURL(), mediaTypes: d?.mediaTypes, dev: dev() });
    if (!ok) bb("security", "permission_denied", { kind, permission });
    cb(ok);
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    const d = details as { mediaType?: string; requestingUrl?: string } | undefined;
    return allowPermissionCheck(kind, permission, { url: d?.requestingUrl ?? wc?.getURL() ?? origin, mediaType: d?.mediaType, dev: dev() });
  });
  ses.setDevicePermissionHandler(() => false); // USB, HID, serial, Bluetooth: never
  if (kind !== "app") {
    ses.on("will-download", (e) => {
      e.preventDefault();
      bb("security", "download_blocked", { kind });
    });
  }
}

/** Every session Milo uses, set before any window opens. */
export function installWebSecurity() {
  hardenSession(electronSession.defaultSession, "app");
  hardenSession(electronSession.fromPartition(SCHOOL_PARTITION), "school");
  hardenSession(electronSession.fromPartition(WEB_PARTITION), "web");
}

/** Rules for every page Milo creates. `openInBrowser` opens a plain link in the student's own browser. */
export function guardContents(contents: WebContents, openInBrowser: (url: string) => void) {
  const kind = sessionKind(contents.session);
  hardenSession(contents.session, kind); // a session nobody set up yet gets the deny-all rules
  contents.on("will-attach-webview", (ev, prefs: WebPreferences, params: Record<string, string>) => {
    if (!vetWebview(kind, prefs as Record<string, unknown>, params)) {
      ev.preventDefault();
      bb("security", "webview_blocked", { kind });
    }
  });
  const isWebview = contents.getType() === "webview";
  if (!isWebview && kind === "app") {
    // Milo's own windows (overlay, Home base): they only ever show his own page.
    const stay = (e: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
      if (!e.isMainFrame) return; // his own frames are his business; the page itself never leaves
      const where = appNavigation(e.url, dev());
      if (where === "stay") return;
      e.preventDefault();
      if (where === "browser") openInBrowser(e.url);
      bb("security", "app_navigation_blocked", { to: where, scheme: e.url.split(":")[0].slice(0, 20) });
    };
    contents.on("will-frame-navigate", stay);
    contents.on("will-redirect", stay);
    return;
  }
  let lastGesture = 0;
  let lastOpen = 0;
  contents.on("input-event", (_e, input) => {
    if (GESTURES.has(input.type)) lastGesture = Date.now();
  });
  contents.setWindowOpenHandler(({ url }) => {
    const now = Date.now();
    if (isWebview && opensInBrowser(url) && mayOpenInBrowser({ now, lastGesture, lastOpen })) {
      lastOpen = now;
      openInBrowser(url);
    } else bb("security", "popup_blocked", { kind });
    return { action: "deny" };
  });
  const guard = (e: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
    if (allowedNavigation(e.url, e.isMainFrame)) return;
    e.preventDefault();
    bb("security", "navigation_blocked", { kind, scheme: e.url.split(":")[0].slice(0, 20) });
  };
  contents.on("will-frame-navigate", guard);
  contents.on("will-redirect", guard);
}

type CookieLike = { domain?: string; name: string; path?: string; secure?: boolean };
const hostOf = (domain: string) => domain.replace(/^\./, "").toLowerCase();
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** The school's own domain from its LMS address: "d2l.tcu.edu" -> "tcu.edu", "x.ac.uk" style kept whole. */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  const sld = parts[parts.length - 2];
  const twoLevel = parts[parts.length - 1].length === 2 && /^(ac|edu|co|com|org|net|gov|sch)$/.test(sld);
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

/** Sign-in services schools use (and the parent domains their sign-in cookies are set on). */
export const SSO_DOMAINS = ["okta.com", "oktapreview.com", "okta-emea.com", "duosecurity.com", "duo.com", "microsoftonline.com", "login.live.com", "live.com", "microsoft.com", "accounts.google.com", "google.com"];
/** Sign-in pages a school runs on its own domain (idp.tcu.edu, shibboleth.x.edu, sso..., login...). */
const SIGNIN_LABEL = /^(idp|idp\d|shib|shibboleth|sso|adfs|sts|cas|login|logon|signin|auth|mfa|federation|fs)$/;

/** Does this cookie or storage host belong to the school sign-in? When unsure: yes (a leftover research
 *  cookie is low risk; signing a student out by surprise is worse). */
export function keepsSignIn(rawHost: string, lmsHost: string | null): boolean {
  const host = hostOf(rawHost);
  if (!host) return true;
  if (SCHOOL_HOSTS.test(host)) return true;
  if (SSO_DOMAINS.some((d) => under(host, d))) return true;
  if (/\.edu$|\.edu\.[a-z]{2}$|\.ac\.[a-z]{2}$/.test(host)) return true; // any school's own site
  if (host.split(".").some((l) => SIGNIN_LABEL.test(l))) return true;
  if (lmsHost) {
    const lms = lmsHost.toLowerCase();
    if (under(lms, host) || under(host, lms)) return true; // the LMS host, its subdomains, its parent cookie domain
    if (under(host, registrableDomain(lms))) return true; // the school's domain (tcu.edu)
  }
  return false;
}

/** What the one-time tidy-up does: only cookies that clearly aren't the school sign-in go, and page storage
 *  is cleared only for those same research sites. School and sign-in cookies are never touched. */
export function planSchoolTidy(cookies: CookieLike[], lmsUrl: string | null = null): { remove: { url: string; name: string }[]; clearOrigins: string[] } {
  let lms: string | null = null;
  try {
    lms = lmsUrl ? new URL(/^https?:\/\//.test(lmsUrl) ? lmsUrl : `https://${lmsUrl}`).hostname : null;
  } catch {
    lms = null;
  }
  const remove: { url: string; name: string }[] = [];
  const clear = new Set<string>();
  for (const c of cookies) {
    const host = hostOf(c.domain ?? "");
    if (keepsSignIn(host, lms)) continue;
    remove.push({ url: `${c.secure ? "https" : "http"}://${host}${c.path ?? "/"}`, name: c.name });
    for (const h of [host, `www.${host}`]) for (const scheme of ["https", "http"]) clear.add(`${scheme}://${h}`);
  }
  return { remove, clearOrigins: [...clear].sort() };
}

/** Bump to run the tidy-up again on every Mac. */
export const TIDY_VERSION = "2";

/** Once per TIDY_VERSION: drop what the old shared jar kept from research browsing. `lmsUrl` is the
 *  student's D2L address (from Milo's settings), so its cookies and the school's domain are kept. */
export function tidySchoolSession(lmsUrl: string | null) {
  let flag: string;
  try {
    flag = path.join(app.getPath("userData"), "school-session-tidied");
    if (fs.existsSync(flag) && fs.readFileSync(flag, "utf8").trim() === TIDY_VERSION) return;
  } catch {
    return;
  }
  const ses = electronSession.fromPartition(SCHOOL_PARTITION);
  void (async () => {
    const plan = planSchoolTidy(await ses.cookies.get({}), lmsUrl);
    for (const c of plan.remove) await ses.cookies.remove(c.url, c.name).catch(() => {});
    await ses.clearData({ dataTypes: ["serviceWorkers", "cache"] }); // no sign-in lives in these
    if (plan.clearOrigins.length) await ses.clearData({ dataTypes: ["localStorage", "indexedDB", "fileSystems", "webSQL"], origins: plan.clearOrigins });
    await ses.cookies.flushStore().catch(() => {});
    fs.writeFileSync(flag, TIDY_VERSION);
    bb("security", "school_session_tidied", { cookies: plan.remove.length, lms: !!lmsUrl });
  })().catch((e: Error) => bb("security", "school_session_tidy_failed", { error: e.message.slice(0, 80) }));
}
