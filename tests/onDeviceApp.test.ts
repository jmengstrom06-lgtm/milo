// The app wiring of the on-device voice: closing it before exit (with a load or a line under way), self-heal after
// a failed load, every exit path freeing the voice first, and release builds that refuse to ship without whisper.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ensureAll: vi.fn(async () => []),
  removeFile: vi.fn(),
  loadGate: null as null | Promise<void>,
  loadFails: false as boolean | string,
  closes: 0,
  instances: 0,
  exit: vi.fn(),
}));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-test", getAppPath: () => "/tmp/milo-test", exit: h.exit } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/pause", () => ({ isPaused: () => false }));
vi.mock("../src/main/prefs", () => ({ prefs: () => ({ kokoroVoice: "am_puck" }) }));
vi.mock("../src/main/modelStore", () => ({ ensureAll: h.ensureAll, removeFile: h.removeFile, filePath: (d: string, f: { name: string }) => `${d}/${f.name}`, isReady: () => false }));
vi.mock("../src/main/kokoro", () => ({
  Kokoro: class {
    constructor() {
      h.instances++;
    }
    async load() {
      if (h.loadGate) await h.loadGate;
      if (h.loadFails) throw new Error(typeof h.loadFails === "string" ? h.loadFails : "bad model");
    }
    async close() {
      h.closes++;
      return true;
    }
    synth = async () => new Float32Array(10);
  },
}));

const tick = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => {
  vi.resetModules();
  Object.assign(h, { loadGate: null, loadFails: false, closes: 0, instances: 0 });
  h.removeFile.mockClear();
  h.exit.mockClear();
});

describe("closing the on-device voice before Milo exits", () => {
  it("close while the model is loading: waits for the load, then frees that session (no leak)", async () => {
    const m = await import("../src/main/onDevice");
    let open!: () => void;
    h.loadGate = new Promise((r) => (open = r));
    m.localVoice.prepare();
    await tick();
    expect(m.localVoice.state()).toBe("loading");
    const closing = m.closeLocalVoice();
    await tick();
    expect(h.closes).toBe(0);
    open();
    await closing;
    expect(h.closes).toBe(1);
    expect(m.localVoice.state()).toBe("missing");
    await expect(m.localVoice.synth("hi", 100)).rejects.toThrow();
  });
  it("after close nothing new loads", async () => {
    const m = await import("../src/main/onDevice");
    await m.closeLocalVoice();
    m.localVoice.prepare();
    await tick();
    expect(h.instances).toBe(0);
  });
  it("a ready voice is closed once", async () => {
    const m = await import("../src/main/onDevice");
    m.localVoice.prepare();
    await tick();
    expect(m.localVoice.state()).toBe("ready");
    await m.closeLocalVoice();
    expect(h.closes).toBe(1);
  });
  it("exitSafely frees the voice before app.exit", async () => {
    const m = await import("../src/main/onDevice");
    m.localVoice.prepare();
    await tick();
    await m.exitSafely(0);
    expect(h.closes).toBe(1);
    expect(h.exit).toHaveBeenCalledWith(0);
  });
  it("the quit deadline's exitSafely(0, 0) exits at once even when the voice is stuck loading (quit within 3s)", async () => {
    const m = await import("../src/main/onDevice");
    h.loadGate = new Promise(() => {}); // a load that never finishes
    m.localVoice.prepare();
    await tick();
    const t0 = Date.now();
    await m.exitSafely(0, 0);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(h.exit).toHaveBeenCalledWith(0);
  });
});

describe("downloads", () => {
  it("never download in the Mac smoke test (no network; it would slow the app under test)", async () => {
    const m = await import("../src/main/onDevice");
    process.env.MILO_SMOKE = "1";
    try {
      m.localVoice.prepare();
      await tick();
      const deps = (h.ensureAll.mock.calls.at(-1) as unknown as [string, unknown[], { blocked: () => string | null }])[2];
      expect(deps.blocked()).toBe("smoke");
    } finally {
      delete process.env.MILO_SMOKE;
    }
  });
});

