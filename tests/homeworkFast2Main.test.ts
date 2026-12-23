// Round 2, R8 and R9 through the real handlers of main.ts (the mocks of tests/sweepFastMain.test.ts), and the app's side.
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handlers: new Map<string, any>(),
  listeners: new Map<string, any[]>(),
  logs: [] as unknown[][],
  plan: null as null | ((...a: any[]) => Promise<any>),
  /** the screen right now; `tag` says which page position it shows (it travels into the picture sent to the AI) */
  frame: null as null | (() => { w: number; h: number; d: Uint8Array; tag?: string }),
  cursor: { x: 790, y: 590 },
  onScroll: null as null | ((dy: number) => void),
  onClick: null as null | ((x: number, y: number) => void),
}));
vi.mock("../src/main/hands", async (orig) => ({
  ...(await orig<typeof import("../src/main/hands")>()),
  scrollAt: async (_x: number, _y: number, dy: number) => (h.onScroll?.(dy), true),
  pressKeys: async () => {},
  click: async (x: number, y: number) => void h.onClick?.(x, y),
  typeText: async () => {},
}));
vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  type Pic = { w: number; h: number; d: Uint8Array; tag?: string };
  const image = (p: Pic): any => ({
    isEmpty: () => false,
    getSize: () => ({ width: p.w, height: p.h }),
    resize: ({ width, height }: { width: number; height?: number }) => {
      const H = height ?? Math.round((p.h * width) / p.w);
      const d = new Uint8Array(width * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < width; x++) d[y * width + x] = p.d[Math.floor((y * p.h) / H) * p.w + Math.floor((x * p.w) / width)];
      return image({ w: width, h: H, d, tag: p.tag });
    },
    crop: (r: { x: number; y: number; width: number; height: number }) => {
      const d = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) d[y * r.width + x] = p.d[(y + r.y) * p.w + x + r.x];
      return image({ w: r.width, h: r.height, d, tag: p.tag });
    },
    toBitmap: () => {
      const b = Buffer.alloc(p.w * p.h * 4, 255);
      for (let i = 0; i < p.d.length; i++) b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = p.d[i];
      return b;
    },
    toJPEG: () => Buffer.from(p.tag ?? "jpeg"),
    toPNG: () => Buffer.from(p.tag ?? "png"),
  });
  const display = () => {
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    return { id: 1, bounds, workArea: bounds, scaleFactor: 1, size: { width: 800, height: 600 } };
  };
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "isPackaged" ? false : noop),
  });
  return {
    ...stub,
    app,
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: (c: string, f: unknown) => h.listeners.set(c, [...(h.listeners.get(c) ?? []), f]), once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    screen: { getPrimaryDisplay: display, getAllDisplays: () => [display()], getDisplayNearestPoint: display, getDisplayMatching: display, getCursorScreenPoint: () => ({ ...h.cursor }), on: () => {} },
    desktopCapturer: { getSources: async () => [{ display_id: "1", thumbnail: image(h.frame!()) }] },
    systemPreferences: { getMediaAccessStatus: () => "granted" },
  };
});
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<typeof import("../src/main/blackbox")>()), log: (...a: unknown[]) => void h.logs.push(a), saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));
vi.mock("../src/main/brain", async (orig) => {
  const real = await orig<typeof import("../src/main/brain")>();
  return { ...real, sweepPlan: (...a: Parameters<typeof real.sweepPlan>) => h.plan!(...a) };
});

import { makeDoc, maxScroll, PANE, viewer, type Doc } from "./fixtures/pixelPage";



const LIMIT = "You've hit today's limit. It resets at midnight.";
const call = (channel: string, ...args: unknown[]) => h.handlers.get(channel)!({}, ...args);
let doc: Doc, pos = 0, asked: string[] = [];
let ai: () => Promise<{ ok: false; text: string } | null>;
beforeEach(async () => {
  if (!h.handlers.has("milo:scroll-page")) {
    vi.useFakeTimers();
    await import("../src/main/main");
    vi.useRealTimers();
  }
  doc = makeDoc(2800);
  pos = 0;
  asked = [];
  ai = async () => null;
  h.frame = () => ({ ...viewer(doc, { scroll: pos, busy: 1 }), tag: `at:${pos}` });
  h.onScroll = (dy) => void (pos = Math.max(0, Math.min(maxScroll(doc), pos + Math.round(dy))));
  h.plan = async (b64: string) => {
    asked.push(Buffer.from(b64, "base64").toString());
    return (await ai()) ?? { ok: true, data: { more_below: true, questions: [] } };
  };
}, 60_000);

const first = (run: string) => call("milo:sweep-plan", [], "do it", "Jake", { run, show: true });
const step = async () => (await call("milo:sweep-step", "down", undefined, PANE)).look as number;
const read = (look: number) => call("milo:sweep-read", look, "do it", "Jake");

describe("main.ts", () => {
  it("R9: the limit is final: one AI call for that look, none for the next, the sentence comes back", async () => {
    await first("limit");
    const one = await step(), two = await step();
    ai = async () => ({ ok: false, text: LIMIT });
    const n = asked.length;
    const a = await read(one), b = await read(two);
    expect([a.ok, a.text, b.ok, b.text]).toEqual([false, LIMIT, false, LIMIT]);
    expect(asked.length - n).toBe(1);
  }, 30_000);
  it("R8: a second run begins: nothing of the first is sent any more", async () => {
    await first("one");
    const look = await step();
    ai = async () => ({ ok: false, text: "My brain service is having a hiccup. Try again in a moment." });
    const old = asked.length;
    let got: { ok: boolean } | undefined;
    void read(look).then((x: { ok: boolean }) => (got = x));
    await new Promise((r) => setTimeout(r, 100));
    expect(asked.length).toBe(old + 1);
    const slow = new Promise<null>((r) => setTimeout(() => r(null), 2000));
    ai = () => slow;
    const next = first("two"); // (its first read takes 2 s)
    await next;
    expect(asked.length, "the old picture was not sent again").toBe(old + 2);
    expect(got?.ok, "the old read is answered").toBe(false);
  }, 30_000);
  it("Z3/Z5: the AI request can be cancelled, and Stop or the run's end cancels it", async () => {
    let signal: AbortSignal | undefined;
    const answer = h.plan!;
    for (const [run, how] of [["end", "milo:sweep-drop"], ["stop", "milo:task-stop"]] as const) {
      h.plan = answer;
      await first(run);
      const look = await step();
      h.plan = async (...a: any[]) => ((signal = a[5]?.signal), new Promise<never>(() => {}));
      void read(look);
      await new Promise((r) => setTimeout(r, 200));
      expect(signal, "sweepPlan gets a signal in its options").toBeInstanceOf(AbortSignal);
      expect(signal!.aborted).toBe(false);
      for (const f of h.listeners.get(how)!) f({});
      expect(signal!.aborted, how).toBe(true);
      signal = undefined;
    }
  }, 30_000);
});
