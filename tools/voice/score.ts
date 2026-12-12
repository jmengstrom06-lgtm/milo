// Voice test runner, part 1: plays every recorded clip (tools/voice, npm run voice:record) through Milo's REAL
// on-device listening decisions and scores what he would do with it. $0, no network, nothing leaves the machine.
//
//   npx vite-node --config vitest.config.ts tools/voice/score.ts -- <speaker folder> [--whisper <whisper-cli>] [--model <ggml .bin>] [--out <dir>]
//
// For each clip:
//   1. The wake engine (src/main/wakeEngine.ts, the shipped model) hears it frame by frame, as the mic does.
//   2. The on-device check (src/main/wakeGate.ts checkWake, with the same whisper.cpp build and model as Milo)
//      decides: the name heard, a lesson control heard, a no-name lesson line let through ("said:"), or nothing.
//   3. That is compared with what the line should do (clips.json `expect`).
// Lesson lines are checked the way the app asks during a lesson: controls with a lesson open, questions and replies
// as lines said over him / right after him, judged against a made-up lesson's own words.
//
// The report has the script's words and what was heard. It stays beside the clips (never in the repo): the clips
// are the speaker's voice.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { Decider, WakeDetector, readWakeConfig, type WakeHit } from "../../src/main/wakeEngine";
import { checkWake, type CommandCtx, type WakeResult } from "../../src/main/wakeGate";
import { transcribeLocal } from "../../src/main/whisper";
import { scorerFor } from "../wakeword/evalClips";
import { springProblems } from "../../evals/materials/spring/problems";

const SR = 16000;
const FRAME = 1024;

export type Clip = { id: string; setup: "near" | "far" | "noisy"; text: string; kind: string; expect: string; lesson: boolean; file: string; seconds: number; rate: number };
export type ClipResult = Clip & {
  engine: { hit: "strict" | "unsure" | null; peak: number };
  check: WakeResult | "skipped";
  heard: string;
  pass: boolean;
  why: string;
  ms: number;
};

/** A 16-bit mono WAV (any rate) as 16 kHz floats. Linear resampling: enough for speech. (pure) */
export function wavTo16k(buf: Buffer): Float32Array {
  let at = 12;
  let rate = SR;
  let data: { at: number; size: number } | null = null;
  while (at + 8 <= buf.length) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === "fmt ") rate = buf.readUInt32LE(at + 12);
    if (id === "data") {
      data = { at: at + 8, size: Math.min(size, buf.length - at - 8) };
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (!data) throw new Error("not a WAV");
  const n = Math.floor(data.size / 2);
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) src[i] = buf.readInt16LE(data.at + i * 2) / 32768;
  if (rate === SR) return src;
  const out = new Float32Array(Math.floor((n * SR) / rate));
  const step = rate / SR;
  for (let i = 0; i < out.length; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const f = x - j;
    out[i] = (src[j] ?? 0) * (1 - f) + (src[j + 1] ?? src[j] ?? 0) * f;
  }
  return out;
}

/** 16 kHz floats as a 16-bit WAV. (pure) */
export function encodeWav16k(x: Float32Array): Buffer {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}

/** The made-up lesson a no-name line is judged against (the lesson's own words, as the app gives them). */
export const LESSON_ABOUT = ["Adjusting entries, depreciation, inventory cost flow and channel margins.", ...["acct-adjusting", "acct-inventory", "mark-channel-breakeven"].map((id) => springProblems.find((p) => p.id === id)!.text)].join(" ");

/** How the app would ask about this line (null = not during a lesson). (pure) */
export function ctxFor(c: Clip): CommandCtx | null {
  // (a few lesson controls were recorded with lesson:false in the line list, e.g. "no, I said part C": a line whose
  //  expected result is a lesson move can only happen with a lesson up, so it is checked that way)
  if (!c.lesson && !c.expect.startsWith("lesson:")) return null;
  if (c.kind === "reply") return { lesson: true, waiting: true, barged: true, about: LESSON_ABOUT };
  // questions and "explain that again" come in as lines said over him; plain controls as controls
  if (c.expect === "lesson:question" || c.expect === "lesson:explain_again" || c.expect === "lesson:do_it" || c.expect === "lesson:skip" || c.expect === "lesson:restart") return { lesson: true, waiting: false, barged: true, about: LESSON_ABOUT };
  return { lesson: true, waiting: false };
}

