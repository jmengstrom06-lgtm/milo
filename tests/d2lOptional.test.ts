// An optional D2L read (a class's announcements) that comes back 403 or as a web page must not mark the student
// as signed out in the middle of building a study guide.
import { describe, it, expect, vi } from "vitest";

const calls: string[] = [];
class FakeWin {
  webContents = { setAudioMuted: () => {}, loadURL: async () => {}, getURL: () => "https://tcu.okta.com/login", getTitle: () => "Sign In", isLoading: () => false, executeJavaScript: async () => 0 };
  loadURL = async () => {};
  isDestroyed = () => false;
  destroy() {}
}
vi.mock("electron", () => ({ BrowserWindow: FakeWin, app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({ cookies: { flushStore: async () => {} } }) } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => true,
  call: async (_cmd: string, a: { url: string }) => {
    calls.push(a.url);
    if (/\/news\//.test(a.url)) return /forbidden/.test(a.url) ? { s: 403, t: "application/json", b: "{}" } : { s: 200, t: "text/html", b: "<html>Not available</html>", url: a.url };
    return { s: 200, t: "application/json", b: JSON.stringify(/whoami/.test(a.url) ? { Identifier: "77" } : { Modules: [] }) };
  },
}));

const PORTAL = "https://tcu.brightspace.com/d2l/home";
describe("d2lOptional", () => {
  it("a web page or a 403 is 'nothing there': no sign-out, and Chrome is still used for the next call", async () => {
    const d2l = await import("../src/main/d2l");
    const states: string[] = [];
    d2l.onD2lState((s) => states.push(s));
    expect(await d2l.d2lOptional(PORTAL, "/d2l/api/le/1.67/111111/news/")).toBeNull();
    expect(await d2l.d2lOptional(PORTAL, "/d2l/api/le/1.67/111111/news/?forbidden")).toBeNull();
    expect(states).toEqual([]);
    // the very next read still goes through Chrome and works (it was not put in the 15s "signed out" penalty box)
    calls.length = 0;
    expect(await d2l.d2lGet<{ Modules: unknown[] }>(PORTAL, "/d2l/api/le/1.67/111111/content/toc")).toEqual({ Modules: [] });
    expect(calls).toHaveLength(1);
    expect(states).toEqual(["ok"]);
    expect(d2l.currentD2lState()).toBe("ok");
  }, 30000);
  it("and it returns the answer when there is one", async () => {
    const d2l = await import("../src/main/d2l");
    expect(await d2l.d2lOptional<{ Modules: unknown[] }>(PORTAL, "/d2l/api/le/1.67/111111/content/toc")).toEqual({ Modules: [] });
  });
});
