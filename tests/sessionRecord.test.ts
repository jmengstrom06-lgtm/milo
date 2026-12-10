// The flight recorder's full record (src/main/sessionRecord.ts): off unless the Mac's owner turns it on, words
// kept, pictures / sound / secrets never, a week at most, and a file the replay can read back in order.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { full, KEEP_DAYS, MAX_FILE_BYTES, pruneOld, readRecord, recordOn, SessionRecord, startRecord } from "../src/main/sessionRecord";

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-rec-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("full record: what is kept", () => {
  it("words are kept whole (a replay needs them)", () => {
    const lesson = { ok: true, lesson: { topic: "Confidence interval", steps: [{ say: "First, find p-bar.", write: "p = 81/142" }] } };
    expect(full(lesson)).toEqual(lesson);
    expect(full(["why do we divide?", { lesson: true }])).toEqual(["why do we divide?", { lesson: true }]);
  });

  it("pictures and sound are kept as a size only, whatever they are called", () => {
    const b64 = "A".repeat(5000);
    expect(full({ jpeg: b64, shot: { b64, size: { w: 10 } }, wav: new ArrayBuffer(64), pcm: new Float32Array(8) })).toEqual({ jpeg: { chars: 5000 }, shot: { b64: { chars: 5000 }, size: { w: 10 } }, wav: { bytes: 64 }, pcm: { bytes: 32 } });
    expect(full({ anything: b64 })).toEqual({ anything: { chars: 5000 } }); // a long run with no spaces
    expect(full([new Uint8Array(3)])).toEqual([{ bytes: 3 }]);
  });

  it("secrets never land in the file", () => {
    const out = JSON.stringify(full({ apiKey: "sk-ant-abc123456789", token: "abcdefghijklmnopqrstuvwxyz", note: "my key is sk-ant-zzzzzzzzzzzz ok", cookie: "d2lSessionVal=abcdefghijk", jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop" }));
    expect(out).not.toMatch(/sk-ant-[a-z0-9]/);
    expect(out).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(out).not.toContain("d2lSessionVal=abcdefghijk");
    expect(out).not.toMatch(/eyJhbGci/);
  });

  it("review, Dec 9: secrets in links, after Bearer, under short secret keys, and sign-in channels are never kept", () => {
    const out = JSON.stringify(
      full({ feed: "https://d2l.tcu.edu/d2l/le/calendar/feed/user/feed.ics?token=a8f3b2c1d4e5f6a7b8c9", h: "Bearer abc123def456", d: "Token 0123456789abcdef0123456789abcdef01234567", password: "hunter2", Authorization: "Bearer x" })
    );
    expect(out).not.toMatch(/a8f3b2c1|abc123def456|0123456789abcdef|hunter2/);
    expect(out).toContain("token=(scrubbed)");
    // ordinary words are not credentials (a replay needs the student's real words)
    expect(full("Basic accounting says assets equal liabilities plus equity. Token economies are a topic.")).toBe("Basic accounting says assets equal liabilities plus equity. Token economies are a topic.");
    // (re-review, Dec 9: short credentials are still scrubbed; ordinary words still kept)
    for (const [inp, out] of [
      ["Authorization: Basic dXNlcjpwYXNz", "Authorization: Basic (scrubbed)"], // gitleaks:allow (made-up test values)
      ["Bearer abc.def.ghi", "Bearer (scrubbed)"], // gitleaks:allow (made-up test values)
      ["Bearer sk-proj-abc", "Bearer (scrubbed)"], // gitleaks:allow (made-up test values)
      ["Bearer abcdefghij", "Bearer (scrubbed)"], // gitleaks:allow (made-up test values)
      ["Token abc123", "Token (scrubbed)"], // gitleaks:allow (made-up test values)
      ["Token 1234567890abcdef", "Token (scrubbed)"], // gitleaks:allow (made-up test values)
      ["authorization: bearer abc123def456ghi", "authorization: bearer (scrubbed)"], // gitleaks:allow (made-up test values)
      ["a basic understanding of bearer bonds", "a basic understanding of bearer bonds"],
      ["the bearer of bad news", "the bearer of bad news"],
      ["Token ring networks in 2024", "Token ring networks in 2024"], // gitleaks:allow (made-up test values)
    ]) expect(full(inp), inp).toBe(out);
    expect(JSON.stringify(full("x sb_secret_abcdefghijkl ya29.abcdefghijklmnop AIzaSyA1234567890abcdef bearer abc123def456ghi #client_secret=zz9"))).not.toMatch(/abcdefghijkl|ya29\.abcdefghij|SyA123|abc123def|zz9/);
    const dir2 = path.join(dir, "record");
    const r = new SessionRecord(dir2, "sec", "0.0.0");
    r.ask("milo:account-verify", ["jake@example.com", "482913"], { ok: true }, 5);
    r.ask("milo:d2l-feed-url", ["https://d2l.tcu.edu"], "https://x/feed.ics?token=zzz", 5);
    const text = fs.readFileSync(r.file, "utf8");
    expect(text).not.toMatch(/482913|jake@example\.com|zzz/);
    expect(text).toContain('"args":"(not kept)"');
  });

  it("review, Dec 9: a value that throws never breaks the call being recorded", () => {
    const r = new SessionRecord(path.join(dir, "record"), "throw", "0.0.0");
    const bad = { get boom() { throw new Error("no"); } };
    expect(() => r.ask("milo:route", [bad], bad, 1)).not.toThrow();
    expect(() => r.tell("milo:talk", [bad])).not.toThrow();
    expect(() => r.push("milo:x", [bad])).not.toThrow();
    r.tell("milo:talk", ["after"]);
    expect(readRecord(r.file).some((l) => l.k === "tell")).toBe(true);
  });

  it("odd values never throw", () => {
    const loop: Record<string, unknown> = {};
    let o = loop;
    for (let i = 0; i < 40; i++) o = o.next = {};
    expect(() => full(loop)).not.toThrow();
    expect(full(undefined)).toBeNull();
    expect(full(() => 1)).toBeNull();
    expect(full(new Error("boom"))).toEqual({ error: "boom" });
    expect((full("x".repeat(10) + " " + "y".repeat(300_000)) as string).length).toBeLessThan(200_100);
  });
});

describe("full record: on only when the owner says so, and a week at most", () => {
  it("off by default; on with the switch file or the environment", () => {
    expect(recordOn(dir, {})).toBe(false);
    expect(startRecord(dir, "s1", "0.0.0", {})).toBeNull();
    expect(fs.existsSync(path.join(dir, "record", "rec-s1.jsonl"))).toBe(false);
    fs.writeFileSync(path.join(dir, "record.on"), "on");
    expect(recordOn(dir, {})).toBe(true);
    expect(recordOn(path.join(dir, "nope"), { MILO_RECORD_SESSION: "1" })).toBe(true);
  });

  it("the smoke test never records because a switch file happens to be there", () => {
    fs.writeFileSync(path.join(dir, "record.on"), "on");
    expect(recordOn(dir, { MILO_SMOKE: "1" })).toBe(false);
    expect(recordOn(dir, { MILO_SMOKE: "1", MILO_RECORD_SESSION: "1" })).toBe(true);
  });

  it("week-old files are deleted at launch even when recording is off; newer ones and other files stay", () => {
    const rdir = path.join(dir, "record");
    fs.mkdirSync(rdir);
    const now = Date.now();
    const mk = (name: string, daysOld: number) => {
      const p = path.join(rdir, name);
      fs.writeFileSync(p, "{}\n");
      const t = new Date(now - daysOld * 86_400_000);
      fs.utimesSync(p, t, t);
    };
    mk("rec-old.jsonl", KEEP_DAYS + 1);
    mk("rec-new.jsonl", KEEP_DAYS - 1);
    mk("notes.txt", 30);
    expect(startRecord(dir, "s2", "0.0.0", {})).toBeNull(); // off
    expect(fs.readdirSync(rdir).sort()).toEqual(["notes.txt", "rec-new.jsonl"]);
    expect(pruneOld(path.join(dir, "missing"))).toBe(0);
  });
});

describe("full record: the file", () => {
  it("everything asked, told and pushed is there in order, and reads back", () => {
    const r = new SessionRecord(path.join(dir, "record"), "s3", "0.2.99");
    r.tell("milo:context-set", [{ app: "Chrome" }]);
    r.ask("milo:route", ["go to part c", { lesson: true }], { kind: "lesson", action: "part", part: "C" }, 412);
    r.push("milo:look-progress", [{ kind: "captured", early: true }]);
    r.ask("milo:look", ["teach", "do 37", null], { error: "boom" }, 9, true);
    r.flag("he skipped part B");
    const lines = readRecord(r.file);
    expect(lines.map((l) => l.k)).toEqual(["start", "tell", "ask", "push", "ask", "flag"]);
    expect(lines.map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(lines[2]).toMatchObject({ ch: "milo:route", args: ["go to part c", { lesson: true }], out: { kind: "lesson", part: "C" }, took: 412 });
    expect(lines[4]).toMatchObject({ crashed: true });
    expect(lines[5]).toMatchObject({ note: "he skipped part B" });
    for (let i = 1; i < lines.length; i++) expect(lines[i].ms).toBeGreaterThanOrEqual(lines[i - 1].ms);
    if (process.platform !== "win32") expect(fs.statSync(r.file).mode & 0o077).toBe(0); // this user only
  });

  it("review, Dec 9: a session file stops growing at its size limit", () => {
    const r = new SessionRecord(path.join(dir, "record"), "big", "0.0.0");
    (r as unknown as { bytes: number }).bytes = MAX_FILE_BYTES - 10;
    r.tell("milo:talk", ["x".repeat(100)]);
    r.tell("milo:talk", ["more"]);
    const lines = readRecord(r.file);
    expect(lines[lines.length - 1].k).toBe("full");
    expect(lines.filter((l) => l.k === "tell").length).toBe(0);
  });

  it("a torn last line (the app was killed) does not spoil the rest", () => {
    const r = new SessionRecord(path.join(dir, "record"), "s4", "0.2.99");
    r.tell("milo:talk", ["hi"]);
    fs.appendFileSync(r.file, '{"n":3,"ms":5,"k":"ask","ch":"milo:ro');
    expect(readRecord(r.file).length).toBe(2);
  });

  it("recording can never break Milo: a folder that vanishes stops it quietly", () => {
    const r = new SessionRecord(path.join(dir, "record"), "s5", "0.2.99");
    fs.rmSync(path.join(dir, "record"), { recursive: true, force: true });
    expect(() => r.ask("milo:route", ["x"], {}, 1)).not.toThrow();
    expect(() => r.tell("milo:talk", ["x"])).not.toThrow();
  });
});

describe("full record: wired into the app", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.ts"), "utf8");
  it("nothing in the recorder reaches the network", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/main/sessionRecord.ts"), "utf8");
    expect(src).not.toMatch(/fetch\(|https?:\/\/|XMLHttpRequest|WebSocket/);
    expect([...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]).sort()).toEqual(["node:fs", "node:path"]);
  });
  it("it records only when started (the owner's switch), skips frame-by-frame sound, and keeps the flag", () => {
    expect(main).toContain("const rec = startRecord(LOG_DIR, logStamp, app.getVersion());");
    expect(main).toMatch(/REC_SKIP = new Set\(\[[^\]]*"milo:wake-feed"[^\]]*"milo:flux-audio"/);
    expect(main).toContain("rec?.flag(");
    expect(main).toContain("if (rec && !REC_SKIP.has(channel)) rec.ask(channel, args, out, ms);");
  });
});
