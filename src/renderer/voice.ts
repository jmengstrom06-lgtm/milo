// Plays Milo's lines. ElevenLabs audio when available (prefetched so there are no gaps),
// otherwise the best Mac voice, rendered to audio. EVERYTHING plays through this page's own audio
// (Web Audio), so the mic's echo cancelling can remove Milo's voice and he doesn't hear himself.
import { FIRST_MAX, speechChunks } from "../main/speechChunks";
import { noteStop, setStopper } from "./spoken";

type Clip = { ok: true; bytes: Uint8Array; engine: "kokoro" | "elevenlabs" | "mac" } | { ok: false };
const cache = new Map<string, Promise<Clip>>();
let current: AudioBufferSourceNode | null = null;
let ctx: AudioContext | null = null;
const audioCtx = () => (ctx ??= new AudioContext());
let elevenDownUntil = 0; // pause ElevenLabs after it fails (no key, out of credits…), then try again
const elevenDown = () => freeVoice || Date.now() < elevenDownUntil;
/** Free voice: Milo speaks with the Mac's built-in voice (no ElevenLabs credits). Listening is unchanged. */
let freeVoice = (() => { try { return localStorage.getItem("milo.freeVoice") === "1"; } catch { return false; } })();
export const isFreeVoice = () => freeVoice;
export function setFreeVoice(on: boolean) {
  freeVoice = on;
  try { localStorage.setItem("milo.freeVoice", on ? "1" : "0"); } catch {}
  if (on) cache.clear();
}
/** Lines already made at the old speed: made again at the new one ("slow down"). */
export function clearVoiceCache() {
  cache.clear();
}
/** Called once when ElevenLabs stops working (e.g. out of credits), so Milo can say so. */
export let onVoiceTrouble: (reason: "quota" | "key") => void = () => {};
export function setVoiceTroubleHandler(fn: (reason: "quota" | "key") => void) {
  onVoiceTrouble = fn;
}

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** The free voice: the Mac renders the line to audio (no credits, no glitches). */
function macClip(key: string): Promise<Clip> {
  return window.milo
    .macSay(key)
    .then((r): Clip => (r.ok ? { ok: true, bytes: b64ToBytes(r.audio), engine: "mac" } : { ok: false }))
    .catch((): Clip => ({ ok: false }));
}

/** The account just came online: try the natural voice again right away (a "no-key" pause from before it existed). */
export function voiceReady() {
  elevenDownUntil = 0;
}

/** Start generating audio for a line now, so it's ready when Milo needs it. */
export function prefetch(text: string, urgent = false, around?: { previous?: string; next?: string }): Promise<Clip> {
  const key = text.trim();
  if (!key) return Promise.resolve({ ok: false });
  const useMac = elevenDown();
  const ck = (useMac ? "mac:" : "el:") + key;
  let p = cache.get(ck);
  if (!p) {
    p = useMac ? macClip(key) : window.milo.tts(key, urgent, around).then((r): Clip | Promise<Clip> => {
      if (r.ok) return { ok: true, bytes: b64ToBytes(r.audio), engine: r.engine ?? "elevenlabs" };
      // no key and the on-device voice isn't ready yet: ask again soon (asking is a free local call, and the
      // on-device voice may be ready by the next line)
      if (r.text === "no-key") elevenDownUntil = Date.now() + 30_000;
      else if (r.text === "quota") {
        if (!elevenDown()) onVoiceTrouble("quota");
        elevenDownUntil = Date.now() + 5 * 60_000; // check again in a few minutes
      } else if (r.text === "voice-error-401" || r.text === "voice-error-403") {
        if (!elevenDown()) onVoiceTrouble("key");
        elevenDownUntil = Date.now() + 60_000;
      }
      window.milo.log("voice", "natural_voice_failed", { reason: r.text, text: key.slice(0, 80) });
      cache.delete(ck); // don't keep a failed line around
      return macClip(key); // say it in the free voice instead
    });
    p.then((c) => {
      if (!c.ok) cache.delete(ck);
    });
    cache.set(ck, p);
    if (cache.size > 60) cache.delete(cache.keys().next().value as string);
  }
  return p;
}

// ---- built-in voice fallback ---------------------------------------------------
let bestVoice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const en = voices.filter((v) => v.lang.startsWith("en"));
  const score = (v: SpeechSynthesisVoice) =>
    (/premium/i.test(v.name) ? 40 : 0) +
    (/enhanced/i.test(v.name) ? 30 : 0) +
    (/(samantha|ava|zoe|evan|nathan|tom|alex|daniel)/i.test(v.name) ? 15 : 0) +
    (v.lang === "en-US" ? 5 : 0) +
    (v.localService ? 2 : 0) -
    (/(bad news|bells|bubbles|cellos|whisper|zarvox|trinoids|jester|organ|superstar|wobble|boing|albert|bahh|fred|junior|ralph|kathy|good news)/i.test(v.name) ? 100 : 0);
  bestVoice = en.sort((a, b) => score(b) - score(a))[0] ?? null;
}
let inUse = false;
/** Chromium's speech, from the first line that needs it. Never touched before: one look makes Chromium load the Mac's whole
 *  voice list, and quitting waits for that with no limit (seconds on a Mac that just started; Jan 2 2027). */
