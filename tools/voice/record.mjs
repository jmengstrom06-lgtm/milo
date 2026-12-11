// Voice recording screen for Milo's voice tests:  npm run voice:record   (or: npm run voice:record -- --speaker sam)
//
// Opens a page in your browser that shows one line at a time. Press Space, read it, press Space. Each line is
// saved as a WAV file on THIS Mac only, in ~/Milo Logs/voice/<speaker>/<setup>/, with a list of what each clip
// says (clips.json). Nothing is uploaded, and nothing here goes in the repo. Quit any time and run it again: it
// picks up where you left off.
//
// The page is served on 127.0.0.1 only, and refuses any other host name, so no other site or computer can reach
// it. The clips are raw (no echo or noise cleanup): Milo's own listening does that when they are played to him.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SETUPS, voiceLines } from "./lines.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 8 * 1024 * 1024;

/** Is this a WAV this tool accepts: PCM, one channel, 16-bit, 16 to 48 kHz, 0.3 to 20 s? (pure) */
export function checkWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return { ok: false, why: "not a WAV" };
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return { ok: false, why: "not a WAV" };
  let at = 12;
  let fmt = null;
  let data = null;
  while (at + 8 <= buf.length) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= buf.length) fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === "data") {
      data = { at: body, size: Math.min(size, buf.length - body) };
      break;
    }
    at = body + size + (size % 2);
  }
  if (!fmt || !data) return { ok: false, why: "not a WAV" };
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.bits !== 16) return { ok: false, why: "must be 16-bit mono PCM" };
  if (fmt.rate < 16000 || fmt.rate > 48000) return { ok: false, why: "sample rate must be 16 to 48 kHz" };
  const seconds = data.size / 2 / fmt.rate;
  if (seconds < 0.3) return { ok: false, why: "too short" };
  if (seconds > 20) return { ok: false, why: "too long" };
  return { ok: true, rate: fmt.rate, seconds: +seconds.toFixed(2) };
}

/** A speaker name that is safe as a folder name. (pure) */
export const speakerOk = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,29}$/.test(s);

/** Only this computer, by its own name for itself, may use the page (no other site can reach it through DNS). (pure) */
export function hostOk(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/** The recording store for one speaker: where files go and the list of what is recorded. */
export function store(root, speaker) {
  if (!speakerOk(speaker)) throw new Error("bad speaker name");
  const dir = path.join(root, speaker);
  const manifest = path.join(dir, "clips.json");
  const read = () => {
    try {
      const v = JSON.parse(fs.readFileSync(manifest, "utf8"));
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  return {
    dir,
    manifest,
    done: () => read().map((c) => c.id),
    save(line, wav, info) {
      const sub = path.join(dir, line.setup);
      fs.mkdirSync(sub, { recursive: true, mode: 0o700 });
      const file = path.join(sub, `${line.id}.wav`);
      const tmp = `${file}.part`;
      fs.writeFileSync(tmp, wav, { mode: 0o600 });
      fs.renameSync(tmp, file);
      const list = read().filter((c) => c.id !== line.id);
      list.push({ id: line.id, setup: line.setup, text: line.text, kind: line.kind, expect: line.expect, lesson: !!line.lesson, file: path.relative(dir, file), seconds: info.seconds, rate: info.rate, speaker, recordedAt: new Date().toISOString() });
      list.sort((a, b) => voiceLines.findIndex((l) => l.id === a.id) - voiceLines.findIndex((l) => l.id === b.id));
      fs.writeFileSync(`${manifest}.part`, JSON.stringify(list, null, 1), { mode: 0o600 });
      fs.renameSync(`${manifest}.part`, manifest);
      return path.relative(dir, file);
    },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > MAX_BODY) {
        reject(new Error("too big"));
        req.destroy();
      } else parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

/** The server. root = where recordings go (default ~/Milo Logs/voice). */
export function startServer({ root = path.join(os.homedir(), "Milo Logs", "voice"), speaker = "jake", port = 4400 } = {}) {
  const st = store(root, speaker);
  const page = fs.readFileSync(path.join(HERE, "page.html"), "utf8");
  const byId = new Map(voiceLines.map((l) => [l.id, l]));
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const p = server.address().port;
    if (!hostOk(req.headers.host, p)) return send(403, { ok: false, why: "local only" });
    try {
      const url = new URL(req.url, `http://127.0.0.1:${p}`);
      if (req.method === "GET" && url.pathname === "/") return send(200, page, "text/html; charset=utf-8");
      if (req.method === "GET" && url.pathname === "/state") return send(200, { speaker, folder: st.dir, setups: SETUPS, lines: voiceLines, done: st.done() });
      if (req.method === "POST" && url.pathname.startsWith("/clip/")) {
        const origin = req.headers.origin;
        if (origin && !hostOk(origin.replace(/^https?:\/\//, ""), p)) return send(403, { ok: false, why: "local only" });
        const line = byId.get(decodeURIComponent(url.pathname.slice(6)));
        if (!line) return send(404, { ok: false, why: "no such line" });
        const wav = await readBody(req);
        const v = checkWav(wav);
        if (!v.ok) return send(400, v);
        const file = st.save(line, wav, v);
        return send(200, { ok: true, file, seconds: v.seconds, done: st.done().length, of: voiceLines.length });
      }
      return send(404, { ok: false, why: "not found" });
    } catch (e) {
      return send(500, { ok: false, why: String(e?.message ?? e).slice(0, 200) });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/`, store: st }));
  });
}

// ---------- run from the command line ----------
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
  };
  const speaker = arg("speaker", "jake").toLowerCase();
  if (!speakerOk(speaker)) {
    console.error("Speaker name: lowercase letters, numbers and dashes only (for example: --speaker sam).");
    process.exit(1);
  }
  const tryPort = async (p) => {
    try {
      return await startServer({ speaker, port: p });
    } catch (e) {
      if (e?.code === "EADDRINUSE" && p < 4410) return tryPort(p + 1);
      throw e;
    }
  };
  const { url, store: st } = await tryPort(Number(arg("port", "4400")));
  console.log(`\nMilo voice recording for "${speaker}"`);
  console.log(`  Open: ${url}`);
  console.log(`  Clips are saved on this Mac only, in: ${st.dir}`);
  console.log(`  ${st.done().length} of ${voiceLines.length} lines recorded so far.`);
  console.log("  Press Control + C here when you are done.\n");
  if (process.platform === "darwin") execFile("open", [url], () => {});
}
