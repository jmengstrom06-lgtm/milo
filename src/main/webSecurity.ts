// Web pages inside Milo (research pages, the school sign-in, the hidden D2L page) get nothing they don't need:
// no camera, mic, location, notifications, devices, downloads or outside apps, no Milo internals, and only
// plain web addresses. Milo's own windows get the mic and copy-to-clipboard, and only for Milo's own pages.
// The decisions are plain functions (tested in tests/webSecurity.test.ts); the bottom half wires them in.

import { app, session as electronSession, type Session, type WebContents, type WebPreferences } from "electron";
import fs from "node:fs";
import path from "node:path";
import { log as bb } from "./blackbox";
import { SCHOOL_PARTITION, WEB_PARTITION, WEBVIEW_PARTITIONS } from "./partitions";

/** app = Milo's own windows; school = the school sign-in; web = research pages (and any unknown session). */
export type SessionKind = "app" | "school" | "web";

const DEV_ORIGIN = "http://127.0.0.1:5173";

/** Milo's own page: the bundled UI (file:), or the dev server while developing. */
export function isAppUrl(url: string | null | undefined, dev: boolean): boolean {
  if (!url) return false;
  if (url.startsWith("file:")) return true;
  if (!dev) return false;
  try {
    return new URL(url).origin === DEV_ORIGIN;
  } catch {
    return false;
  }
}

/** A permission prompt (camera, mic, location, notifications...). Web sessions: always no. */
export function allowPermissionRequest(kind: SessionKind, permission: string, ctx: { url?: string | null; mediaTypes?: string[]; dev: boolean }): boolean {
  if (kind !== "app" || !isAppUrl(ctx.url, ctx.dev)) return false;
  if (permission === "media") return (ctx.mediaTypes ?? []).every((t) => t === "audio"); // the mic, never the camera
  return permission === "clipboard-sanitized-write"; // the Copy buttons
}

/** A quiet permission check (a page asking "may I?" without prompting). Same rules. */
export function allowPermissionCheck(kind: SessionKind, permission: string, ctx: { origin?: string | null; mediaType?: string; dev: boolean }): boolean {
  if (kind !== "app" || !isAppUrl(ctx.origin, ctx.dev)) return false;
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
  ses.setPermissionCheckHandler((_wc, permission, origin, details) =>
    allowPermissionCheck(kind, permission, { origin, mediaType: (details as { mediaType?: string } | undefined)?.mediaType, dev: dev() })
  );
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
  tidySchoolSession();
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
  if (!isWebview && kind === "app") return; // Milo's own windows set their own rules
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebview && opensInBrowser(url)) openInBrowser(url);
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

/** Once: drop what the old shared jar kept from research browsing (caches, service workers). The school
 *  sign-in's cookies stay, so nobody has to sign in again. */
function tidySchoolSession() {
  let flag: string;
  try {
    flag = path.join(app.getPath("userData"), "school-session-tidied");
    if (fs.existsSync(flag)) return;
  } catch {
    return;
  }
  const ses = electronSession.fromPartition(SCHOOL_PARTITION);
  void Promise.all([ses.clearCache(), ses.clearStorageData({ storages: ["serviceworkers", "cachestorage", "shadercache"] })])
    .then(() => {
      fs.writeFileSync(flag, new Date().toISOString());
      bb("security", "school_session_tidied", {});
    })
    .catch((e: Error) => bb("security", "school_session_tidy_failed", { error: e.message.slice(0, 80) }));
}