const woke = (r: string) => r === "woke" || r === "woke_alone" || r === "woke_fuzzy";
const CMD: Record<string, string> = { "lesson:next": "cmd:next", "lesson:back": "cmd:back", "lesson:repeat": "cmd:repeat", "lesson:stop": "cmd:stop", "lesson:resume": "cmd:resume" };

/** Did Milo do the right thing with this line? (pure) */
export function judge(c: Clip, r: WakeResult | "skipped"): { pass: boolean; why: string } {
  const named = /\bmilo\b/i.test(c.text);
  if (c.expect === "ignore") return woke(String(r)) || String(r).startsWith("cmd:") || String(r).startsWith("said:") ? { pass: false, why: "acted on talk that was not for him" } : { pass: true, why: "ignored" };
  if (named) return woke(String(r)) ? { pass: true, why: "heard his name" } : { pass: false, why: "missed his name" };
  if (c.expect in CMD) return r === CMD[c.expect] ? { pass: true, why: "control heard" } : String(r).startsWith("said:") ? { pass: true, why: "went on as a lesson line (the lesson decides)" } : { pass: false, why: `control not heard (${r})` };
  const part = /^lesson:part:([A-H])$/.exec(c.expect);
  if (part) return r === `cmd:part:${part[1]}` || r === `cmd:only:${part[1]}` ? { pass: true, why: "part heard" } : String(r).startsWith("said:") ? { pass: true, why: "went on as a lesson line (the lesson decides)" } : { pass: false, why: `part not heard (${r})` };
  // (a question taken as a control, e.g. "stop", is wrong: he'd stop instead of answering. Dec 10 review)
  if (c.lesson && c.expect === "lesson:question" && String(r).startsWith("cmd:")) return { pass: false, why: `question taken as a control (${r})` };
  if (c.lesson) return String(r).startsWith("said:") || String(r).startsWith("cmd:") ? { pass: true, why: "let through as a lesson line" } : { pass: false, why: `dropped on the Mac (${r})` };
  return { pass: false, why: `no rule for ${c.expect}` };
}

/** Word error rate of what was heard against the script. (pure) */
export function wer(said: string, heard: string): number {
  const w = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  const a = w(said), b = w(heard);
  if (!a.length) return b.length ? 1 : 0;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length] / a.length;
}

async function engineOn(x: Float32Array, score: (m: Float32Array) => Promise<number>, th: { strict: number; unsure: number }) {
  const det = new WakeDetector(score, th);
  det.keepTrace = true;
  const padded = new Float32Array(x.length + SR * 2);
  padded.set(x, SR); // a second of quiet on each side, as in a real room
  let hit: WakeHit | null = null;
  for (let i = 0; i + FRAME <= padded.length; i += FRAME) {
    const h = await det.feed(padded.subarray(i, i + FRAME), i);
    if (h && !hit) hit = h;
  }
  return { hit: hit?.kind ?? null, peak: det.trace.reduce((m, t) => Math.max(m, t.s), 0) };
}

