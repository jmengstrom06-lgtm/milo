// Quitting Milo always works within ~3 seconds, also while he is listening (Dec 3 2026: a student could not quit
// him: "stuck listening", no way to close, not in Force Quit). Every quit path, mocked streams that hang, the
// process name, and the wiring that sends every path through the same capped quit.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import { dropGraphics, Quitter, QUIT_DEADLINE_MS, QUIT_STEP_MS, QUIT_WATCHDOG_MS, WATCHDOG_SH } from "../src/main/quit";

const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const never = () => new Promise<void>(() => {});

describe("the quit itself: always done within 3s", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const d = { proceed: vi.fn(), force: vi.fn(), log: vi.fn() };
    return { d, q: new Quitter(d) };
  };

  it("quick steps: holds the first quit, runs every step, then quits for real", async () => {
    const { d, q } = make();
    const ran: string[] = [];
    const hold = q.request([
      ["voice", async () => void ran.push("voice")],
      ["ears", () => void ran.push("ears")],
    ]);
    expect(hold).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(ran).toEqual(["voice", "ears"]);
    expect(d.proceed).toHaveBeenCalledTimes(1);
    expect(d.force).not.toHaveBeenCalled();
    // the real quit that follows is let through
    expect(q.request([["voice", () => ran.push("again")]])).toBe(false);
    expect(ran).toEqual(["voice", "ears"]);
  });

  it("a stream that never closes (listening) can't hold the quit: skipped after its time limit", async () => {
    const { d, q } = make();
    q.request([
      ["ears", never],
      ["stream", never],
      ["voice", async () => {}],
    ]);
    await vi.advanceTimersByTimeAsync(QUIT_STEP_MS - 1);
    expect(d.proceed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(d.proceed).toHaveBeenCalledTimes(1);
    expect(QUIT_STEP_MS).toBeLessThan(QUIT_DEADLINE_MS);
    const ready = d.log.mock.calls.find((c) => c[0] === "quit_ready")?.[1] as { slow?: string[] };
    expect(ready.slow).toEqual(["ears", "stream"]);
  });

  it("even if the real quit then hangs too (a busy window), Milo is force-exited at 3s", async () => {
    const { d, q } = make();
    q.request([["ears", never]]);
    await vi.advanceTimersByTimeAsync(QUIT_DEADLINE_MS - 1);
    expect(d.force).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(d.force).toHaveBeenCalledTimes(1);
    expect(QUIT_DEADLINE_MS).toBeLessThanOrEqual(3000);
  });

  it("a step that throws is just skipped", async () => {
    const { d, q } = make();
    q.request([
      ["bad", () => {
        throw new Error("boom");
      }],
      ["worse", () => Promise.reject(new Error("no"))],
    ]);
    await vi.advanceTimersByTimeAsync(5);
    expect(d.proceed).toHaveBeenCalledTimes(1);
  });

  it("pressing Quit again while closing doesn't start over (and is still held)", async () => {
    const { d, q } = make();
    const step = vi.fn(never);
    expect(q.request([["ears", step]])).toBe(true);
    expect(q.request([["ears", step]])).toBe(true);
    expect(step).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(QUIT_DEADLINE_MS);
    expect(d.force).toHaveBeenCalledTimes(1);
  });
});

