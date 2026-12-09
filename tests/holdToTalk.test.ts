// Hold the right Option key to talk (Jake, Dec 9): the native helper's key events reach the app, a tap or a
// shortcut sends nothing, and the helper only ever watches modifier keys.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: false, getAppPath: () => "/nope", on: () => {} } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

describe("the native helper's own events", () => {
  it("reach listeners, replies still resolve, and the watch is asked for again after every start", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-hands-"));
    const bin = path.join(dir, "fake-hands");
    // a stand-in helper: answers each request, and after "ptt" reports the key going down then up
    fs.writeFileSync(
      bin,
      `#!${process.execPath}\nconst rl=require("node:readline").createInterface({input:process.stdin});\nrl.on("line",(l)=>{const m=JSON.parse(l);console.log(JSON.stringify({id:m.id,ok:true}));if(m.cmd==="ptt"){console.log(JSON.stringify({id:null,event:"ptt",down:true}));console.log(JSON.stringify({id:null,event:"ptt",down:false,cancel:true}));}});\n`,
      { mode: 0o755 }
    );
    const plat = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    process.env.MILO_HANDS_BIN = bin;
    try {
      const n = await import("../src/main/native");
      const events: unknown[] = [];
      let starts = 0;
      n.onNativeEvent((e) => events.push(e));
      n.onNativeStart(() => starts++);
      const r = await n.native("ptt", { on: true }, 3000);
      expect(r).toMatchObject({ ok: true });
      await new Promise((res) => setTimeout(res, 200));
      expect(events).toEqual([
        { id: null, event: "ptt", down: true },
        { id: null, event: "ptt", down: false, cancel: true },
      ]);
      expect(starts).toBe(1);
      n.stopNative();
    } finally {
      Object.defineProperty(process, "platform", plat);
      delete process.env.MILO_HANDS_BIN;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the helper watches modifier keys only", () => {
  const swift = fs.readFileSync(path.join(__dirname, "../native/hands.swift"), "utf8");
  const ptt = swift.slice(swift.indexOf("// ---- hold the right Option key to talk"), swift.indexOf("// ---- requests"));
  it("a listen-only tap on flagsChanged events, the right Option key's own code, nothing else", () => {
    expect(ptt).toContain("let mask = CGEventMask(1 << CGEventType.flagsChanged.rawValue)");
    expect(ptt).toContain("options: .listenOnly");
    expect(ptt).not.toMatch(/keyDown|keyUp|keyboardGetUnicodeString|characters/);
    expect(ptt).toContain("let kRightOption: Int64 = 61");
    // another modifier while it is held cancels (a shortcut, not talking)
    expect(ptt).toContain('reply(nil, ["event": "ptt", "down": false, "cancel": true])');
    // no permission: it says so instead of failing silently
    expect(ptt).toContain('return "accessibility"');
  });
});

describe("in the app", () => {
  const app = fs.readFileSync(path.join(__dirname, "../src/renderer/App.tsx"), "utf8");
  const h = app.slice(app.indexOf("window.milo.onPtt("), app.indexOf("[talk]\n  );", app.indexOf("window.milo.onPtt(")));
  it("down starts listening (stopping him first); a tap or a shortcut sends nothing; letting go sends", () => {
    expect(h).toContain('if (e.mode !== "once") talk();');
    expect(h).toContain("if (cancel || held < 250) {");
    expect(h).toContain("e.cancelOnce();");
    expect(h).toContain('if (e.mode === "once") e.flush();');
    const main = fs.readFileSync(path.join(__dirname, "../src/main/main.ts"), "utf8");
    expect(main).toContain('if (e.event !== "ptt" || isPaused()) return;');
  });
});