function systemVoice(): SpeechSynthesis | undefined {
  const synth = window.speechSynthesis;
  if (synth && !inUse) {
    inUse = true;
    pickVoice();
    synth.onvoiceschanged = pickVoice; // (the list comes later: until then a line is said in the Mac's own default voice)
  }
  return synth;
}

// Chromium's speech has known glitches: an utterance can be garbage-collected mid-line (it just stops and
// "end" never fires), speak() right after cancel() is often dropped, and long lines cut off after ~15s.
// So: keep references, give cancel a beat, speak sentence by sentence, and poll for the real end.
const live: SpeechSynthesisUtterance[] = [];
let speakToken = 0;

function splitSentences(text: string): string[] {
  const parts = text.replace(/\s+/g, " ").trim().match(/[^.!?;:]+[.!?;:]*["')\]]*\s*/g) ?? [text];
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (out.length && (t.length < 12 || out[out.length - 1].length < 12)) out[out.length - 1] += " " + t;
    else out.push(t);
  }
  return out.length ? out : [text];
}

function speakOne(text: string, token: number, onStart: () => void): Promise<void> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const u = new SpeechSynthesisUtterance(text);
    if (bestVoice) u.voice = bestVoice;
    u.rate = 1.0;
    u.pitch = 1.0;
    live.push(u); // keep it alive until it's done
    let done = false;
    let started = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(poll);
      clearTimeout(cap);
      const i = live.indexOf(u);
      if (i >= 0) live.splice(i, 1);
      resolve();
    };
    const begin = () => {
      if (!started) {
        started = true;
        onStart();
      }
    };
    u.onstart = begin;
    u.onend = finish;
    u.onerror = finish;
    // Backup end check: once it has started, "not speaking anymore" means done.
    let quiet = 0;
    const poll = setInterval(() => {
      if (token !== speakToken) return finish();
      if (synth.speaking) {
        begin();
        quiet = 0;
      } else if (started && ++quiet >= 2) finish();
    }, 150);
    const cap = setTimeout(() => {
      if (!done) window.milo.log("voice", "mac_voice_timeout", { started, text: text.slice(0, 80) });
      finish();
    }, 4000 + text.length * 120);
    synth.speak(u);
  });
}

/** "spoke" = said to the end; "stopped" = cut off (stop(), a newer line); "none" = this machine has no system voice. */
async function systemSpeak(text: string, onStart: () => void): Promise<"spoke" | "stopped" | "none"> {
  const synth = systemVoice();
  if (!synth) return "none";
  const token = ++speakToken;
  if (synth.speaking || synth.pending) {
    synth.cancel();
    await new Promise((r) => setTimeout(r, 80)); // speak() right after cancel() gets dropped
  }
  let first = true;
  for (const part of splitSentences(text)) {
    if (token !== speakToken) return "stopped";
    await speakOne(part, token, () => {
      // (a line that was stopped before its first word never "starts")
      if (first && token === speakToken) {
        first = false;
        onStart();
      }
    });
  }
  return token === speakToken ? "spoke" : "stopped";
}

/** Play rendered audio through this page (so echo cancelling knows about it). */
async function playBytes(bytes: Uint8Array, onStart: () => void): Promise<boolean> {
  const c = audioCtx();
  if (c.state === "suspended") await c.resume().catch(() => {});
  let buf: AudioBuffer;
  try {
    buf = await c.decodeAudioData(bytes.slice().buffer);
  } catch {
    return false;
  }
  await new Promise<void>((resolve) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    tapLevel(c, src);
    current = src;
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        if (current === src) current = null;
        resolve();
      }
    };
    src.onended = finish; // also fires on stop()
    setTimeout(finish, buf.duration * 1000 + 1500); // never hang
    src.start();
    onStart();
  });
  return true;
}

/** Is this exact line already being made (someone prefetched it)? */
const alreadyFetching = (text: string) => {
  const k = text.trim();
  return cache.has("el:" + k) || cache.has("mac:" + k);
};

/**
 * Speak a line. Resolves when Milo finishes talking.
 * Lines are split (src/main/speechChunks.ts): a short first piece is made and played right away while the rest
 * are made in the background, so Milo starts talking in a fraction of the time.
 *
 * onChunk(i, n) is the chunk-start event: it fires at the moment piece i of n actually starts playing (never when
 * it is queued or being made). The lesson's "where Milo is looking" box moves on it and on nothing else.
 */
