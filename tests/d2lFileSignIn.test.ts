// S2.md "Fixes after review round 2", point 4: a download that was sent on to a sign-in page did not come. Milo's own
// D2L page runs the real download script here, against a made-up fetch; no network.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ answer: null as any }));
vi.mock("electron", () => {
  class FakeWin {
    webContents = {
      setAudioMuted: () => {},
      getURL: () => "https://school.example.invalid/d2l/home",
      getTitle: () => "Homepage",
      isLoading: () => false,
      executeJavaScript: async (js: string) => {
        if (!js.includes("btoa")) return 200; // the "who am I" check
        const fetch = async () => ({ ok: true, body: null, arrayBuffer: async () => new TextEncoder().encode(h.answer.body).buffer, redirected: h.answer.redirected, url: h.answer.url });
        return new Function("fetch", `return ${js}`)(fetch);
      },
    };
    loadURL = async () => {};
    isDestroyed = () => false;
    destroy = () => {};
  }
  return { BrowserWindow: FakeWin, app: { getPath: () => "/tmp", on: () => {} }, session: { fromPartition: () => ({ cookies: { flushStore: async () => {} } }) } };
});
vi.mock("../src/main/bridge", () => ({ bridgeConnected: () => false, call: async () => null }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

import { fileBase64, sentToSignIn } from "../src/main/d2l";

const PORTAL = "https://school.example.invalid/d2l/home";
const FILE = "/content/enforced/1111/Lesson 3.pdf";
const get = async (answer: { redirected: boolean; url: string }, asked = FILE) => {
  h.answer = { body: "<p>made up</p>", ...answer };
  return fileBase64(PORTAL, asked);
};
const SIGN_INS = [
  "https://school.example.invalid/d2l/login?target=x",
  "https://made-up.okta.example.invalid/app/x",
  "https://id.example.invalid/sso/start",
  "https://id.example.invalid/saml2/idp",
  "https://login.microsoftonline.example.invalid/x",
];

describe("Milo's own page: a download sent on to sign in", () => {
  it.each(SIGN_INS)("did not come: %s", async (url) => {
    expect(await get({ redirected: true, url })).toBeNull();
  }, 20000);

  it("comes when it was not sent on, or was sent on to the file", async () => {
    const want = Buffer.from("<p>made up</p>").toString("base64");
    expect(await get({ redirected: false, url: `https://school.example.invalid${FILE}` })).toBe(want);
    expect(await get({ redirected: true, url: "https://files.example.invalid/store/Lesson%203.pdf" })).toBe(want);
    expect(await get({ redirected: true, url: "https://files.example.invalid/store/Association.html" })).toBe(want);
  }, 20000);

  it("the rule itself", () => {
    const asked = `https://school.example.invalid${FILE}`;
    for (const url of SIGN_INS) expect(sentToSignIn(url, asked), url).toBe(true);
    expect(sentToSignIn(undefined, asked)).toBe(false);
    expect(sentToSignIn(asked, asked)).toBe(false);
    const help = "https://school.example.invalid/content/Login%20help.pdf";
    expect(sentToSignIn(help, help)).toBe(false);
  });
});