// (Jan 1 2027: a quit seconds after the first start hung on the Mac until kill -9. The main thread was taking a window
// down and waited for the graphics helper, which was still compiling its first shaders.)
describe("taking the windows down never waits for the graphics helper", () => {
  it("ends the GPU process, and no other helper (the network one still saves cookies)", () => {
    const kill = vi.fn();
    const all = [{ pid: 10, type: "Browser" }, { pid: 11, type: "GPU" }, { pid: 12, type: "Utility" }, { pid: 13, type: "Tab" }];
    expect(dropGraphics(() => all, kill)).toBe(1);
    expect(kill.mock.calls).toEqual([[11]]);
  });
  it("never signals a pid that isn't a process (0 would be Milo's whole group)", () => {
    const kill = vi.fn();
    expect(dropGraphics(() => [{ pid: 0, type: "GPU" }], kill)).toBe(0);
    expect(kill).not.toHaveBeenCalled();
  });
  it("a helper that is already gone, or no list at all, can't break the quit", () => {
    const gone = () => {
      throw new Error("ESRCH");
    };
    expect(dropGraphics(() => [{ pid: 11, type: "GPU" }], gone)).toBe(0);
    expect(dropGraphics(gone)).toBe(0);
  });
  it("a helper that is busy, and would not answer, is really gone", async () => {
    const p = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); console.log('up'); for (;;);"], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise((r) => p.stdout!.once("data", r));
      const over = new Promise((r) => p.once("exit", (_c, s) => r(s)));
      expect(dropGraphics(() => [{ pid: p.pid!, type: "GPU" }])).toBe(1);
      expect(await over).toBe("SIGKILL");
    } finally {
      p.kill("SIGKILL");
    }
  });
  it("main.ts does it at will-quit on a Mac, after everything else there (by then nothing can stop the quit)", () => {
    const at = src("src/main/main.ts").split('app.on("will-quit", () => {')[1].split("\n});")[0].trim().split("\n");
    expect(at.at(-1)!.trim()).toMatch(/^if \(process\.platform === "darwin"\) dropGraphics\(\(\) => app\.getAppMetrics\(\)\);/);
  });
});

// (Jan 2 2027: his chats, plans and settings live in the windows' own storage, which Chromium writes down only every few
// seconds and when it shuts down. A quit that ends in the watchdog's kill never gets there.)
describe("what the windows saved is on its way to disk before anything can stall", () => {
  it("main.ts writes it down at will-quit, when no window can add to it, before the graphics helper goes", () => {
    const at = src("src/main/main.ts").split('app.on("will-quit", () => {')[1].split("\n});")[0];
    const flush = at.indexOf("session.defaultSession.flushStorageData()");
    expect(flush).toBeGreaterThan(-1);
    expect(flush).toBeLessThan(at.indexOf("dropGraphics("));
  });
});

describe("if the app's own shutdown stalls (audio teardown after will-quit), a watchdog ends Milo", () => {
  it("started with the quit, a second after the deadline", () => {
    vi.useFakeTimers();
    try {
      const watchdog = vi.fn();
      new Quitter({ proceed: () => {}, force: () => {}, log: () => {}, watchdog }).request([]);
      expect(watchdog).toHaveBeenCalledWith(QUIT_WATCHDOG_MS);
      expect(QUIT_WATCHDOG_MS).toBeLessThanOrEqual(QUIT_DEADLINE_MS + 1000);
      expect(src("src/main/main.ts")).toMatch(/watchdog: \(ms\) => startQuitWatchdog\(process\.pid, ms\)/);
    } finally {
      vi.useRealTimers();
    }
  });
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // the start time is read the way startQuitWatchdog does, before the wait
  const started = (pid: number) => spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  const run = (pid: number, exe: string) => spawnSync("/bin/sh", ["-c", WATCHDOG_SH, "t", String(pid), "0.1", started(pid), exe]);
  it.skipIf(process.platform === "win32")("kills a process that is still Milo", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wd-"));
    const bin = path.join(dir, "Milo");
    fs.symlinkSync(process.execPath, bin); // a long-running process whose name is "Milo" (some Linux sleeps can't be renamed)
    const p = spawn(bin, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 100));
      expect(alive(p.pid!)).toBe(true);
      run(p.pid!, bin);
      await new Promise((r) => p.once("exit", r));
      expect(p.signalCode).toBe("SIGKILL");
    } finally {
      p.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it("uses fixed tool paths and checks the exact executable and start time before killing", () => {
    expect(WATCHDOG_SH).toContain('/bin/sleep "$2"');
    expect(WATCHDOG_SH).toContain('/bin/ps -o lstart= -p "$1"');
    expect(WATCHDOG_SH).not.toMatch(/\*Milo\*/);
    expect(WATCHDOG_SH).toMatch(/kill -9 "\$1"/);
  });
  it.skipIf(process.platform === "win32")("never touches a process that started after Milo (a reused pid)", async () => {
    // same name, but the start time recorded at quit doesn't match
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-wd2-"));
    const bin = path.join(dir, "Milo");
    fs.symlinkSync(process.execPath, bin);
    const p = spawn(bin, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 100));
      spawnSync("/bin/sh", ["-c", WATCHDOG_SH, "t", String(p.pid), "0.1", "Thu Jan  1 00:00:00 1970", bin]);
      expect(alive(p.pid!)).toBe(true);
    } finally {
      p.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it.skipIf(process.platform === "win32")("never touches another program at that pid", async () => {
    const p = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 100));
      run(p.pid!, "/Applications/Milo.app/Contents/MacOS/Milo"); // same pid, another program: untouched
      expect(alive(p.pid!)).toBe(true);
    } finally {
      p.kill("SIGKILL");
    }
  });
});

