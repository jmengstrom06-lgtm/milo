// Stands in for src/main/bridge.ts (Milo's link to his Chrome extension) during `npm run eval:student`
// (swapped in by evals/student/vite.config.ts). The "Chrome" is the fake student's Playwright browser,
// signed in to the fake D2L, and every page-side action runs the extension's own code (extensionFns.ts).
// So Milo's real web helper (webagent.ts) runs unchanged, and anything it clicks or posts lands on the fake D2L,
// which records it. D2L data: by default this "Chrome" isn't signed in to the fake school, so Milo reads through
// his own hidden D2L page (fakeElectron.ts); STUDENT_D2L_VIA=chrome reads through Chrome's sign-in instead.
import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { callExpr, extractFunction } from "./extensionFns";

const EXT = fs.readFileSync(path.join(__dirname, "..", "..", "extension", "background.js"), "utf8");
const FN = Object.fromEntries(["snapshotPage", "clickEl", "typeEl", "focusEl"].map((n) => [n, extractFunction(EXT, n)]));

type Attached = { context: BrowserContext; origin: string };
let at: Attached | null = null;
/** Where Milo reads D2L data: his own hidden page (default, like tests/fakeD2L.test.ts) or the student's Chrome. */
export const d2lVia = () => (process.env.STUDENT_D2L_VIA === "chrome" ? "chrome" : "milo");
let active: Page | null = null;
const ids = new Map<Page, number>();
let nextId = 1;
/** What the bridge was asked to do, for the transcript. */
export const bridgeLog: string[] = [];

function idOf(p: Page) {
  if (!ids.has(p)) ids.set(p, nextId++);
  return ids.get(p)!;
}
/** Point the bridge at the student's browser (null = Chrome "not connected"). */
export function attachBrowser(a: Attached | null, page?: Page) {
  at = a;
  active = page ?? null;
  ids.clear();
  bridgeLog.length = 0;
  if (page) idOf(page);
}
export const activePage = () => active;

function pages(): Page[] {
  return at ? at.context.pages().filter((p) => !p.isClosed()) : [];
}
function tabFor(args: Record<string, unknown>): Page {
  const want = Number(args.tabId);
  const p = (want && pages().find((x) => idOf(x) === want)) || (active && !active.isClosed() ? active : pages()[0]);
  if (!p) throw new Error("No tab open");
  return p;
}
const settle = (p: Page, ms = 8000) => p.waitForLoadState("load", { timeout: ms }).catch(() => {}).then(() => p.waitForTimeout(350));

// ---- the same surface as src/main/bridge.ts ----
export const EXTENSION_IDS: string[] = [];
export function registerNativeHost(_helperPath: string | null) {}
export const onExtensionConnected = (_fn: () => void) => {};
export const bridgeConnected = () => !!at && pages().length > 0;
export function startBridge(_extensionDir: string, _port = 47321) {}
export function stopBridge() {}
export const extensionTooOld = () => false;

export async function call<T = any>(cmd: string, args: Record<string, unknown> = {}, _timeoutMs = 10000): Promise<T> {
  if (!at) throw new Error("Chrome not connected");
  bridgeLog.push(`${cmd}${args.url ? ` ${String(args.url).replace(at.origin, "")}` : args.id ? ` [${args.id}]` : ""}`);
  return (await run(cmd, args)) as T;
}

async function run(cmd: string, args: Record<string, unknown>): Promise<unknown> {
  const a = at!;
  switch (cmd) {
    case "status":
      return { version: "fake", d2l: true };
    case "d2l_fetch": {
      // like the extension: only D2L's own addresses, only GET (and here only the fake D2L)
      const u = new URL(String(args.url || ""));
      if (u.origin !== a.origin || !/^\/(d2l|content)\//.test(u.pathname)) throw new Error("Only D2L pages");
      if (d2lVia() !== "chrome") return { s: 403, t: "text/html", b: "", url: `${a.origin}/d2l/login` }; // Chrome signed out of this school
      const r = await a.context.request.get(u.href, { headers: { Accept: args.binary || args.text ? "*/*" : "application/json" }, maxRedirects: 5, failOnStatusCode: false });
      const type = r.headers()["content-type"] || "";
      if (!args.binary) return { s: r.status(), t: type, b: (await r.text()).slice(0, 4e6), url: r.url() };
      if (!r.ok()) return { s: r.status(), t: type, b: null, url: r.url() };
      const buf = await r.body();
      if (buf.length > Number(args.maxBytes || 12e6)) return { s: 413, t: type, b: null, url: r.url() };
      return { s: r.status(), t: type, b: buf.toString("base64"), url: r.url() };
    }
    case "tabs":
      return Promise.all(pages().map(async (p) => ({ id: idOf(p), title: await p.title().catch(() => ""), url: p.url(), active: p === active })));
    case "active": {
      const p = tabFor({});
      return { id: idOf(p), title: await p.title().catch(() => ""), url: p.url(), windowId: 1 };
    }
    case "snapshot": {
      const p = tabFor(args);
      if (!/^https?:|^file:/.test(p.url())) return { url: p.url(), title: await p.title().catch(() => ""), restricted: true, elements: [], text: "" };
      const snap = (await p.evaluate(callExpr(FN.snapshotPage, [Number(args.max) || 220]))) as Record<string, unknown>;
      return { tabId: idOf(p), ...snap };
    }
    case "click": {
      const p = tabFor(args);
      const r = (await p.evaluate(callExpr(FN.clickEl, [String(args.id)]))) as { ok: boolean; error?: string; navigates?: boolean };
      if (!r?.ok) throw new Error(r?.error || "click failed");
      if (r.navigates) await settle(p, 6000);
      else await p.waitForTimeout(350);
      return r;
    }
    case "type": {
      const p = tabFor(args);
      const r = (await p.evaluate(callExpr(FN.typeEl, [String(args.id), String(args.text ?? ""), !!args.clear]))) as { ok: boolean; error?: string };
      if (!r?.ok) throw new Error(r?.error || "type failed");
      return r;
    }
    case "focus":
      return tabFor(args).evaluate(callExpr(FN.focusEl, [String(args.id)]));
    case "navigate": {
      const p = tabFor(args);
      await p.goto(String(args.url), { waitUntil: "load", timeout: 15000 }).catch(() => {});
      await settle(p);
      active = p;
      return { ok: true };
    }
    case "new_tab": {
      const p = await a.context.newPage();
      active = p;
      if (args.url) {
        await p.goto(String(args.url), { waitUntil: "load", timeout: 15000 }).catch(() => {});
        await settle(p);
      }
      return { ok: true, tabId: idOf(p) };
    }
    case "switch_tab": {
      const p = pages().find((x) => idOf(x) === Number(args.tabId));
      if (!p) throw new Error("No such tab");
      active = p;
      await p.bringToFront().catch(() => {});
      return { ok: true };
    }
    case "back": {
      const p = tabFor(args);
      await p.goBack({ timeout: 5000 }).catch(() => {});
      await settle(p, 5000);
      return { ok: true };
    }
    case "scroll": {
      const p = tabFor(args);
      return p.evaluate((dir) => {
        const h = window.innerHeight * 0.8;
        window.scrollBy({ top: dir === "up" ? -h : dir === "top" ? -1e9 : dir === "bottom" ? 1e9 : h, behavior: "instant" as ScrollBehavior });
        return { ok: true, y: Math.round(window.scrollY) };
      }, String(args.direction || "down"));
    }
    case "focus_window":
      return { ok: true };
    default:
      throw new Error(`Unknown command ${cmd}`);
  }
}
