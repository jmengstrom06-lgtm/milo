import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { SCHOOL_PARTITION, WEB_PARTITION, WEBVIEW_PARTITIONS } from "../src/main/partitions";
import {
  allowedNavigation,
  APP_INDEX,
  appNavigation,
  mayOpenInBrowser,
  planSchoolTidy,
  allowPermissionCheck,
  allowPermissionRequest,
  guardContents,
  hardenSession,
  isAppUrl,
  opensInBrowser,
  vetWebview,
  type SessionKind,
} from "../src/main/webSecurity";

const APP = pathToFileURL(APP_INDEX).href;
const ALL = ["media", "geolocation", "notifications", "midi", "midiSysex", "clipboard-read", "clipboard-sanitized-write", "display-capture", "fullscreen", "pointerLock", "keyboardLock", "openExternal", "idle-detection", "storage-access", "top-level-storage-access", "window-management", "fileSystem", "mediaKeySystem", "speaker-selection", "usb", "hid", "serial", "unknown"];

describe("partitions", () => {
  it("research pages and the school sign-in never share a jar", () => {
    expect(WEB_PARTITION).not.toBe(SCHOOL_PARTITION);
    expect(WEB_PARTITION.startsWith("persist:")).toBe(false); // research: memory only, nothing kept
    expect(SCHOOL_PARTITION).toBe("persist:milo-research"); // unchanged, so signed-in students stay signed in
    expect([...WEBVIEW_PARTITIONS].sort()).toEqual([SCHOOL_PARTITION, WEB_PARTITION].sort());
  });
  it("each page uses the right jar", () => {
    const research = fs.readFileSync("src/renderer/ResearchPanel.tsx", "utf8");
    const brief = fs.readFileSync("src/renderer/Brief.tsx", "utf8");
    const d2l = fs.readFileSync("src/main/d2l.ts", "utf8");
    expect(research).toMatch(/partition=\{WEB_PARTITION\}/);
    expect(research).not.toMatch(/SCHOOL_PARTITION|persist:/);
    expect(brief.match(/partition=\{SCHOOL_PARTITION\}/g)?.length).toBe(2);
    expect(d2l).toMatch(/const PARTITION = SCHOOL_PARTITION;/);
    // no page anywhere names a partition by hand
    for (const f of fs.readdirSync("src/renderer", { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(f)) continue;
      expect(fs.readFileSync(`src/renderer/${f}`, "utf8"), f).not.toMatch(/partition="/);
    }
  });
});

describe("permissions", () => {
  it("web pages (research and school) get nothing", () => {
    for (const kind of ["web", "school"] as SessionKind[])
      for (const p of ALL) {
        expect(allowPermissionRequest(kind, p, { url: "https://example.com/", mediaTypes: ["audio"], dev: true }), `${kind} ${p}`).toBe(false);
        expect(allowPermissionRequest(kind, p, { url: APP, mediaTypes: ["audio"], dev: true }), `${kind} ${p} app url`).toBe(false);
        expect(allowPermissionCheck(kind, p, { url: "https://example.com/", mediaType: "audio", dev: true }), `${kind} ${p} check`).toBe(false);
      }
  });
  it("Milo's own pages get the mic and copy, nothing else", () => {
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["audio"], dev: false })).toBe(true);
    expect(allowPermissionRequest("app", "clipboard-sanitized-write", { url: APP, dev: false })).toBe(true);
    expect(allowPermissionCheck("app", "media", { url: `${APP}#home`, mediaType: "audio", dev: false })).toBe(true);
    for (const p of ALL.filter((x) => x !== "media" && x !== "clipboard-sanitized-write")) {
      expect(allowPermissionRequest("app", p, { url: APP, dev: false }), p).toBe(false);
      expect(allowPermissionCheck("app", p, { url: APP, dev: false }), p).toBe(false);
    }
  });
  it("never the camera, even for Milo", () => {
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["audio", "video"], dev: false })).toBe(false);
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["video"], dev: false })).toBe(false);
    expect(allowPermissionCheck("app", "media", { url: APP, mediaType: "video", dev: false })).toBe(false);
  });
  it("a web page in Milo's own session gets nothing", () => {
    expect(allowPermissionRequest("app", "media", { url: "https://evil.example/", mediaTypes: ["audio"], dev: true })).toBe(false);
    expect(allowPermissionRequest("app", "media", { url: undefined, mediaTypes: ["audio"], dev: true })).toBe(false);
    expect(allowPermissionCheck("app", "media", { url: "", dev: true })).toBe(false);
  });
  it("only Milo's own bundled page counts as Milo (any view), not any file", () => {
    expect(APP_INDEX.endsWith(path.join("renderer", "index.html"))).toBe(true);
    expect(isAppUrl(APP, false)).toBe(true);
    expect(isAppUrl(`${APP}#home`, false)).toBe(true);
    expect(isAppUrl(`${APP}?x=1`, false)).toBe(true);
    expect(isAppUrl("file:///", false)).toBe(false);
    expect(isAppUrl("file:///etc/passwd", false)).toBe(false);
    expect(isAppUrl("file:///tmp/index.html", true)).toBe(false);
    expect(isAppUrl(pathToFileURL(`${APP_INDEX}.evil.html`).href, false)).toBe(false);
    expect(isAppUrl(APP.replace("index.html", "other.html"), false)).toBe(false);
    expect(allowPermissionCheck("app", "media", { url: "file:///", mediaType: "audio", dev: false })).toBe(false);
    expect(allowPermissionRequest("app", "media", { url: "file:///Users/x/Downloads/page.html", mediaTypes: ["audio"], dev: false })).toBe(false);
  });
  it("the dev server counts as Milo only in dev", () => {
    expect(isAppUrl("http://127.0.0.1:5173/#home", true)).toBe(true);
    expect(isAppUrl("http://127.0.0.1:5173/#home", false)).toBe(false);
    expect(isAppUrl("http://127.0.0.1:5174/", true)).toBe(false);
    expect(isAppUrl("https://127.0.0.1:5173/", true)).toBe(false);
  });
});

