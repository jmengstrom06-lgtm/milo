import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { SCHOOL_PARTITION, WEB_PARTITION, WEBVIEW_PARTITIONS } from "../src/main/partitions";
import {
  allowedNavigation,
  allowPermissionCheck,
  allowPermissionRequest,
  guardContents,
  hardenSession,
  isAppUrl,
  opensInBrowser,
  vetWebview,
  type SessionKind,
} from "../src/main/webSecurity";

const APP = "file:///Applications/Milo.app/Contents/Resources/app.asar/dist/renderer/index.html";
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
        expect(allowPermissionCheck(kind, p, { origin: "https://example.com", mediaType: "audio", dev: true }), `${kind} ${p} check`).toBe(false);
      }
  });
  it("Milo's own pages get the mic and copy, nothing else", () => {
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["audio"], dev: false })).toBe(true);
    expect(allowPermissionRequest("app", "clipboard-sanitized-write", { url: APP, dev: false })).toBe(true);
    expect(allowPermissionCheck("app", "media", { origin: "file:///", mediaType: "audio", dev: false })).toBe(true);
    for (const p of ALL.filter((x) => x !== "media" && x !== "clipboard-sanitized-write")) {
      expect(allowPermissionRequest("app", p, { url: APP, dev: false }), p).toBe(false);
      expect(allowPermissionCheck("app", p, { origin: "file:///", dev: false }), p).toBe(false);
    }
  });
  it("never the camera, even for Milo", () => {
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["audio", "video"], dev: false })).toBe(false);
    expect(allowPermissionRequest("app", "media", { url: APP, mediaTypes: ["video"], dev: false })).toBe(false);
    expect(allowPermissionCheck("app", "media", { origin: "file:///", mediaType: "video", dev: false })).toBe(false);
  });
  it("a web page in Milo's own session gets nothing", () => {
    expect(allowPermissionRequest("app", "media", { url: "https://evil.example/", mediaTypes: ["audio"], dev: true })).toBe(false);
    expect(allowPermissionRequest("app", "media", { url: undefined, mediaTypes: ["audio"], dev: true })).toBe(false);
    expect(allowPermissionCheck("app", "media", { origin: "", dev: true })).toBe(false);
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
const ask = (s: ReturnType<typeof fakeSession>, permission: string, details: object) =>
  new Promise<boolean>((r) => s.h.request({ getURL: () => "" }, permission, r, details));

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
  it("a webview: popups go to the browser (web links only), bad navigation is stopped", () => {
    const s = fakeSession();
    hardenSession(s as never, "web");
    const c = fakeContents(s, "webview");
    const opened: string[] = [];
    guardContents(c as never, (u) => opened.push(u));
    expect(c.h.open({ url: "https://example.com/a" })).toEqual({ action: "deny" });
    expect(c.h.open({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    expect(c.h.open({ url: "zoommtg://x" })).toEqual({ action: "deny" });
    expect(opened).toEqual(["https://example.com/a"]);
    for (const ev of ["will-frame-navigate", "will-redirect"]) {
      const bad = { url: "file:///etc/passwd", isMainFrame: true, preventDefault: vi.fn() };
      c.h[ev](bad);
      expect(bad.preventDefault, ev).toHaveBeenCalled();
      const good = { url: "https://example.com", isMainFrame: true, preventDefault: vi.fn() };
      c.h[ev](good);
      expect(good.preventDefault, ev).not.toHaveBeenCalled();
    }
  });
  it("Milo's own window: webviews are vetted, no popup or navigation rules forced on it", () => {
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