describe("the speech stream is cut at once when Milo quits", () => {
  beforeEach(() => vi.resetModules());
  it("closeFlux(true) terminates a hung stream and one still opening; no new stream after", async () => {
    const socks: { terminate: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[] = [];
    vi.doMock("ws", () => {
      class FakeWs {
        static OPEN = 1;
        readyState = 0; // never opens, never closes: a hung connection
        terminate = vi.fn();
        close = vi.fn();
        send = vi.fn();
        constructor() {
          socks.push(this);
        }
        on() {
          return this;
        }
      }
      return { default: FakeWs };
    });
    vi.doMock("../src/main/account", () => ({ account: () => ({ signedIn: false }), backend: async () => null }));
    vi.doMock("../src/main/blackbox", () => ({ log: () => {} }));
    process.env.DEEPGRAM_API_KEY = "test-not-a-key";
    try {
      const f = await import("../src/main/flux");
      void f.openFlux();
      await new Promise((r) => setTimeout(r, 5));
      expect(socks).toHaveLength(1);
      f.closeFlux(true);
      expect(socks[0].terminate).toHaveBeenCalled();
      expect(await f.openFlux()).toBe(false);
      expect(socks).toHaveLength(1);
    } finally {
      delete process.env.DEEPGRAM_API_KEY;
      vi.doUnmock("ws");
      vi.doUnmock("../src/main/account");
      vi.doUnmock("../src/main/blackbox");
    }
  });
});

describe("every way to stop or close Milo is wired to the capped quit", () => {
  const main = src("src/main/main.ts");
  const app = src("src/renderer/App.tsx");
  const preload = src("src/main/preload.ts");
  const shell = src("src/main/appshell.ts");

  it("before-quit goes through the Quitter: voice, mic, stream (cut at once)", () => {
    const at = main.indexOf('app.on("before-quit"');
    const body = main.slice(at, at + 400);
    expect(body).toMatch(/quitter\.request\(/);
    expect(body).toContain("closeLocalVoice()");
    expect(body).toContain("stopEarsForQuit");
    expect(body).toContain("closeFlux(true)");
    expect(body).toMatch(/if \(hold\) e\.preventDefault\(\)/);
    // the deadline's last resort exits through exitSafely with no wait
    expect(main).toMatch(/force:[\s\S]{0,200}exitSafely\(0, 0\)/);
  });

  it("nothing else can hold a quit: no preventDefault in any other before-quit or will-quit", () => {
    const dir = path.join(__dirname, "../src/main");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const code = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of code.matchAll(/app\.on\("(before-quit|will-quit)"/g)) {
        const body = code.slice(m.index!, m.index! + 600).split(/\n\}\);/)[0];
        if (f === "main.ts" && m[1] === "before-quit") continue; // the Quitter's own hold (above)
        expect(body, `${f} ${m[1]}`).not.toContain("preventDefault");
      }
    }
  });

  it("the window closes the mic on shutdown and says when it's done", () => {
    expect(preload).toMatch(/ipcRenderer\.on\("milo:shutdown"/);
    expect(preload).toMatch(/finally\(\(\) => ipcRenderer\.send\("milo:shutdown-done"\)\)/);
    expect(app).toMatch(/window\.milo\.onShutdown\([\s\S]{0,200}setMode\("off"\)/);
    expect(main).toMatch(/ipcMain\.on\("milo:shutdown-done"/);
  });

  it("menu bar: Quit Milo (app.quit) and a mic off/on item", () => {
    expect(shell).toMatch(/label: "Quit Milo", accelerator: "CommandOrControl\+Q", click: \(\) => app\.quit\(\)/);
    expect(shell).toMatch(/Stop listening \(mic is on\)/);
    expect(main).toMatch(/micToggle: \(\) => overlay\?\.webContents\.send\("milo:mic-toggle"\)/);
  });

  it("Cmd+Q: the app menu's Quit, and a key handler in Milo's window as well", () => {
    expect(main).toMatch(/Menu\.setApplicationMenu\(Menu\.buildFromTemplate\(\[\{ role: "appMenu" \}/);
    expect(app).toMatch(/ev\.key\.toLowerCase\(\) === "q"[\s\S]{0,200}window\.milo\.quit\(\)/);
  });

  it("push-to-mute from anywhere (Cmd+Shift+0)", () => {
    expect(main).toMatch(/const MIC_KEY = "CommandOrControl\+Shift\+0"/);
    expect(main).toMatch(/globalShortcut\.register\(MIC_KEY,/);
    expect(app).toMatch(/window\.milo\.onMicToggle\(/);
  });

  it("a visible way to quit on Milo himself and on the chat, plus the mic pill that stops listening", () => {
    expect(app).toMatch(/"Turn Milo off", "Quit Milo \(⌘Q\)", \(\) => window\.milo\.quit\(\)/);
    expect(app).toMatch(/aria-label="Turn Milo off"/);
    expect(app).toMatch(/className="mc__quit" onClick=\{\(\) => window\.milo\.quit\(\)\}/);
    expect(app).toMatch(/aria-label="Mic is on\. Stop listening"/);
    expect(main).toMatch(/ipcMain\.on\("milo:quit", \(\) => app\.quit\(\)\)/);
  });

  it('"Milo, quit" and "stop listening" are answered first, spoken or typed', () => {
    expect(app).toMatch(/routeRef\.current = \(raw: string, spoken = true\) => \{\s*if \(!spoken\) trustNow\(\);[^\n]*\n\s*\/\/[^\n]*\n\s*\{\s*const c = controlWords\(raw\);/);
    expect(app).toMatch(/if \(!text\) return;\s*\/\/[^\n]*\n\s*\{\s*const c = controlWords\(text\);/);
  });
});

describe('Milo is "Milo" in Activity Monitor and the app menu, never "Electron"', () => {
  const pkg = JSON.parse(src("package.json"));
  it("bundle and helpers are named Milo", () => {
    expect(pkg.productName).toBe("Milo");
    expect(pkg.build.productName).toBe("Milo"); // electron-builder names the helpers "Milo Helper (...)"
    expect(pkg.build.mac.extendInfo.CFBundleName).toBe("Milo");
    expect(pkg.build.mac.extendInfo.CFBundleDisplayName).toBe("Milo");
  });
  it("the app sets its own name at start (dev runs too)", () => {
    expect(src("src/main/main.ts")).toMatch(/app\.setName\("Milo"\);/);
  });
});
