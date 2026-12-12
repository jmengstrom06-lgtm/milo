// W3 (deadlines): a cold "what's due" must not leave the student in silence. Today every cold D2L read first waits
// up to 5 s for Chrome's extension (d2l.ts bridgeReady / waitForChrome), so the radar's re-check behind "what's due
// this week" takes about 6.5 s with nothing said. The bar: a cold read with no answer from the extension finishes
// within 3 s, with the data from Milo's own D2L page (the fallback) or an honest "can't reach D2L right now".
//
// Real timers (this is about wall-clock time), the spring fake D2L, Milo's real d2l.ts and classData.ts.
// A spoken/shown "checking" line within 1 s is NOT tested here: dueRead exposes no progress callback (readClasses
// does) and askRadar's "Checking D2L..." bubble lives in App.tsx. See the W3 report.
import { describe, it, expect, vi, afterEach } from "vitest";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { springSeed, springTruth } from "../evals/fakeD2L/seedSpring";

// ---------- the hidden D2L page, played without Electron (as in tests/fakeD2L.test.ts) ----------
const jar = vi.hoisted(() => ({ cookie: "", base: "" }));
vi.mock("electron", async (importOriginal) => {
  const stub = await importOriginal<Record<string, unknown>>();
  class FakeWin {
    destroyed = false;
    url = "";
    webContents = {
      setAudioMuted: () => {},
      getURL: () => this.url,
      getTitle: () => "Homepage",
      isLoading: () => false,
      executeJavaScript: async (js: string) => {
        const here = this.url || jar.base;
        const pageFetch = (input: string, init: RequestInit = {}) => {
          const headers = new Headers(init.headers);
          if (jar.cookie) headers.set("cookie", jar.cookie);
          return fetch(new URL(String(input), here), { ...init, headers, redirect: "follow" });
        };
        const run = new Function("fetch", "location", "localStorage", "btoa", `return (${js});`);
        return run(pageFetch, { host: new URL(here).host }, { getItem: () => "fake-xsrf" }, btoa);
      },
    };
    async loadURL(url: string) {
      let at = url;
      for (let i = 0; i < 5; i++) {
        const r = await fetch(at, { redirect: "manual", headers: jar.cookie ? { cookie: jar.cookie } : {} });
        const to = r.headers.get("location");
        await r.arrayBuffer();
        if (r.status < 300 || r.status >= 400 || !to) break;
        at = new URL(to, at).href;
      }
      this.url = at;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { ...stub, BrowserWindow: FakeWin };
});
// Chrome's extension, scripted per test: not there at all, or connected but never answering (its own timeout).
const chrome = vi.hoisted(() => ({ connected: false, dead: false, pending: [] as { t: ReturnType<typeof setTimeout>; rej: (e: Error) => void }[] }));
vi.mock("../src/main/bridge", () => ({
  bridgeConnected: () => chrome.connected && !chrome.dead,
  call: (_cmd: string, _args: unknown, timeoutMs = 10000) =>
    new Promise((_ok, rej) => {
      if (chrome.dead) return rej(new Error("extension gone"));
      const t = setTimeout(() => rej(new Error("extension timed out")), timeoutMs);
      chrome.pending.push({ t, rej });
    }),
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

const NOW = new Date("2027-02-22T18:00:00Z"); // Monday noon in Fort Worth
const BAR_MS = 3000;
const open: FakeD2L[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
});

type Outcome = { ok: true; items: { title: string }[]; ms: number } | { ok: false; error: string; ms: number };
/** A cold dueRead (fresh Milo, nothing cached), raced against the bar. Afterwards the extension "goes away" so any
 *  read still running finishes quickly before the fake D2L is closed. */
async function coldRead(): Promise<Outcome | null> {
  vi.resetModules();
  const d2l = await startFakeD2L({ seed: springSeed, now: NOW });
  open.push(d2l);
  jar.base = d2l.url;
  jar.cookie = await fakeLogin(d2l.url, "jordan.example");
  const CD = await import("../src/main/classData");
  const t0 = performance.now();
  const run: Promise<Outcome> = CD.dueRead(`${d2l.url}/d2l/home`, NOW.getTime()).then(
    (r) => ({ ok: true as const, items: r.items, ms: performance.now() - t0 }),
    (e: Error) => ({ ok: false as const, error: String(e?.message ?? e), ms: performance.now() - t0 })
  );
  const got = await Promise.race([run, new Promise<null>((ok) => setTimeout(() => ok(null), BAR_MS))]);
  chrome.dead = true;
  for (const p of chrome.pending.splice(0)) (clearTimeout(p.t), p.rej(new Error("extension gone")));
  await run; // let the slow path finish against the still-open fake
  return got;
}
function expectAnswer(got: Outcome | null) {
  expect(got, `no answer within ${BAR_MS} ms of a cold "what's due" (today: ~6.5 s waiting for Chrome's extension)`).not.toBeNull();
  if (got!.ok) {
    const names = got!.items.map((x) => x.title);
    for (const t of springTruth.dueThisWeek) expect(names, "the fallback read has the real list").toContain(t);
  } else expect(got!.error, "an honest 'can't reach D2L right now'").toMatch(/(can'?t|couldn'?t|cannot) reach D2L/i);
}

describe("W3 cold read: an answer within 3 s even when Chrome's extension doesn't answer", () => {
  it("extension not connected: finishes within 3 s (Milo's own D2L page, or an honest 'can't reach D2L')", async () => {
    chrome.connected = false;
    chrome.dead = false;
    expectAnswer(await coldRead());
  }, 30000);

  it("extension connected but never answering: finishes within 3 s", async () => {
    chrome.connected = true;
    chrome.dead = false;
    expectAnswer(await coldRead());
  }, 60000);
});
