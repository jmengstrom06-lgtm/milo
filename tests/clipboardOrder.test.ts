// The clipboard answers with promises since Electron 44. What must hold: what the student had copied is read BEFORE Milo puts
// anything there, his words are there when he pastes, and the student's are back after, also when the paste goes wrong.
// The fake does what the real one does (checked on Electron 45.8.3): a write lands at once, a read answers a moment later with
// what is there BY THEN. So a read nobody waited for comes back with Milo's words, and the student's are gone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const h = vi.hoisted(() => ({
  /** What is on the clipboard, by format. `clip` is its plain text; setting it is a copy of plain text. */
  board: {} as Record<string, unknown>,
  get clip(): string { return String(this.board["text/plain"] ?? ""); },
  set clip(t: string) { this.board = t ? { "text/plain": t } : {}; },
  hang: 0, /* so many pastes never answer */ writeMs: [] as number[], /* how long each write takes, then 5 ms */ unreadable: [] as string[], unwritable: [] as string[], readFails: false,
  dir: "", items: [] as any[], did: [] as string[], pasted: [] as string[], pasteFails: false, refuse: false, handlers: new Map<string, (...a: any[]) => any>(),
}));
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
      clear: () => void ((h.board = {}), h.did.push("clear")),
      // (as the real one: what a read gave is fetched at getType, from what is there by then; an item it can't write writes nothing)
      read: async () => {
        await later();
        if (h.readFails) throw new Error("no clipboard");
        h.did.push(`read ${h.clip}`);
        const getType = async (t: string) => {
          await later();
          if (h.unreadable.includes(t) || !(t in h.board)) throw new Error(`no ${t}`);
          const v = h.board[t];
          return typeof v === "string" || v instanceof Blob ? new Blob([v]) : v;
        };
        return [{ types: Object.keys(h.board), getType }];
      },
      write: async (items: any[]) => {
        await new Promise((r) => setTimeout(r, h.writeMs.shift() ?? 5));
        if (h.refuse || Object.keys(items[0].data).some((t) => h.unwritable.includes(t))) throw new Error("no clipboard");
        h.items = items;
        const got: Record<string, unknown> = {};
        for (const [t, v] of Object.entries(items[0].data)) got[t] = v instanceof Blob ? await v.text() : v;
        h.board = got;
        h.did.push(`write ${h.clip}`);
      },
    },
  };
});
vi.mock("../src/main/native", () => ({ native: async () => null })); // (no fast helper: the paste way)
vi.mock("node:child_process", async () => ({
  ...((await vi.importActual("node:child_process")) as object),
  execFile: (_c: string, args: string[], a: unknown, b?: unknown) => {
    const cb = (typeof a === "function" ? a : b) as (e: Error | null, out: string, err: string) => void;
    if (args.join(" ").includes('keystroke "v"')) (h.pasted.push(h.clip), h.did.push(`paste ${h.clip}`));
    if (h.hang && h.hang--) return;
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
  Object.assign(h, { clip: "the student's own", items: [], did: [], pasted: [], pasteFails: false, hang: 0, writeMs: [], refuse: false, unreadable: [], unwritable: [], readFails: false });
  Object.assign(kit, { copies: "", fails: false });
  fs.rmSync(path.join(h.dir, "pocket.json"), { force: true });
});

describe("pasting for the student", () => {
  it("his words are pasted and the student's clipboard is back after", async () => {
    await typeText("line one\nline two", true);
    expect(h.pasted).toEqual(["line one\nline two"]);
    expect(h.did).toEqual(["read the student's own", "write line one\nline two", "paste line one\nline two", "write the student's own"]);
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

describe("the student's clipboard comes back whole", () => {
  const RICH = { "text/plain": "bold", "text/html": "<b>bold</b>", "text/rtf": "{\\rtf1 bold}", 'electron application/osclipboard;format="com.apple.notes.x"': "raw", "electron application/bookmark": { title: "TCU", url: "https://tcu.edu/" } };
  it("formatted text", async () => {
    h.board = { ...RICH };
    await typeText("milo's", true);
    expect(h.pasted).toEqual(["milo's"]);
    expect(h.board).toEqual(RICH);
  });
  it("a screenshot, after a paste and after a hold with nothing selected", async () => {
    h.board = { "image/png": "png bytes" };
    await typeText("milo's", true);
    expect(h.board).toEqual({ "image/png": "png bytes" });
    expect((await call("kit:hold")).ok).toBe(false);
    expect(h.board).toEqual({ "image/png": "png bytes" });
  });
  it("empty stays empty", async () => {
    h.board = {};
    await typeText("milo's", true);
    await call("kit:hold");
    expect(h.board).toEqual({});
  });
  it("one format can't be read: the rest comes back", async () => {
    h.board = { ...RICH };
    h.unreadable = ["text/rtf"];
    await typeText("milo's", true);
    const { "text/rtf": _gone, ...rest } = RICH;
    expect(h.board).toEqual(rest);
  });
  it("one format can't be written: the rest comes back", async () => {
    h.board = { ...RICH };
    h.unwritable = ["text/html"];
    await typeText("milo's", true);
    const { "text/html": _gone, ...rest } = RICH;
    expect(h.board).toEqual(rest);
  });
  it("only the plain text can be had: that comes back", async () => {
    h.readFails = true;
    await typeText("milo's", true);
    expect(h.clip).toBe("the student's own");
  });
  it("the same picture in other wrappings, and the browser's own bookkeeping, are not copied twice", async () => {
    const os = (n: string) => `electron application/osclipboard;format="${n}"`;
    h.board = { "image/png": "p", "web application/x": "w", [os("public.tiff")]: "huge", [os("org.w3.web-custom-format.map")]: "m", "electron application/findtext": "f" };
    await typeText("milo's", true);
    expect(h.board).toEqual({ "image/png": "p", "web application/x": "w" });
  });
});

describe("one at a time", () => {
  it("two pastes at once: each its own words, and the student's clipboard is what comes back", async () => {
    h.board = { "image/png": "png bytes" };
    await Promise.all([typeText("one", true), typeText("two", true)]);
    expect(h.pasted).toEqual(["one", "two"]);
    expect(h.board).toEqual({ "image/png": "png bytes" });
  });
  it("a paste and a hold at once: what is held is the student's, never the paste", async () => {
    const [, r] = await Promise.all([typeText("milo's", true), call("kit:hold")]);
    expect([r.ok, h.pasted, h.clip]).toEqual([false, ["milo's"], "the student's own"]);
    kit.copies = "picked words";
    const [q] = await Promise.all([call("kit:hold"), typeText("milo's", true)]);
    expect([q.item.text, h.clip]).toEqual(["picked words", "picked words"]);
  });
  it("one that goes wrong doesn't stop the next", async () => {
    h.pasteFails = true;
    const bad = typeText("one", true), good = typeText("two", true);
    await expect(bad).rejects.toThrow();
    h.pasteFails = false;
    await good;
    expect(h.clip).toBe("the student's own");
  });
  it("one that hangs gives up its turn: the student's clipboard is back, then the next pastes", async () => {
    vi.useFakeTimers();
    try {
      h.hang = 1;
      const stuck = typeText("one", true).then(() => "done", (e) => String(e.message)), next = typeText("two", true).then(() => "done");
      await vi.advanceTimersByTimeAsync(19_000);
      expect(h.pasted).toEqual(["one"]);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await stuck).toContain("took too long");
      expect(await next).toBe("done");
      expect(h.pasted).toEqual(["one", "two"]);
      expect(h.clip).toBe("the student's own");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("putting it back takes too long", () => {
  // many formats, one of which can't be written: they go back one more at a time
  const MANY = Object.fromEntries([["text/plain", "theirs"], ["text/html", "<b>theirs</b>"], ...Array.from({ length: 14 }, (_, i) => [`web application/f${i}`, `${i}`])]);
  const two = async () => {
    vi.useFakeTimers();
    try {
      h.board = { ...MANY };
      h.unwritable = ["text/html"];
      const both = Promise.all([typeText("one", true), typeText("two", true)]);
      await vi.advanceTimersByTimeAsync(30_000);
      await both;
    } finally {
      vi.useRealTimers();
    }
    expect(h.pasted).toEqual(["one", "two"]);
    return h.did.slice(h.did.indexOf("write two"));
  };
  it("every write is slow: it stops in time with what worked so far, and the next paste is left alone", async () => {
    h.writeMs = Array(16).fill(563); // (the ninth would land right between the next paste's words and its keys)
    const after = await two();
    expect(after.slice(0, 2)).toEqual(["write two", "paste two"]);
    expect(after.filter((d) => d === "write theirs").length).toBe(after.length - 2); // (only its own putting back)
    expect(h.did.indexOf("write theirs")).toBeLessThan(h.did.indexOf("write two"));
    expect(h.clip).toBe("theirs");
  });
  it("one write hangs past its time: their words go back before the next turn, and nothing lands in the next paste", async () => {
    h.writeMs = [5_020];
    await two();
    expect(h.did).toEqual(["read theirs", "write one", "paste one", "write theirs", "read theirs", "write two", "paste two", "write theirs"]);
  });
  /** Pastes, one after the other, while the first putting back hangs and then `fails` or lands. */
  const late = async (board: Record<string, unknown>, ms: number, fails: string[], ...words: string[]) => {
    vi.useFakeTimers();
    try {
      Object.assign(h, { board: { ...board }, writeMs: [ms], unwritable: fails });
      const all = Promise.all(words.map((w) => typeText(w, true)));
      await vi.advanceTimersByTimeAsync(60_000);
      await all;
    } finally {
      vi.useRealTimers();
    }
    expect(h.pasted).toEqual(words);
  };
  const THEIRS = { "text/plain": "theirs", "text/html": "<b>theirs</b>" };
  it("no time left and nothing went back: their words are there, never Milo's", async () => {
    await late(THEIRS, 5_020, ["text/html"], "milo one");
    expect(h.board).toEqual({ "text/plain": "theirs" });
  });
  it("then a second paste: what it keeps as theirs is theirs", async () => {
    await late(THEIRS, 5_020, ["text/html"], "milo one", "milo two");
    expect(h.did.filter((d) => d.startsWith("read "))).toEqual(["read theirs", "read theirs"]);
    expect(h.board).toEqual({ "text/plain": "theirs" });
  });
  it("a picture that can't go back: the clipboard is empty, Milo's words are not left as theirs", async () => {
    await late({ "image/png": "png bytes" }, 5_020, ["image/png"], "milo one", "milo two");
    expect(new Set(h.did.filter((d) => d.startsWith("read ")))).toEqual(new Set(["read "])); // (no words at any read)
    expect(h.board).toEqual({});
  });
  it("a write that never answers: the same", async () => {
    await late(THEIRS, 1e9, [], "milo one", "milo two");
    expect(h.did.filter((d) => d.startsWith("read "))).toEqual(["read theirs", "read theirs"]);
    expect(h.clip).toBe("theirs");
  });
  it("a slow write that does land is left as it is, whole", async () => {
    await late({ "image/png": "png bytes" }, 6_000, [], "milo one");
    expect(h.board).toEqual({ "image/png": "png bytes" });
  });
  it("ends with one write of everything that worked", async () => {
    h.board = { "text/plain": "theirs", "web application/a": "1", "text/html": "no" };
    h.unwritable = ["text/html"];
    await typeText("one", true);
    expect(h.did.at(-1)).toBe("write theirs");
    expect(Object.keys(h.items[0].data)).toEqual(["text/plain", "web application/a"]);
    expect(h.did.filter((d) => d === "write theirs").length).toBe(3); // (each as it was tried, then all that worked)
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
        const ok = m[1] === "await " || (m[1] === "void " && /^write/.test(m[2])) || m[2] === "clear"; // (clear is the one that answers at once)
        if (!ok || !/^(?:(?:read|write)(?:Text)?|clear)$/.test(m[2])) bad.push(`${f}: ${m[0]}`);
      }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(15);
  });
  it("a page never takes the clipboard from Electron", () => {
    const own = src.filter((x) => x.f.includes("renderer") || x.f.endsWith("preload.ts"));
    expect(own.filter((x) => /import[^;]*\bclipboard\b[^;]*from "electron"/.test(x.text)).map((x) => x.f)).toEqual([]);
  });
});