function render(rs: ClipResult[], when: string): string {
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
  const rows = (pick: (r: ClipResult) => string) => {
    const g = new Map<string, ClipResult[]>();
    for (const r of rs) g.set(pick(r), [...(g.get(pick(r)) ?? []), r]);
    return [...g].map(([k, v]) => `| ${k} | ${v.filter((r) => r.pass).length} of ${v.length} | ${pct(v.filter((r) => r.pass).length, v.length)} |`).join("\n");
  };
  const named = rs.filter((r) => /\bmilo\b/i.test(r.text));
  const ign = rs.filter((r) => r.expect === "ignore");
  const lines = [
    `# Milo voice test: ${when}`,
    "",
    `**${rs.filter((r) => r.pass).length} of ${rs.length} clips right (${pct(rs.filter((r) => r.pass).length, rs.length)}).**`,
    "",
    `- Heard his name: ${named.filter((r) => r.pass).length} of ${named.length}. Wake engine alone fired on ${named.filter((r) => r.engine.hit).length} of them.`,
    `- Ignored side talk: ${ign.filter((r) => r.pass).length} of ${ign.length}. Wake engine fired on ${ign.filter((r) => r.engine.hit).length} of them (the on-Mac check is the final say).`,
    `- Average word error of the on-Mac transcript: ${pct(rs.reduce((s, r) => s + wer(r.text, r.heard), 0), rs.length)}.`,
    `- Average check time: ${Math.round(rs.reduce((s, r) => s + r.ms, 0) / Math.max(1, rs.length))} ms (this machine, not the Mac).`,
    "",
    "| Setup | Right | |",
    "|---|---|---|",
    rows((r) => r.setup),
    "",
    "| Kind | Right | |",
    "|---|---|---|",
    rows((r) => r.expect.replace(/^job:.*/, "job (named)").replace(/^lesson:part:.*/, "lesson:part")),
    "",
    "## Wrong",
    "",
    ...rs.filter((r) => !r.pass).map((r) => `- **${r.id}** (${r.setup}): said "${r.text}", heard "${r.heard}" -> ${r.check}. ${r.why}. Engine: ${r.engine.hit ?? "no hit"} (peak ${r.engine.peak.toFixed(2)}).`),
  ];
  return lines.join("\n") + "\n";
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const opt = (n: string) => {
    const i = args.indexOf(`--${n}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dir = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
  if (!dir) throw new Error("usage: score.ts <speaker folder> [--whisper bin] [--model file] [--out dir]");
  const clips = (JSON.parse(fs.readFileSync(path.join(dir, "clips.json"), "utf8")) as Clip[]).filter((c) => fs.existsSync(path.join(dir, c.file)));
  const bin = opt("whisper");
  const model = opt("model");
  const out = opt("out") ?? dir;
  const wakeDir = path.join(__dirname, "../../assets/wake");
  const cfg = readWakeConfig(wakeDir);
  const sc = await scorerFor(path.isAbsolute(cfg.model) ? cfg.model : path.join(wakeDir, cfg.model));
  const heardBy = new Map<string, string>();
  const local = {
    ready: () => !!bin && !!model,
    run: async (file: string, seconds: number, timeoutMs: number, quick?: boolean) => {
      const text = await transcribeLocal(file, { bin: bin!, model: model!, threads: Math.min(4, os.cpus().length), seconds, timeoutMs: Math.max(timeoutMs, 30_000), quick });
      heardBy.set(file, text);
      lastHeard = text;
      return text;
    },
  };
  let lastHeard = "";
  const results: ClipResult[] = [];
  for (const c of clips) {
    const x = wavTo16k(fs.readFileSync(path.join(dir, c.file)));
    const engine = await engineOn(x, sc.score, { strict: cfg.strict, unsure: cfg.unsure });
    let check: WakeResult | "skipped" = "skipped";
    let ms = 0;
    lastHeard = "";
    if (bin && model) {
      const t0 = Date.now();
      check = await checkWake(encodeWav16k(x), { local: local as never, timeoutMs: 60_000 }, ctxFor(c));
      ms = Date.now() - t0;
    }
    const j = check === "skipped" ? { pass: false, why: "no on-Mac check (no whisper given)" } : judge(c, check);
    results.push({ ...c, engine, check, heard: lastHeard, pass: j.pass, why: j.why, ms });
    process.stdout.write(`${j.pass ? "." : "x"}`);
  }
  await sc.release();
  const when = new Date().toISOString().slice(0, 16).replace("T", " ");
  fs.mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  fs.writeFileSync(path.join(out, `voice-report-${stamp}.json`), JSON.stringify(results, null, 1));
  fs.writeFileSync(path.join(out, `voice-report-${stamp}.md`), render(results, when));
  console.log(`\n${results.filter((r) => r.pass).length} of ${results.length} right. Report: ${path.join(out, `voice-report-${stamp}.md`)}`);
}

if (!process.env.VITEST) main().catch((e) => {
  console.error(e);
  process.exit(1);
});

export { Decider };