describe("navigation", () => {
  it("main frame: web addresses and a blank page only", () => {
    expect(allowedNavigation("https://tcu.brightspace.com/d2l/home")).toBe(true);
    expect(allowedNavigation("http://example.com/")).toBe(true);
    expect(allowedNavigation("about:blank")).toBe(true);
    for (const u of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "blob:https://x/1", "zoommtg://x", "com-okta-authenticator:/x", "chrome://settings", "about:srcdoc", "x-apple.systempreferences:", "not a url", ""])
      expect(allowedNavigation(u), u).toBe(false);
  });
  it("inner frames may also use page-made kinds, never files or apps", () => {
    for (const u of ["about:srcdoc", "data:text/html,hi", "blob:https://x/1", "https://duo.example/frame"]) expect(allowedNavigation(u, false), u).toBe(true);
    for (const u of ["file:///etc/passwd", "javascript:alert(1)", "zoommtg://x", "chrome://gpu"]) expect(allowedNavigation(u, false), u).toBe(false);
  });
  it("only plain web links open in the browser", () => {
    expect(opensInBrowser("https://example.com")).toBe(true);
    for (const u of ["file:///x", "javascript:1", "mailto:a@b.c", "zoommtg://x"]) expect(opensInBrowser(u), u).toBe(false);
  });
});

describe("webview attach", () => {
  const fresh = () => ({ preload: "/x/preload.js", preloadURL: "file:///x", nodeIntegration: true, nodeIntegrationInSubFrames: true, contextIsolation: false, sandbox: false, webSecurity: false, allowRunningInsecureContent: true, webviewTag: true } as Record<string, unknown>);
  it("always locks the settings, even when allowed", () => {
    const prefs = fresh();
    const params: Record<string, string | undefined> = { src: "https://example.com", partition: WEB_PARTITION, preload: "file:///x" };
    expect(vetWebview("app", prefs, params)).toBe(true);
    expect(prefs).toMatchObject({ nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false });
    expect(prefs.preload).toBeUndefined();
    expect(prefs.preloadURL).toBeUndefined();
    expect(params.preload).toBeUndefined();
  });
  it("only the two known partitions", () => {
    expect(vetWebview("app", fresh(), { src: "https://x.com", partition: SCHOOL_PARTITION })).toBe(true);
    expect(vetWebview("app", fresh(), { src: "https://x.com" })).toBe(false); // would be Milo's own session
    expect(vetWebview("app", fresh(), { src: "https://x.com", partition: "" })).toBe(false);
    expect(vetWebview("app", fresh(), { src: "https://x.com", partition: "persist:other" })).toBe(false);
  });
  it("only a web address, and only inside Milo's own windows", () => {
    expect(vetWebview("app", fresh(), { src: "file:///etc/passwd", partition: WEB_PARTITION })).toBe(false);
    expect(vetWebview("app", fresh(), { src: "javascript:1", partition: WEB_PARTITION })).toBe(false);
    expect(vetWebview("web", fresh(), { src: "https://x.com", partition: WEB_PARTITION })).toBe(false);
    expect(vetWebview("school", fresh(), { src: "https://x.com", partition: SCHOOL_PARTITION })).toBe(false);
  });
});

