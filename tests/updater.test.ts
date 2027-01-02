import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsMacOS, newer, SWAP_SCRIPT } from "../src/main/updater";
import ts from "typescript";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("updater", () => {
  it("compares versions", () => {
    expect(newer("0.2.166", "0.2.160")).toBe(true);
    expect(newer("v0.2.99", "0.2.100")).toBe(false);
    expect(newer("0.3.0", "0.2.999")).toBe(true);
    expect(newer("0.2.160", "0.2.160")).toBe(false);
  });
  it("the swap script replaces the app, and keeps the old one if the copy fails", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "swap-"));
    const script = path.join(d, "swap.sh");
    // ditto/xattr/open are Mac tools: stand them in with cp for the test
    fs.writeFileSync(script, SWAP_SCRIPT.replace(/ditto "\$NEW" "\$APP\.new"/, 'cp -R "$NEW" "$APP.new"'), { mode: 0o755 });
    const app = path.join(d, "Milo.app");
    const neu = path.join(d, "new", "Milo.app");
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, "v"), "old");
    fs.mkdirSync(neu, { recursive: true });
    fs.writeFileSync(path.join(neu, "v"), "new");
    execFileSync("/bin/bash", [script, "999999", neu, app, "0"]);
    expect(fs.readFileSync(path.join(app, "v"), "utf8")).toBe("new");
    expect(fs.existsSync(app + ".old")).toBe(false);
    execFileSync("/bin/bash", [script, "999999", path.join(d, "missing.app"), app, "0"]);
    expect(fs.readFileSync(path.join(app, "v"), "utf8")).toBe("new"); // failed copy: old one kept
  });
});

// Before a downloaded Milo takes the old one's place: does it run on this Mac? (Electron 45 needs macOS 13. A swap without this
// question leaves the student with a Milo that doesn't open.) The real startUpdates, with the download, ditto and the Mac faked.