export async function play(text: string, onStart: () => void, onChunk?: (chunk: number, of: number) => void): Promise<void> {
  // Timing for Jake's Mac, in the local log (never the words): how long until the first sound, the whole line,
  // and which engine spoke each piece.
  const t0 = performance.now();
  const t = { first: -1, engines: [] as string[], pieces: 1, stopped: false };
  const started = () => {
    if (t.first < 0) t.first = Math.round(performance.now() - t0);
    onStart();
  };
  try {
    await playLine(text, started, t, onChunk);
  } finally {
    window.milo.log("voice", "timing", { first_ms: t.first, total_ms: Math.round(performance.now() - t0), engines: t.engines, pieces: t.pieces, chars: text.length, stopped: t.stopped });
  }
}

async function playLine(text: string, onStart: () => void, t: { engines: string[]; pieces: number; stopped: boolean }, onChunk?: (chunk: number, of: number) => void): Promise<void> {
  stop();
  const token = speakToken;
  const parts = text.length > FIRST_MAX && !alreadyFetching(text) && !elevenDown() ? speechChunks(text) : [text];
  t.pieces = parts.length;

  if (parts.length > 1) {
    let begun = false;
    const begin = () => {
      if (!begun) {
        begun = true;
        onStart();
      }
    };
    /** piece i started playing: once per piece */
    const chunkBegan = (i: number) => {
      let fired = false;
      return () => {
        // (No token check here: the fallback voice bumps the token itself when it starts, and its lines must
        // move the box too. A piece that never starts playing never calls this.)
        if (!fired) {
          fired = true;
          onChunk?.(i, parts.length);
        }
        begin();
      };
    };
    const clips = parts.map((p, i) => prefetch(p, i === 0, { previous: parts[i - 1], next: parts[i + 1] }));
    window.milo.log("voice", "play", { engine: "natural_chunks", chunks: parts.length, chars: text.length });
    for (let i = 0; i < parts.length; i++) {
      const clip = await clips[i];
      if (token !== speakToken) return void (t.stopped = true);
      const began = chunkBegan(i);
      if (!clip.ok || !(await playBytes(clip.bytes, began))) {
        t.engines.push("chromium_speech");
        // no system voice at all on this machine: the line was only shown, and it counts as said (unless it was stopped)
        if ((await systemSpeak(parts.slice(i).join(" "), began)) === "none" && token === speakToken) began();
        return;
      }
      t.engines.push(clip.engine);
      if (token !== speakToken) return void (t.stopped = true);
    }
    return;
  }

  const clip = await prefetch(text, true);
  if (token !== speakToken) return void (t.stopped = true); // stopped while it was loading
  window.milo.log("voice", "play", { engine: clip.ok ? clip.engine : "chromium_speech", free: freeVoice, chars: text.length });
  let one = false;
  const began = () => {
    if (one) return; // once per line: never a second onStart
    one = true;
    onChunk?.(0, 1); // whichever engine speaks it (natural, on-device, the Mac's, Chromium's fallback)
    onStart();
  };
  if (clip.ok && (await playBytes(clip.bytes, began))) return void t.engines.push(clip.engine);
  t.engines.push("chromium_speech");
  // last resort. No system voice at all: the line was only shown, and it counts as said (unless it was stopped)
  if ((await systemSpeak(text, began)) === "none" && token === speakToken) began();
}

// Milo's own voice level (the new look's Resonance): a side tap on what plays, never in the path to the speaker.
let analyser: AnalyserNode | null = null;
let levelBuf: Float32Array<ArrayBuffer> | null = null;
let levelTap = false;
/** Only the new look needs Milo's voice level: with it off, nothing is tapped and no analyser exists. */
export function setLevelTap(on: boolean) {
  levelTap = on;
  if (!on) {
    try {
      analyser?.disconnect();
    } catch {
      /* already gone */
    }
    analyser = null;
    levelBuf = null;
  }
}
/** (exported for tests) */
export function tapLevel(c: Pick<AudioContext, "createAnalyser">, src: Pick<AudioNode, "connect">) {
  if (!levelTap) return;
  try {
    if (!analyser || analyser.context !== c) {
      analyser = c.createAnalyser();
      analyser.fftSize = 512;
      levelBuf = new Float32Array(analyser.fftSize);
    }
    src.connect(analyser!);
  } catch {
    analyser = null; // the level is only for looks
  }
}
/** How loud Milo is right now (0..1), or null when no level is known (the system voice, or silence). */
export function speechLevel(): number | null {
  if (!current || !analyser || !levelBuf) return null;
  analyser.getFloatTimeDomainData(levelBuf);
  let sum = 0;
  for (let i = 0; i < levelBuf.length; i++) sum += levelBuf[i] * levelBuf[i];
  return Math.min(1, Math.sqrt(sum / levelBuf.length) * 4.5);
}

setStopper(() => stop());
export function stop() {
  noteStop();
  speakToken++;
  if (current) {
    try {
      current.stop();
    } catch {
      /* already stopped */
    }
    current = null;
  }
  if (inUse) window.speechSynthesis?.cancel();
}