// A stand-in session / page that records what Milo sets on it.
function fakeSession() {
  const h: Record<string, any> = {};
  return {
    h,
    setPermissionRequestHandler: (f: unknown) => (h.request = f),
    setPermissionCheckHandler: (f: unknown) => (h.check = f),
    setDevicePermissionHandler: (f: unknown) => (h.device = f),
    on: (ev: string, f: unknown) => (h[ev] = f),
  };
}
function fakeContents(ses: unknown, type: string) {
  const h: Record<string, any> = {};
  return { h, session: ses, getType: () => type, getURL: () => "", on: (ev: string, f: unknown) => (h[ev] = f), setWindowOpenHandler: (f: unknown) => (h.open = f) };
}
const click = (c: { h: Record<string, any> }) => c.h["input-event"]({}, { type: "mouseDown" });
function nav(c: { h: Record<string, any> }, ev: string, url: string, isMainFrame = true) {
  const e = { url, isMainFrame, preventDefault: vi.fn() };
  c.h[ev](e);
  return e.preventDefault.mock.calls.length > 0;
}
const ask = (s: ReturnType<typeof fakeSession>, permission: string, details: object) =>
  new Promise<boolean>((r) => s.h.request({ getURL: () => "" }, permission, r, details));

describe("Milo's own windows", () => {
  it("stay on his page; web addresses go to the browser; anything else is blocked", () => {
    expect(appNavigation(`${APP}#home`, false)).toBe("stay");
    expect(appNavigation("http://127.0.0.1:5173/#home", true)).toBe("stay");
    expect(appNavigation("http://127.0.0.1:5173/#home", false)).toBe("browser");
    expect(appNavigation("https://evil.example/", false)).toBe("browser");
    for (const u of ["file:///etc/passwd", "file:///Users/x/Downloads/a.html", "javascript:1", "zoommtg://x", "data:text/html,x", "about:blank"]) expect(appNavigation(u, false), u).toBe("block");
  });
});

describe("research popups", () => {
  it("only right after a click or key, at most once every 3 seconds", () => {
    expect(mayOpenInBrowser({ now: 10_000, lastGesture: 9_500, lastOpen: 0 })).toBe(true);
    expect(mayOpenInBrowser({ now: 10_000, lastGesture: 0, lastOpen: 0 })).toBe(false); // no gesture
    expect(mayOpenInBrowser({ now: 10_000, lastGesture: 7_000, lastOpen: 0 })).toBe(false); // gesture too old
    expect(mayOpenInBrowser({ now: 10_000, lastGesture: 9_900, lastOpen: 8_000 })).toBe(false); // too soon
    expect(mayOpenInBrowser({ now: 11_000, lastGesture: 10_900, lastOpen: 8_000 })).toBe(true);
  });
});

describe("one-time tidy of the school jar", () => {
  it("removes every non-school cookie, never a school one, and keeps storage only for school hosts", () => {
    const plan = planSchoolTidy([
      { domain: "tcu.brightspace.com", name: "d2lSessionVal", path: "/", secure: true },
      { domain: ".okta.com", name: "sid", path: "/", secure: true },
      { domain: "login.microsoftonline.com", name: "ESTSAUTH", path: "/", secure: true },
      { domain: ".duosecurity.com", name: "remember", path: "/frame", secure: true },
      { domain: ".nytimes.com", name: "nyt-a", path: "/", secure: true },
      { domain: "example.org", name: "pref", path: "/a", secure: false },
      { domain: "", name: "junk" },
    ]);
    expect(plan.remove).toEqual([
      { url: "https://nytimes.com/", name: "nyt-a" },
      { url: "http://example.org/a", name: "pref" },
    ]);
    expect(plan.keepOrigins).toEqual(["https://duosecurity.com", "https://login.microsoftonline.com", "https://okta.com", "https://tcu.brightspace.com"]);
    for (const r of plan.remove) expect(r.url).not.toMatch(/brightspace|okta|microsoftonline|duo/);
  });
  it("uses the same school hosts as keep-me-signed-in", () => {
    const d2l = fs.readFileSync("src/main/d2l.ts", "utf8");
    expect(d2l).toMatch(/const SCHOOL = SCHOOL_HOSTS;/);
    const ws = fs.readFileSync("src/main/webSecurity.ts", "utf8");
    expect(ws).toMatch(/SCHOOL_HOSTS\.test\(host\)/);
    expect(ws).toMatch(/TIDY_VERSION/);
  });
});