const h = vi.hoisted(() => ({ dir: "", plist: "", downloads: 0, swaps: [] as string[][], quits: 0, log: [] as any[], on: {} as Record<string, any>, ipc: {} as Record<string, any>}));
vi.mock("electron", () => ({
  app: { isPackaged: true, getVersion: () => "0.2.0", getPath: () => h.dir + "/data", on: (e: string, f: any) => (h.on[e] = f), quit: () => h.quits++ },
  ipcMain: { handle: (c: string, f: any) => (h.ipc[c] = f) },
  net: {
    fetch: async (u: string) =>
      u.includes("api.github.com")
        ? { ok: true, json: async () => ({ tag_name: "v0.3.0", assets: [{ name: "Milo-mac-arm64.zip", browser_download_url: "https://x/zip" }] }) }
        : (h.downloads++, { ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: (...a: any[]) => void h.log.push(a) }));
vi.mock("node:child_process", async () => {
  const real = (await vi.importActual("node:child_process")) as any;
  return {
    ...real,
    spawn: (_c: string, a: string[]) => (h.swaps.push(a), Object.assign(new EventEmitter(), { unref: () => {} })),
    execFile: (c: string, a: string[], cb: any) => (c.endsWith("ditto") ? (stage(h.plist, a[3]), cb(null)) : real.execFile(c, a, cb)),
  };
});
const work = () => path.join(h.dir, "data", "update");
const plist = (min: string | null, v = "0.3.0") => `<plist><dict><key>CFBundleShortVersionString</key>\n\t<string>${v}</string>${min === null ? "" : `\n\t<key>LSMinimumSystemVersion</key>\n\t<string>${min}</string>`}</dict></plist>`;
function stage(text: string, out = path.join(work(), "out")) {
  fs.mkdirSync(path.join(out, "Milo.app", "Contents"), { recursive: true });
  fs.writeFileSync(path.join(out, "Milo.app", "Contents", "Info.plist"), text);
}

describe("a release that every Milo would refuse is never made", () => {
  // the step of the release job itself, run on a made-up Milo.app with the same built file it reads
  const yml = fs.readFileSync(".github/workflows/checks.yml", "utf8");
  const step = yml.match(/- name: Milo would install this one\n\s+run: \|\n\s+(node -e .*)\n/)?.[1] ?? "";
  const ask = (text: string | null) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "rel-"));
    fs.mkdirSync(path.join(d, "dist/main"), { recursive: true });
    fs.writeFileSync(path.join(d, "dist/main/macVersion.js"), ts.transpileModule(fs.readFileSync("src/main/macVersion.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText);
    fs.mkdirSync(path.join(d, "release/mac-arm64/Milo.app/Contents"), { recursive: true });
    if (text !== null) fs.writeFileSync(path.join(d, "release/mac-arm64/Milo.app/Contents/Info.plist"), text);
    try {
      return execFileSync("/bin/bash", ["-ec", step], { cwd: d, encoding: "utf8", stdio: "pipe" }).trim();
    } catch {
      return "FAILS";
    }
  };
  it("the step comes right after the app is built, before it is signed and published", () => {
    const at = ["- name: Build Milo.app", "- name: Milo would install this one", "- name: Sign (", "- name: Publish release"].map((s) => yml.indexOf(s));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("passes an app that says which macOS it needs, and fails one that doesn't", () => {
    expect(step).not.toBe("");
    expect(ask(plist("13.0"))).toContain("13.0");
    for (const bad of [plist(null), plist("soon"), "bplist00", null]) expect(ask(bad)).toBe("FAILS");
  });
});

describe("a new Milo that doesn't run on this Mac", () => {
  const was = { platform: process.platform, execPath: process.execPath };
  let macOS = "", sent: string[] = [], told: string[][] = [], loaded: any;
  const set = (k: string, v: unknown) => Object.defineProperty(process, k, { value: v, configurable: true, writable: true });
  const start = async () => {
    vi.resetModules();
    const U = await import("../src/main/updater");
    U.startUpdates({ webContents: { send: (c: string, ...a: string[]) => (told.push([c, ...a]), void sent.push(c)), once: (_e: string, f: any) => (loaded = f) } } as any);
    return U;
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    Object.assign(h, { dir: fs.mkdtempSync(path.join(os.tmpdir(), "upd-")), plist: plist("13.0"), downloads: 0, swaps: [], quits: 0, log: [], on: {}, ipc: {} });
    fs.mkdirSync(path.join(h.dir, "Milo.app", "Contents", "MacOS"), { recursive: true });
    fs.mkdirSync(path.join(h.dir, "data"));
    sent = [], told = [], macOS = "12.7.6", loaded = undefined;
    set("platform", "darwin"), set("execPath", path.join(h.dir, "Milo.app", "Contents", "MacOS", "Milo")), set("getSystemVersion", () => macOS);
    delete process.env.MILO_NO_UPDATES;
  });
  afterEach(() => {
    vi.useRealTimers();
    set("platform", was.platform), set("execPath", was.execPath), delete (process as any).getSystemVersion;
    fs.rmSync(h.dir, { recursive: true, force: true });
  });

  it("the question itself", () => {
    expect(needsMacOS(plist("13.0"), "12.7.6")).toBe("13.0");
    for (const have of ["13", "13.0", "13.0.1", "26.1"]) expect(needsMacOS(plist("13.0"), have)).toBeNull();
    for (const bad of [plist(null), plist(""), plist("soon"), "", "bplist00\u0001"]) expect(needsMacOS(bad, "26.1")).toBe("?");
    expect(needsMacOS(plist("13.0"), "")).toBe("?"); // (a Mac that doesn't say what it is)
  });
  it("is thrown away, he says which macOS it needs, and it isn't downloaded again and again", async () => {
    const U = await start();
    const said = await U.checkForUpdate(true);
    expect(said).toContain("needs macOS 13.0 or newer");
    expect(said).toContain("12.7.6");
    expect(U.updateReady()).toBeNull();
    expect(fs.existsSync(path.join(work(), "out"))).toBe(false);
    expect(fs.existsSync(path.join(work(), "Milo.zip"))).toBe(false);
    expect(await U.checkForUpdate(true)).toBe(said);
    expect(await (await start()).checkForUpdate(true)).toBe(said); // (also after a restart)
    expect(h.downloads).toBe(1);
    h.on["will-quit"]();
    expect([h.swaps, sent]).toEqual([[], []]);
    macOS = "13.1"; // the student updated the Mac: now it comes
    expect(await (await start()).checkForUpdate(true)).toContain("is ready");
    expect(h.downloads).toBe(2);
  });
  it("doesn't say what it needs: not installed either", async () => {
    h.plist = plist(null), macOS = "26.1";
    const U = await start();
    expect(await U.checkForUpdate(true)).toContain("doesn't say which macOS it needs");
    expect(U.updateReady()).toBeNull();
    h.on["will-quit"]();
    expect(h.swaps).toEqual([]);
  });
  it("one that does run goes in as before", async () => {
    macOS = "26.1";
    const U = await start();
    expect(await U.checkForUpdate(true)).toBe('Version 0.3.0 is ready. Pick "Restart to update".');
    expect(sent).toEqual(["milo:update-ready"]);
    h.on["will-quit"]();
    expect(h.swaps.map((s) => s.slice(2))).toEqual([[path.join(work(), "out", "Milo.app"), path.join(h.dir, "Milo.app"), "0"]]);
  });
  it("one an earlier Milo left there is not put in at the start, and goes", async () => {
    stage(plist("13.0"));
    await start();
    vi.advanceTimersByTime(2000);
    expect([h.swaps, h.quits, loaded]).toEqual([[], 0, undefined]);
    expect(fs.existsSync(path.join(work(), "out"))).toBe(false);
  });
  it("one left there that does run is put in at the start, as before", async () => {
    macOS = "26.1";
    stage(plist("13.0"));
    await start();
    vi.advanceTimersByTime(2000);
    expect([h.swaps.length, h.quits]).toEqual([1, 1]);
  });
  it("a second restart while the swap is on its way: it is going, and nothing else is started", async () => {
    macOS = "26.1";
    const U = await start();
    await U.checkForUpdate(true);
    expect([U.installUpdate(), U.installUpdate()]).toEqual([true, true]); // (false makes main.ts open the old app again, under the swap)
    await new Promise((r) => setImmediate(r));
    expect([h.swaps.length, h.quits]).toEqual([1, 1]);
  });
  it("asked again right before the swap: the old app stays, he says why, and a restart is still a restart", async () => {
    macOS = "26.1";
    const U = await start();
    await U.checkForUpdate(true);
    stage(plist("99.0"));
    expect(U.installUpdate()).toBe(false); // (main.ts then restarts Milo the plain way)
    expect([h.swaps, h.quits, U.updateReady()]).toEqual([[], 0, null]);
    // the window hears it, once: the pill goes and the sentence is shown
    expect(told.at(-1)!.slice(0, 2)).toEqual(["milo:update-ready", ""]);
    expect(told.at(-1)![2]).toContain("needs macOS 99.0");
    expect(told.length).toBe(2);
    expect(fs.readFileSync("src/main/preload.ts", "utf8")).toContain('cb(String(v ?? ""), String(refused ?? ""))');
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8").split("window.milo.onUpdateReady(")[1].slice(0, 400);
    expect(app).toMatch(/if \(refused\) \{\s*setUpdateReady\(null\);[^\n]*\n\s*return void say\(refused\)/);
    expect(fs.readFileSync("src/main/main.ts", "utf8")).toContain("if (updateReady() && installUpdate()) return;");
  });
});
