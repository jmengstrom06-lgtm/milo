// The voice recording screen (tools/voice): the lines are right, and the clips land only on this Mac, in the
// right place, and only from this Mac.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain JS tool
import { SETUPS, voiceLines } from "../tools/voice/lines.mjs";
// @ts-expect-error plain JS tool
import { checkWav, hostOk, speakerOk, startServer } from "../tools/voice/record.mjs";
import { springProblems } from "../evals/materials/spring/problems";

type Line = { id: string; setup: string; text: string; kind: string; expect: string; lesson?: boolean };
const L = voiceLines as Line[];

const wav = (seconds: number, rate = 48000, opts: { channels?: number; bits?: number; format?: number } = {}) => {
  const channels = opts.channels ?? 1, bits = opts.bits ?? 16, n = Math.round(seconds * rate) * channels * (bits / 8);
  const b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(opts.format ?? 1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * (bits / 8), 28); b.writeUInt16LE(channels * (bits / 8), 32); b.writeUInt16LE(bits, 34);
  b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 44; i + 1 < b.length; i += 2) b.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), i);
  return b;
};

describe("voice lines", () => {
  it("150 lines: 100 at the laptop, 25 across the room, 25 with music on; ids unique and safe as file names", () => {
    expect(L.length).toBe(150);
    expect(L.filter((l) => l.setup === "near").length).toBe(100);
    expect(L.filter((l) => l.setup === "far").length).toBe(25);
    expect(L.filter((l) => l.setup === "noisy").length).toBe(25);
    expect(new Set(L.map((l) => l.id)).size).toBe(150);
    for (const l of L) expect(l.id).toMatch(/^(near|far|noisy)-\d{3}-[a-z0-9-]+$/);
    expect(Object.keys(SETUPS).sort()).toEqual(["far", "near", "noisy"]);
  });

  it("every line says what Milo should do with it", () => {
    const ok = /^(wake|ignore|refuse|lesson:(next|back|repeat|stop|resume|restart|skip|question|explain_again|do_it|part:[A-H])|reply:(yes|wait)|job:(homework_screen|homework_d2l|tutor|study_guide|paper|research|deadlines)|control:(stop|never_mind|capabilities))$/;
    for (const l of L) expect(l.expect, l.text).toMatch(ok);
    // the name is in every line he should act on with no lesson open; never in a line he must ignore
    for (const l of L) {
      const named = /\bmilo\b/i.test(l.text);
      if (l.expect === "ignore") expect(named, l.text).toBe(false);
      if (l.expect === "wake" || l.kind === "job" || l.expect === "refuse" || l.kind === "control") expect(named || l.text.startsWith("Okay, back"), l.text).toBe(true);
    }
    // a spread of every kind, at the laptop
    const kinds = new Set(L.filter((l) => l.setup === "near").map((l) => l.kind));
    for (const k of ["wake", "ignore", "lesson", "reply", "job", "refuse", "control"]) expect(kinds.has(k), k).toBe(true);
    const jobs = new Set(L.filter((l) => l.kind === "job").map((l) => l.expect));
    expect(jobs.size).toBe(7);
  });

  it("never names a held-out problem (those are for the final gate only), and has no em dashes", () => {
    const held = springProblems.filter((p) => p.held).map((p) => p.number);
    for (const l of L) {
      for (const n of held) expect(l.text, l.text).not.toMatch(new RegExp(`\\b(problem|number) ${n}\\b`, "i"));
      expect(l.text).not.toMatch(/—/);
    }
  });
});