describe("wiring", () => {
  it("a web session denies every prompt, check, device and download", async () => {
    const s = fakeSession();
    hardenSession(s as never, "web");
    for (const p of ALL) expect(await ask(s, p, { requestingUrl: "https://x.com/", mediaTypes: ["audio"] }), p).toBe(false);
    for (const p of ALL) expect(s.h.check(null, p, "https://x.com", {}), p).toBe(false);
    expect(s.h.device({ deviceType: "usb" })).toBe(false);
    const e = { preventDefault: vi.fn() };
    s.h["will-download"](e, {});
    expect(e.preventDefault).toHaveBeenCalled();
  });
  it("Milo's session lets his own page use the mic and keeps downloads (Share saves a picture)", async () => {
    const s = fakeSession();
    hardenSession(s as never, "app");
    expect(await ask(s, "media", { requestingUrl: APP, mediaTypes: ["audio"] })).toBe(true);
    expect(await ask(s, "geolocation", { requestingUrl: APP })).toBe(false);
    expect(await ask(s, "media", { requestingUrl: "https://x.com/", mediaTypes: ["audio"] })).toBe(false);
    expect(s.h.device({})).toBe(false);
    expect(s.h["will-download"]).toBeUndefined();
  });
  it("a page in a session nobody set up gets the deny-all rules", async () => {
    const s = fakeSession();
    const c = fakeContents(s, "window");
    guardContents(c as never, () => {});
    expect(await ask(s, "media", { requestingUrl: APP, mediaTypes: ["audio"] })).toBe(false);
    expect(c.h.open({ url: "https://x.com" })).toEqual({ action: "deny" });
  });
  it("a webview: popups go to the browser only after a click, once per 3 seconds; bad navigation is stopped", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(100_000);
      const s = fakeSession();
      hardenSession(s as never, "web");
      const c = fakeContents(s, "webview");
      const opened: string[] = [];
      guardContents(c as never, (u) => opened.push(u));
      expect(c.h.open({ url: "https://example.com/nogesture" })).toEqual({ action: "deny" }); // no click yet
      c.h["input-event"]({}, { type: "mouseMove" }); // moving isn't a click
      expect(c.h.open({ url: "https://example.com/move" })).toEqual({ action: "deny" });
      click(c);
      expect(c.h.open({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
      expect(c.h.open({ url: "zoommtg://x" })).toEqual({ action: "deny" });
      expect(c.h.open({ url: "https://example.com/a" })).toEqual({ action: "deny" });
      click(c);
      expect(c.h.open({ url: "https://example.com/flood" })).toEqual({ action: "deny" }); // too soon
      vi.setSystemTime(103_500);
      expect(c.h.open({ url: "https://example.com/stale" })).toEqual({ action: "deny" }); // click too old
      click(c);
      c.h.open({ url: "https://example.com/b" });
      expect(opened).toEqual(["https://example.com/a", "https://example.com/b"]);
    } finally {
      vi.useRealTimers();
    }
    const s2 = fakeSession();
    hardenSession(s2 as never, "web");
    const c2 = fakeContents(s2, "webview");
    guardContents(c2 as never, () => {});
    for (const ev of ["will-frame-navigate", "will-redirect"]) {
      expect(nav(c2, ev, "file:///etc/passwd"), ev).toBe(true);
      expect(nav(c2, ev, "javascript:alert(1)"), ev).toBe(true);
      expect(nav(c2, ev, "https://example.com"), ev).toBe(false);
    }
  });
  it("Milo's own window never leaves his page", () => {
    const s = fakeSession();
    hardenSession(s as never, "app");
    const c = fakeContents(s, "window");
    const opened: string[] = [];
    guardContents(c as never, (u) => opened.push(u));
    for (const ev of ["will-frame-navigate", "will-redirect"]) {
      expect(nav(c, ev, `${APP}#home`), ev).toBe(false);
      expect(nav(c, ev, "https://evil.example/x"), ev).toBe(true);
      expect(nav(c, ev, "file:///Users/x/Downloads/a.html"), ev).toBe(true);
      expect(nav(c, ev, "zoommtg://x"), ev).toBe(true);
      expect(nav(c, ev, "https://inner.example/frame", false), ev).toBe(false); // his own inner frames: untouched
    }
    expect(opened).toEqual(["https://evil.example/x", "https://evil.example/x"]);
  });
  it("Milo's own window: webviews are vetted, his own popup rules stay", () => {
    const s = fakeSession();
    hardenSession(s as never, "app");
    const c = fakeContents(s, "window");
    guardContents(c as never, () => {});
    expect(c.h.open).toBeUndefined();
    const ev = { preventDefault: vi.fn() };
    c.h["will-attach-webview"](ev, { nodeIntegration: true }, { src: "https://x.com", partition: "persist:other" });
    expect(ev.preventDefault).toHaveBeenCalled();
    const ok = { preventDefault: vi.fn() };
    const prefs: Record<string, unknown> = { nodeIntegration: true, preload: "/p.js" };
    c.h["will-attach-webview"](ok, prefs, { src: "https://x.com", partition: WEB_PARTITION });
    expect(ok.preventDefault).not.toHaveBeenCalled();
    expect(prefs).toMatchObject({ nodeIntegration: false, sandbox: true, contextIsolation: true });
    expect(prefs.preload).toBeUndefined();
  });
});
