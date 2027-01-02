// The clipboard answers with promises since Electron 44. What must hold: what the student had copied is read BEFORE Milo puts
// anything there, his words are there when he pastes, and the student's are back after, also when the paste goes wrong.
// The fake does what the real one does (checked on Electron 45.8.3): a write lands at once, a read answers a moment later with
// what is there BY THEN. So a read nobody waited for comes back with Milo's words, and the student's are gone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const h = vi.hoisted(() => ({ dir: "", clip: "" as string, items: [] as any[], did: [] as string[], pasted: [] as string[], pasteFails: false, refuse: false, handlers: new Map<string, (...a: any[]) => any>() }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-clip-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  const later = () => new Promise((r) => setTimeout(r, 5));
  return {
    ...stub,
    app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }),
    ipcMain: { handle: (ch: string, fn: (...a: any[]) => any) => h.handlers.set(ch, fn), on: () => {} },
    nativeImage: { createFromDataURL: (u: string) => ({ isEmpty: () => !u, toPNG: () => Buffer.from("png of " + u) }) },
    ClipboardItem: class { constructor(public data: Record<string, unknown>) {} },
    clipboard: {
      readText: async () => (await later(), h.did.push(`read ${h.clip}`), h.clip),
      writeText: async (t: string) => ((h.clip = t), h.did.push(`write ${t}`), void (await later())),
      write: async (items: any[]) => {
        await later();
        if (h.refuse) throw new Error("no clipboard");
        h.items = items;
      },
    },
  };
});
vi.mock("../src/main/native", () => ({ native: async () => null })); // (no fast helper: the paste way)
vi.mock("node:child_process", async () => ({
  ...((await vi.importActual("node:child_process")) as object),
  execFile: (_c: string, args: string[], a: unknown, b?: unknown) => {
    const cb = (typeof a === "function" ? a : b) as (e: Error | null, out: string, err: string) => void;
    if (args.join(" ").includes('keystroke "v"')) h.pasted.push(h.clip);
    setTimeout(() => (h.pasteFails ? cb(new Error("no"), "", "the app said no") : cb(null, "", "")), 1);
  },
}));

import { saveKeyFromClipboard } from "../src/main/appshell";
import { typeText } from "../src/main/hands";
import { registerKit } from "../src/main/kitipc";

const kit = { copies: "", fails: false };
registerKit({
  captureJpeg: async () => null,
  frontApp: async () => "Google Chrome",
  pressKeys: async () => {
    if (kit.fails) throw new Error("I need permission");
    if (kit.copies) h.clip = kit.copies;
  },
  setOverlayFocusable: (on: boolean) => void h.did.push(`focusable ${on}`),
  activeTab: async () => ({ url: "", title: "" }),
  windowTitle: async () => "",
  courses: async () => [],
} as any);
const call = (ch: string, ...a: unknown[]) => Promise.resolve(h.handlers.get(ch)!({ sender: { send: () => {} } }, ...a));

beforeEach(() => {
  Object.assign(h, { clip: "the student's own", items: [], did: [], pasted: [], pasteFails: false, refuse: false });
  Object.assign(kit, { copies: "", fails: false });
  fs.rmSync(path.join(h.dir, "pocket.json"), { force: true });
});

describe("pasting for the student", () => {
  it("his words are pasted and the student's clipboard is back after", async () => {
    await typeText("line one\nline two", true);
    expect(h.pasted).toEqual(["line one\nline two"]);
    expect(h.did).toEqual(["read the student's own", "write line one\nline two", "write the student's own"]);
    expect(h.clip).toBe("the student's own");
  });
  it("is back also when the paste goes wrong", async () => {
    h.pasteFails = true;
    await expect(typeText("milo's", true)).rejects.toThrow();
    expect(h.clip).toBe("the student's own");
  });
  it("two pastes in a row: each its own words", async () => {
    await typeText("one", true);
    await typeText("two", true);
    expect(h.pasted).toEqual(["one", "two"]);
    expect(h.clip).toBe("the student's own");
  });
});

describe("hold this", () => {
  it("holds what was selected, which stays copied", async () => {
    kit.copies = "picked words";
    const r = await call("kit:hold");
    expect(r.ok && r.item.text).toBe("picked words");
    expect(h.clip).toBe("picked words");
  });
  it("nothing selected: the clipboard is as it was", async () => {
    expect((await call("kit:hold")).ok).toBe(false);
    expect(h.clip).toBe("the student's own");
  });
  it("the keys don't work: the clipboard is as it was, and Milo can be typed to again", async () => {
    kit.fails = true;
    await expect(call("kit:hold")).rejects.toThrow();
    expect(h.clip).toBe("the student's own");
    expect(h.did.filter((d) => d.startsWith("focusable")).at(-1)).toBe("focusable true");
  });
});

describe("copying", () => {
  it("a chart is copied as a PNG, and it says so only when it is", async () => {
    expect(await call("kit:copy-image", "chart")).toBe(true);
    expect(Object.keys(h.items[0].data)).toEqual(["image/png"]);
    expect(await (h.items[0].data["image/png"] as Blob).text()).toBe("png of chart");
    expect(await call("kit:copy-image", "")).toBe(false);
    h.refuse = true;
    expect(await call("kit:copy-image", "chart")).toBe(false);
  });
  it("text is there when it says copied", async () => {
    expect(await call("kit:copy", "a\tb")).toBe(true);
    expect(h.clip).toBe("a\tb");
  });
  it("a key is saved from the clipboard, and doesn't stay on it", async () => {
    h.clip = "sk-ant-" + "x".repeat(24);
    expect(await saveKeyFromClipboard()).toContain("Saved your Anthropic");
    expect(h.clip).toBe("");
    h.clip = "just words";
    expect(await saveKeyFromClipboard()).toContain("not a key I recognize");
    expect(h.clip).toBe("just words");
  });
});

// `if (clipboard.readText())` and `String(x || clipboard.readText())` compile, and are always true or "[object Promise]".
describe("no clipboard call that nobody waits for", () => {
  const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(d, f.name)) : /\.tsx?$/.test(f.name) ? [path.join(d, f.name)] : []));
  const src = files("src").map((f) => ({ f, text: fs.readFileSync(f, "utf8") }));
  it("reads are awaited; writes are awaited or say `void`", () => {
    const bad: string[] = [];
    let n = 0;
    for (const { f, text } of src.filter((x) => x.f.includes(path.join("src", "main"))))
      for (const m of text.matchAll(/(\w+ )?\bclipboard\.(\w+)\(/g)) {
        n++;
        const ok = m[1] === "await " || (m[1] === "void " && /^write/.test(m[2]));
        if (!ok || !/^(?:read|write)(?:Text)?$/.test(m[2])) bad.push(`${f}: ${m[0]}`);
      }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(15);
  });
  it("a page never takes the clipboard from Electron", () => {
    const own = src.filter((x) => x.f.includes("renderer") || x.f.endsWith("preload.ts"));
    expect(own.filter((x) => /import[^;]*\bclipboard\b[^;]*from "electron"/.test(x.text)).map((x) => x.f)).toEqual([]);
  });
});