describe("self-heal", () => {
  it("a model that fails to load is deleted so it downloads and verifies again", async () => {
    const m = await import("../src/main/onDevice");
    h.loadFails = true;
    m.localVoice.prepare();
    await tick();
    expect(m.localVoice.state()).toBe("failed");
    expect(h.removeFile).toHaveBeenCalledTimes(3); // model, tokenizer, voice
  });
  it("a warm-up-only failure keeps the files (they loaded fine; only a load failure self-heals)", async () => {
    const m = await import("../src/main/onDevice");
    h.loadFails = "warmup: bad op";
    m.localVoice.prepare();
    await tick();
    expect(m.localVoice.state()).toBe("failed");
    expect(h.removeFile).not.toHaveBeenCalled();
  });
  it("a failed download deletes nothing (resume keeps its partial file)", async () => {
    const m = await import("../src/main/onDevice");
    h.ensureAll.mockRejectedValueOnce(new Error("http 503"));
    m.localVoice.prepare();
    await tick();
    expect(h.removeFile).not.toHaveBeenCalled();
  });
});

describe("every way Milo exits frees the voice first", () => {
  const src = path.join(__dirname, "../src/main");
  it("no bare app.exit / process.exit outside exitSafely", () => {
    for (const f of fs.readdirSync(src).filter((x) => x.endsWith(".ts"))) {
      const code = fs.readFileSync(path.join(src, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      const hits = (code.match(/\b(app|process)\.exit\(/g) ?? []).length;
      expect(hits, f).toBe(f === "onDevice.ts" ? 1 : 0);
    }
  });
  it("the normal quit holds before-quit to free the voice", () => {
    const main = fs.readFileSync(path.join(src, "main.ts"), "utf8");
    expect(main).toMatch(/app\.on\("before-quit"[\s\S]{0,300}closeLocalVoice\(\)/);
    // relaunch goes through the same held quit (which frees the voice first: the regex above), capped at 3s
    expect(main).toMatch(/milo:relaunch[\s\S]{0,200}app\.relaunch\(\);\s*app\.quit\(\)/);
  });
});

describe("a release never ships without on-device lecture transcription", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"));
  it("dist (and so release) and the CI release build require whisper", () => {
    expect(pkg.scripts.dist).toContain("MILO_REQUIRE_WHISPER=1");
    expect(pkg.scripts["dist:unsigned"]).toContain("MILO_REQUIRE_WHISPER=1");
    expect(pkg.scripts.release).toMatch(/^npm run dist\b/);
    const checks = fs.readFileSync(path.join(__dirname, "../.github/workflows/checks.yml"), "utf8");
    const buildMac = checks.slice(checks.indexOf("build-mac:"));
    expect(buildMac).toMatch(/MILO_REQUIRE_WHISPER: "1"[\s\S]{0,200}npm run build/);
    expect(buildMac).toContain("Contents/Resources/milo-whisper");
  });
  it("dev builds stay lenient; required builds fail loudly when whisper can't be built", () => {
    const script = path.join(__dirname, "../scripts/build-whisper.js");
    if (process.platform === "darwin") return; // on a Mac it would really build: CI covers that
    expect(() => execFileSync("node", [script], { env: { ...process.env, MILO_REQUIRE_WHISPER: "" }, stdio: "pipe" })).not.toThrow();
    expect(() => execFileSync("node", [script], { env: { ...process.env, MILO_REQUIRE_WHISPER: "1" }, stdio: "pipe" })).toThrow();
  });
  it("the universal build is checked in CI: both architectures, launch and quit, signed copy verifies", () => {
    const od = fs.readFileSync(path.join(__dirname, "../.github/workflows/on-device.yml"), "utf8");
    expect(od).toContain("electron-builder --mac dir --universal");
    expect(od).toContain('MILO_REQUIRE_WHISPER: "1"');
    expect(od).toMatch(/has "\$APP\/Contents\/Resources\/milo-whisper" arm64 x86_64/);
    expect(od).toContain("codesign --verify --deep --strict");
    expect(od).toContain("npm run smoke:mac");
    expect(od).toContain("app.asar/node_modules"); // loaded the way the app loads it
    expect(od).toContain("listSupportedBackends()"); // the native binary really loads
  });
  it("the voice runtime and everything it requires is unpacked from the asar together", () => {
    expect(pkg.build.asarUnpack).toEqual(expect.arrayContaining(["node_modules/onnxruntime-node/**", "node_modules/onnxruntime-common/**"]));
    const ortDeps = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, "../node_modules/onnxruntime-node/package.json"), "utf8")).dependencies ?? {});
    // the only runtime dependency of the binding; adm-zip and global-agent are install-time only
    expect(ortDeps).toContain("onnxruntime-common");
  });
});