describe("voice recording server", () => {
  let root = "";
  let srv: { server: import("node:http").Server; url: string } | null = null;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "milo-voice-"));
    srv = await startServer({ root, speaker: "jake", port: 0 });
  });
  afterEach(async () => {
    await new Promise((r) => srv!.server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("accepts only 16-bit mono PCM WAVs between 0.3 and 20 seconds", () => {
    expect(checkWav(wav(2))).toMatchObject({ ok: true, rate: 48000, seconds: 2 });
    expect(checkWav(wav(2, 16000)).ok).toBe(true);
    expect(checkWav(wav(0.1)).ok).toBe(false);
    expect(checkWav(wav(25)).ok).toBe(false);
    expect(checkWav(wav(2, 48000, { channels: 2 })).ok).toBe(false);
    expect(checkWav(wav(2, 48000, { bits: 8 })).ok).toBe(false);
    expect(checkWav(wav(2, 8000)).ok).toBe(false);
    expect(checkWav(Buffer.from("hello")).ok).toBe(false);
    expect(checkWav(Buffer.from("<html>" + "x".repeat(100))).ok).toBe(false);
  });

  it("speaker names and host names are checked", () => {
    for (const s of ["jake", "sam-2", "a"]) expect(speakerOk(s)).toBe(true);
    for (const s of ["", "../x", "Jake", "a/b", "x".repeat(31), "-x"]) expect(speakerOk(s)).toBe(false);
    expect(hostOk("127.0.0.1:4400", 4400)).toBe(true);
    expect(hostOk("localhost:4400", 4400)).toBe(true);
    expect(hostOk("evil.example:4400", 4400)).toBe(false);
    expect(hostOk(undefined, 4400)).toBe(false);
  });

  it("a clip is saved under the speaker's folder by setup, with what it says in clips.json; a redo replaces it", async () => {
    const line = L[0];
    const post = (body: Buffer) => fetch(`${srv!.url}clip/${encodeURIComponent(line.id)}`, { method: "POST", body, headers: { "content-type": "audio/wav" } });
    const r = await (await post(wav(1.5))).json();
    expect(r).toMatchObject({ ok: true, done: 1, of: 150 });
    const file = path.join(root, "jake", line.setup, `${line.id}.wav`);
    expect(fs.existsSync(file)).toBe(true);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o077).toBe(0);
    await post(wav(2.5));
    const list = JSON.parse(fs.readFileSync(path.join(root, "jake", "clips.json"), "utf8"));
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ id: line.id, text: line.text, expect: line.expect, setup: line.setup, seconds: 2.5, speaker: "jake" });
    const state = await (await fetch(`${srv!.url}state`)).json();
    expect(state.done).toEqual([line.id]);
    expect(state.lines.length).toBe(150);
  });

  it("refuses an unknown line, a bad file, and any other host or site", async () => {
    const port = (srv!.server.address() as { port: number }).port;
    expect((await fetch(`${srv!.url}clip/..%2F..%2Fetc`, { method: "POST", body: wav(1) })).status).toBe(404);
    expect((await fetch(`${srv!.url}clip/${encodeURIComponent(L[0].id)}`, { method: "POST", body: Buffer.from("nope") })).status).toBe(400);
    const http = await import("node:http");
    const status = (headers: Record<string, string>, method = "GET", p = "/state") =>
      new Promise<number>((res) => {
        const q = http.request({ host: "127.0.0.1", port, path: p, method, headers }, (r) => (r.resume(), res(r.statusCode!)));
        q.end();
      });
    expect(await status({ host: `evil.example:${port}` })).toBe(403);
    expect(await status({ host: `127.0.0.1:${port}`, origin: "https://evil.example" }, "POST", `/clip/${encodeURIComponent(L[0].id)}`)).toBe(403);
    expect(fs.existsSync(path.join(root, "jake", "clips.json"))).toBe(false);
    // review: a request for "//" used to throw outside the try and stop the whole tool
    expect([400, 404, 500]).toContain(await status({ host: `127.0.0.1:${port}` }, "GET", "//"));
    expect((await fetch(`${srv!.url}state`)).status).toBe(200);
  });

  it("the server only listens on this Mac and uploads nothing", () => {
    expect((srv!.server.address() as { address: string }).address).toBe("127.0.0.1");
    const src = fs.readFileSync(path.join(__dirname, "../tools/voice/record.mjs"), "utf8");
    expect(src).not.toMatch(/fetch\(|https:\/\/|supabase/i);
    const page = fs.readFileSync(path.join(__dirname, "../tools/voice/page.html"), "utf8");
    expect(page).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/); // no outside address in the page
    expect(page).toContain("echoCancellation: false"); // raw clips: Milo's own listening does the cleanup
  });
});
