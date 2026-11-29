// Jake, Nov 28: Milo started, asked D2L before Chrome's extension had connected (it connected 50ms later),
// fell back to his own expired sign-in and told Home "signed out". Home never updated after he signed in.
import { describe, it, expect, vi } from "vitest";

const env = { chrome: false, chromeSignedIn: true };
class FakeWin {
  destroyed = false;
  webContents = {
    setAudioMuted: () => {},
    loadURL: async () => {},
    getURL: () => "https://tcu.okta.com/app/texaschristianuniversityprod_bright", // Milo's own sign-in: expired
    getTitle: () => "Sign In",
    isLoading: () => false,
    executeJavaScript: async () => 0,
  };
  loadURL = async () => {};
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.destroyed = true;
  }
}
vi.mock("electron", () => ({ BrowserWindow: FakeWin, app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({ cookies: { flushStore: async () => {} } }) } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => env.chrome,
  call: async (_cmd: string, a: { url: string }) =>
    env.chromeSignedIn ? { s: 200, t: "application/json", b: /whoami/.test(a.url) ? JSON.stringify({ Identifier: "77" }) : JSON.stringify({ Items: [] }) } : { s: 403, t: "text/html", b: "<html>", url: "https://tcu.okta.com/" },
}));

describe("signed in or not: one answer, told to everyone, and it fixes itself", () => {
  it("Chrome connecting a moment late doesn't turn into 'signed out'", async () => {
    const d2l = await import("../src/main/d2l");
    const states: string[] = [];
    d2l.onD2lState((s) => states.push(s));
    env.chrome = false;
    setTimeout(() => (env.chrome = true), 300); // the extension wakes up while Milo's own sign-in is being tried
    const r = await d2l.d2lCheck("https://tcu.brightspace.com/d2l/home");
    expect(r.ok).toBe(true);
    expect(states).toEqual(["ok"]);
  }, 30000);
  it("signed out, then the student signs in: Milo notices by himself", async () => {
    const d2l = await import("../src/main/d2l");
    const states: string[] = [];
    d2l.onD2lState((s) => states.push(s));
    env.chrome = true;
    env.chromeSignedIn = false;
    const r = await d2l.d2lCheck("https://tcu.brightspace.com/d2l/home");
    expect(r.signin).toBe(true);
    expect(d2l.currentD2lState()).toBe("signin");
    env.chromeSignedIn = true; // they sign in to D2L in Chrome
    await new Promise((ok) => setTimeout(ok, 5000));
    expect(d2l.currentD2lState()).toBe("ok");
    expect(states).toEqual(["signin", "ok"]);
  }, 30000);
});
