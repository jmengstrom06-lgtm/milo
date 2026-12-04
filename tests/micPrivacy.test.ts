// What Milo keeps from his mic: no audio clips unless a debug mode is on (and then only lines said TO him), no
// words from anyone else in the log, hands-free off until the student turns it on and off again after quiet
// minutes, and the words that always stop him. (Dec 3 2026: clips and transcripts of a whole class were kept.)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { controlWords, handsFreeWanted, HANDS_FREE_IDLE_MS, shouldAutoPause } from "../src/renderer/micPolicy";

const src = (f: string) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

describe("audio clips: debug mode only, only lines said to Milo; old ones deleted only on the student's click", () => {
  let dir = "";
  beforeEach(() => {
    vi.resetModules();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-clips-test-"));
    process.env.MILO_SMOKE = "1"; // keeps the log in the throwaway folder, never ~/Milo Logs
    process.env.MILO_SMOKE_DATA = dir;
    delete process.env.MILO_DEBUG_CLIPS;
  });
  afterEach(() => {
    delete process.env.MILO_SMOKE;
    delete process.env.MILO_SMOKE_DATA;
    delete process.env.MILO_DEBUG_CLIPS;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const clipsDir = () => path.join(dir, "Milo Logs", "clips");
  const wavs = () => (fs.existsSync(clipsDir()) ? fs.readdirSync(clipsDir()).filter((f) => f.endsWith(".wav")) : []);

  it("off by default: nothing is written, even for a line said to Milo", async () => {
    const b = await import("../src/main/blackbox");
    expect(b.clipsOn(true)).toBe(false);
    expect(b.saveClip(new Uint8Array(100))).toBe("");
    expect(wavs()).toEqual([]);
  });
  it("debug mode: still never a line that wasn't for Milo", async () => {
    process.env.MILO_DEBUG_CLIPS = "1";
    const b = await import("../src/main/blackbox");
    expect(b.clipsOn(false)).toBe(false);
    expect(b.clipsOn(true)).toBe(true);
    expect(b.saveClip(new Uint8Array(100))).toMatch(/^clip-.*\.wav$/);
    expect(wavs()).toHaveLength(1);
  });
  it("old clips are counted, and deleted only when asked (other files untouched)", async () => {
    const b = await import("../src/main/blackbox");
    fs.mkdirSync(clipsDir(), { recursive: true });
    for (const n of ["clip-a-001.wav", "clip-a-002.wav"]) fs.writeFileSync(path.join(clipsDir(), n), "x");
    fs.writeFileSync(path.join(clipsDir(), "keep.txt"), "x");
    expect(b.clipCount(clipsDir())).toBe(2);
    expect(wavs()).toHaveLength(2); // counting deletes nothing
    expect(b.deleteClips(clipsDir())).toBe(2);
    expect(fs.readdirSync(clipsDir())).toEqual(["keep.txt"]);
  });
  it("the app asks before deleting (a click), and the main process saves clips only through clipsOn", () => {
    const app = src("src/renderer/App.tsx");
    const main = src("src/main/main.ts");
    expect(app).toMatch(/onClick=\{\(\) => void clipsDone\(true\)\}>Delete them</);
    expect(app.match(/clipsDelete\(\)/g)).toHaveLength(1);
    expect(app).toMatch(/const clipsDone = async \(del: boolean\)[\s\S]{0,300}if \(!del\) return;\s*const n = await window\.milo\.clipsDelete\(\)/);
    expect(main).toMatch(/milo:save-clip[\s\S]{0,200}!clipsOn\(addressed === true\)\) return;/);
    // the speech-to-text call no longer saves a clip of everything it hears
    const stt = main.slice(main.indexOf('ipcMain.handle("milo:stt"'), main.indexOf('ipcMain.handle("milo:stt"') + 500);
    expect(stt).not.toContain("saveClip(");
  });
});

describe("the log: never the words of someone not talking to Milo", () => {
  const app = src("src/renderer/App.tsx");
  const main = src("src/main/main.ts");
  it("ignored, no wake word: only the length", () => {
    expect(app).toMatch(/bb\("ignored_no_wake_word", \{ chars: text\.length \}\)/);
    expect(app).not.toMatch(/bb\("ignored_no_wake_word", \{ text/);
    expect(app).toMatch(/bb\("ignored_background", \{ chars: text\.length \}\)/);
  });
  it('"heard" has the words only for a line surely for Milo (wake word heard on the Mac, or push-to-talk)', () => {
    expect(app).toMatch(/bb\("heard", \{ \.\.\.\(trusted \? \{ text \} : \{ chars: text\.length \}\)/);
    // (Dec 4: plus the one request said right after "Hey Milo" was heard on this Mac: WakeFlow.takeLine, once)
    expect(app).toMatch(/const goAhead = !pushToTalk && !heardWake && !!wakeFlow\.current\?\.takeLine\(\);\s*const trusted = pushToTalk \|\| heardWake \|\| goAhead;/);
    expect(app).toMatch(/if \(goAhead\) turnTrusted\.current = true;\s*else if \(trusted\) trustNow\(\);\s*else \{\s*turnTrusted\.current = false;\s*window\.milo\.quietLog\(60_000\);/);
  });
  it("a clip is asked for only after Milo knows the line was for him", () => {
    expect(app.match(/window\.milo\.saveClip\(/g)).toHaveLength(1);
    // only a line surely for Milo (wake word on the Mac or push-to-talk), not a follow-up window line
    expect(app).toMatch(/if \(direct \|\| addressed\) \{[\s\S]{0,120}if \(trusted\) window\.milo\.saveClip\(wav, true\)/);
  });
  it("the stream, the mic and the speech-to-text call log lengths, not words; the ipc log skips them", () => {
    expect(src("src/main/flux.ts")).toMatch(/bb\("flux", "end_of_turn", \{ turn, chars: text\.length/);
    expect(src("src/renderer/ears.ts")).not.toMatch(/onDebug\("end", \{[^}]*\btext\b(?!\.)/);
    expect(main).toMatch(/bb\("ears", "transcript", \{ ok: r\.ok, chars: r\.text\.length \}\)/);
    expect(main).toMatch(/const QUIET = new Set\(\[[^\]]*"milo:stt"[^\]]*"milo:wake-check"/);
  });
});

describe("hands-free: off until turned on; off again after quiet minutes", () => {
  it("default off (older versions stored nothing for on-by-default)", () => {
    expect(handsFreeWanted(null)).toBe(false);
    expect(handsFreeWanted("off")).toBe(false);
    expect(handsFreeWanted("on")).toBe(true);
    const app = src("src/renderer/App.tsx");
    expect(app).not.toMatch(/getItem\("milo\.handsFree"\) !== "off"/);
  });
  it(`turns itself off after ${HANDS_FREE_IDLE_MS / 60000} minutes without "Milo"`, () => {
    const now = 1e12;
    expect(HANDS_FREE_IDLE_MS).toBeLessThanOrEqual(15 * 60_000);
    expect(shouldAutoPause({ handsFree: true, mode: "always", lastAddressedAt: now - HANDS_FREE_IDLE_MS, now })).toBe(true);
    expect(shouldAutoPause({ handsFree: true, mode: "always", lastAddressedAt: now - HANDS_FREE_IDLE_MS + 1000, now })).toBe(false);
    expect(shouldAutoPause({ handsFree: false, mode: "off", lastAddressedAt: 0, now })).toBe(false);
    expect(shouldAutoPause({ handsFree: true, mode: "off", lastAddressedAt: 0, now })).toBe(false);
  });
  it("a mic-on indicator shows whenever the mic is live (hands-free, push-to-talk or a lecture)", () => {
    const app = src("src/renderer/App.tsx");
    expect(app).toMatch(/const micLive = handsFree \|\| earState !== "off" \|\| !!lecture;/);
    expect(app).toMatch(/\{micLive && !answering && \(\s*<button\s+className=\{`mic-live/);
  });
});

describe("the words that always stop Milo", () => {
  it("quit", () => {
    for (const t of ["Milo, quit", "quit", "Hey Milo quit.", "close Milo", "quit Milo", "Milo, shut down", "turn off", "please quit now"]) expect(controlWords(t), t).toBe("quit");
  });
  it("stop listening", () => {
    for (const t of ["Milo, stop listening", "stop listening please", "mute", "mute yourself", "mic off", "turn off hands-free", "stop recording"]) expect(controlWords(t), t).toBe("mic_off");
  });
  it("listen again", () => {
    for (const t of ["start listening", "Milo, unmute", "turn on hands free", "mic on"]) expect(controlWords(t), t).toBe("mic_on");
  });
  it("not these (other apps, panels, quizzes, lock-in, stopping his voice)", () => {
    for (const t of ["quit Chrome", "close the tab", "close", "stop", "end quiz", "stop watching", "exit", "quit watching", "stop lock in", "close Messages", "turn off the lights", "what's a mute swan"])
      expect(controlWords(t), t).toBe(null);
  });
});
