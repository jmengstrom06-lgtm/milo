// The wake word clip-set runner: streams the clip sets (tools/wakeword/make_clipset.py) through the REAL engine
// code (src/main/wakeEngine.ts + wakeFeatures.ts, onnxruntime-node, the shipped model) in 1024-sample frames, the
// way the mic sends them, and reports detection, false wakes per hour, latency and CPU.
//   npm run eval:wake -- <clipset dir> [--model assets/wake] [--pick] [--why] [--trace scores.json]   ($0: no network, no paid calls)
// --trace: use the scores tools/wakeword/fast_trace.py already made (same numbers, minutes instead of an hour).
// --pick (on the val set): choose the strict and unsure thresholds and write them to <model>/milo-wake.json.

import fs from "node:fs";
import path from "node:path";
import { CTX, Decider, WakeDetector, readWakeConfig, type Ort, type Thresholds, type WakeHit } from "../../src/main/wakeEngine";
import { NMEL } from "../../src/main/wakeFeatures";

const SR = 16000;
const FRAME = 1024;
type PosMeta = { end: number; form: string; text: string; voice: string; speed: number };
type NegSeg = { from: number; to: number; kind: string; text: string; voice: string };

/** Voice family for the report: "libritts_r_12" -> "libritts_r", "ls_1089" -> "ls", "af_nova" -> "af_nova". */
const family = (v: string) => (/_\d+$/.test(v) ? v.replace(/_\d+$/, "") : v);
/** Ordinary talk by real people is counted apart from the TTS voices; so are the phrases that are the same sounds
 *  as the name ("mylo", "my low", "mi lo": no model can tell those from "Milo" by ear). */
const kindOf = (g: NegSeg) => (g.kind === "neg_speech" && g.voice?.startsWith("ls_") ? "ordinary talk, real people" : g.kind === "neg_speech" ? "ordinary talk, TTS voices" : /^(mylo|my low|mi lo)$/i.test(g.text) ? "same sounds as the name (mylo, my low, mi lo)" : "near misses");

export function readWav(file: string): Float32Array {
  const b = fs.readFileSync(file);
  let o = 12;
  while (o < b.length - 8 && b.toString("ascii", o, o + 4) !== "data") o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 2;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(o + 8 + i * 2) / 32768;
  return x;
}

export async function scorerFor(modelFile: string): Promise<{ score: (m: Float32Array) => Promise<number>; release: () => Promise<void> }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ort = require("onnxruntime-node") as Ort;
  const s = await ort.InferenceSession.create(modelFile, { executionProviders: ["cpu"], intraOpNumThreads: 1, interOpNumThreads: 1, graphOptimizationLevel: "all" });
  return {
    score: async (mel) => Number(((await s.run({ mel: new ort.Tensor("float32", mel, [1, CTX, NMEL]) })).p.data as Float32Array)[0]),
    release: async () => void (await s.release?.()),
  };
}

/** Every 80 ms step's score over a recording, fed as the mic does (1024-sample frames). */
export async function trace(x: Float32Array, score: (m: Float32Array) => Promise<number>): Promise<{ steps: { s: number; at: number }[]; cpuMs: number }> {
  const d = new WakeDetector(score, { strict: 2, unsure: 2 }); // (no hits here: the trace is replayed below)
  d.keepTrace = true;
  const t0 = process.cpuUsage();
  for (let at = 0; at + FRAME <= x.length; at += FRAME) await d.feed(x.subarray(at, at + FRAME), at);
  const c = process.cpuUsage(t0);
  return { steps: d.trace, cpuMs: (c.user + c.system) / 1000 };
}

export function replay(steps: { s: number; at: number }[], th: Thresholds): WakeHit[] {
  const dec = new Decider(th);
  const out: WakeHit[] = [];
  for (const { s, at } of steps) {
    const h = dec.step(s, at);
    if (h) out.push(h);
  }
  return out;
}

/** Hits within [end - 300 ms, end + 1000 ms] of a name count as finding it; any other hit is a false wake. */
export function score(hits: WakeHit[], ends: number[], kinds: ("strict" | "unsure")[]) {
  const use = hits.filter((h) => kinds.includes(h.kind));
  const near = (h: WakeHit, e: number) => h.firedAt >= e - 0.3 * SR && h.firedAt <= e + 1.0 * SR;
  const found: (WakeHit | null)[] = ends.map((e) => use.find((h) => near(h, e)) ?? null);
  const extra = use.filter((h) => !ends.some((e) => near(h, e))).length;
  return { found, extra };
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--")) ?? "";
  const mi = args.indexOf("--model");
  const modelDir = mi >= 0 ? args[mi + 1] : path.join(__dirname, "..", "..", "assets", "wake");
  const pick = args.includes("--pick");
  if (!dir || !fs.existsSync(dir)) throw new Error("usage: npm run eval:wake -- <clipset dir> [--model dir] [--pick]");
  const cfgFile = path.join(modelDir, "milo-wake.json");
  const cfg = fs.existsSync(cfgFile) ? readWakeConfig(modelDir) : { strict: 0.9, unsure: 0.5, model: path.join(modelDir, "milo-wake.onnx") };
  const ti = args.indexOf("--trace");
  const pre = ti >= 0 ? (JSON.parse(fs.readFileSync(args[ti + 1], "utf8")) as Record<string, { pos: { s: number; at: number }[]; neg: { s: number; at: number }[] }>) : null;
  const { score: sc, release } = pre ? { score: async () => 0, release: async () => {} } : await scorerFor(cfg.model);
  const data: Record<string, { pos: { s: number; at: number }[]; neg: { s: number; at: number }[]; ends: number[]; meta: PosMeta[]; negS: number; segs: NegSeg[]; cpuMs: number; audioS: number }> = {};
  for (const cond of ["quiet", "noisy"]) {
    if (!fs.existsSync(path.join(dir, `${cond}_pos.wav`))) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(dir, `${cond}_pos.json`), "utf8")) as PosMeta[];
    const px = readWav(path.join(dir, `${cond}_pos.wav`));
    const nx = readWav(path.join(dir, `${cond}_neg.wav`));
    const p = pre ? { steps: pre[cond].pos, cpuMs: NaN } : await trace(px, sc);
    const n = pre ? { steps: pre[cond].neg, cpuMs: NaN } : await trace(nx, sc);
    const segFile = path.join(dir, `${cond}_neg.json`);
    const segs = fs.existsSync(segFile) ? (JSON.parse(fs.readFileSync(segFile, "utf8")) as NegSeg[]) : [];
    data[cond] = { pos: p.steps, neg: n.steps, ends: meta.map((m) => m.end), meta, negS: nx.length / SR, segs, cpuMs: p.cpuMs + n.cpuMs, audioS: (px.length + nx.length) / SR };
    console.log(`${cond}: ${meta.length} names, ${(nx.length / SR / 60).toFixed(1)} min without the name`);
  }
  await release();
  const conds = Object.keys(data);
  const evalAt = (th: Thresholds, kinds: ("strict" | "unsure")[]) => {
    let found = 0;
    let total = 0;
    let fa = 0;
    let hours = 0;
    const lat: number[] = [];
    const byForm: Record<string, [number, number]> = {};
    for (const c of conds) {
      const d = data[c];
      const r = score(replay(d.pos, th), d.ends, kinds);
      r.found.forEach((h, i) => {
        const f = `${d.meta[i].form} ${c} ${family(d.meta[i].voice)}`;
        byForm[f] = byForm[f] ?? [0, 0];
        byForm[f][1]++;
        if (h) {
          byForm[f][0]++;
          lat.push(((h.firedAt - d.ends[i]) / SR) * 1000);
        }
      });
      found += r.found.filter(Boolean).length;
      total += d.ends.length;
      fa += score(replay(d.neg, th), [], kinds).extra;
      hours += d.negS / 3600;
    }
    lat.sort((a, b) => a - b);
    const q = (p: number) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(p * lat.length))]) : NaN);
    return { rate: found / Math.max(1, total), found, total, fa, faPerHour: fa / Math.max(1e-9, hours), hours, p50: q(0.5), p90: q(0.9), min: q(0), max: q(0.999), byForm };
  };
  if (pick) {
    const grid = Array.from({ length: 99 }, (_, i) => (i + 1) / 100);
    // strict: as sure as it gets while still catching most names on its own; unsure: almost every name
    const strict = [...grid].reverse().find((t) => evalAt({ strict: t, unsure: t }, ["strict"]).rate >= 0.9) ?? 0.9;
    const unsure = [...grid].reverse().find((t) => t <= strict && evalAt({ strict, unsure: t }, ["strict", "unsure"]).rate >= 0.99) ?? Math.min(strict, 0.3);
    const out = { model: "milo-wake.onnx", strict, unsure, pickedOn: path.basename(dir), note: "strict: opens the line at once. unsure: whisper on this Mac confirms first." };
    fs.writeFileSync(cfgFile, JSON.stringify(out, null, 2) + "\n");
    console.log("picked", out);
    cfg.strict = strict;
    cfg.unsure = unsure;
  }
  const th = { strict: cfg.strict, unsure: cfg.unsure };
  const s = evalAt(th, ["strict"]);
  const all = evalAt(th, ["strict", "unsure"]);
  const u = evalAt(th, ["unsure"]);
  const cpu = conds.reduce((a, c) => a + data[c].cpuMs, 0) / 1000 / conds.reduce((a, c) => a + data[c].audioS, 0);
  console.log(`thresholds strict ${th.strict} unsure ${th.unsure}`);
  console.log(`detection, strict alone:        ${(s.rate * 100).toFixed(1)}% (${s.found}/${s.total})`);
  console.log(`detection, strict + confirmed:  ${(all.rate * 100).toFixed(1)}% (${all.found}/${all.total})  (unsure hits assume whisper confirms)`);
  console.log(`false wakes per hour, strict:   ${s.faPerHour.toFixed(2)} (${s.fa} in ${s.hours.toFixed(2)} h)  <- these would open the line`);
  console.log(`unsure hits per hour:           ${u.faPerHour.toFixed(2)} (${u.fa})  <- whisper checks them on this Mac; nothing is sent unless it hears "Milo"`);
  console.log(`latency, end of "Milo" to hit:  strict p50 ${s.p50} ms, p90 ${s.p90} ms, earliest ${s.min} ms, latest ${s.max} ms; with unsure p50 ${all.p50} ms, p90 ${all.p90} ms (+ up to 64 ms mic frame + IPC)`);
  if (!pre) console.log(`CPU: ${(cpu * 100).toFixed(2)}% of one core on this machine (features + model)`);
  for (const [f, [a, b]] of Object.entries(all.byForm).sort()) console.log(`  ${f.padEnd(34)} ${a}/${b}  strict alone ${s.byForm[f]?.[0] ?? 0}/${b}`);
  // where the hits without the name came from: ordinary talk, or the sound-alike phrases
  const byKind: Record<string, { strict: number; unsure: number; s: number; texts: Record<string, number> }> = {};
  for (const c of conds) {
    const d = data[c];
    for (const g of d.segs) {
      g.kind = kindOf(g);
      byKind[g.kind] = byKind[g.kind] ?? { strict: 0, unsure: 0, s: 0, texts: {} };
      byKind[g.kind].s += (g.to - g.from) / SR;
    }
    for (const h of replay(d.neg, th)) {
      const g = d.segs.find((x) => h.firedAt >= x.from && h.firedAt <= x.to + 0.6 * SR) ?? { kind: "gap", text: "" };
      byKind[g.kind] = byKind[g.kind] ?? { strict: 0, unsure: 0, s: 0, texts: {} };
      byKind[g.kind][h.kind]++;
      const k = `${h.kind}: ${g.text.slice(0, 40)}`;
      byKind[g.kind].texts[k] = (byKind[g.kind].texts[k] ?? 0) + 1;
    }
  }
  for (const [k, v] of Object.entries(byKind)) {
    const h = v.s / 3600;
    console.log(`  without the name, ${k}: ${(h * 60).toFixed(1)} min of speech, strict ${v.strict} (${(v.strict / Math.max(h, 1e-9)).toFixed(2)}/h), unsure ${v.unsure} (${(v.unsure / Math.max(h, 1e-9)).toFixed(1)}/h)`);
    if (args.includes("--why")) for (const [t, n] of Object.entries(v.texts).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`      ${n}x ${t}`);
  }
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
