import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetsAt } from "./limitWords";
import { log as bb } from "./blackbox";
import { limited } from "./limiter";
import { account, backend } from "./account";

// Milo's ears: ElevenLabs speech-to-text. Audio arrives from the renderer as a 16 kHz mono WAV.

export type Heard = { ok: true; text: string } | { ok: false; text: string };

/** Never let one slow transcription block every command after it.
 *  The timer is cancelled the moment the transcription answers. (It used to keep running, so "transcribe_timeout"
 *  was logged 12 s after EVERY line, even ones heard in a second: Dec 4 logs.) */
export function withTimeout(p: Promise<Heard>, ms: number, log: (ms: number) => void = (m) => bb("ears", "transcribe_timeout", { ms: m })): Promise<Heard> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Heard>((resolve) => {
    t = setTimeout(() => {
      log(ms);
      resolve({ ok: false, text: "busy" });
    }, ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

export function transcribe(audio: ArrayBuffer | Uint8Array): Promise<Heard> {
  // Signed in: the backend hears it (no keys on this Mac). Otherwise Deepgram, else ElevenLabs.
  if (account().signedIn) return withTimeout(viaBackend(audio), 12000);
  return withTimeout(process.env.DEEPGRAM_API_KEY ? deepgram(audio) : elevenlabs(audio), 12000);
}

async function viaBackend(audio: ArrayBuffer | Uint8Array): Promise<Heard> {
  const local = () => (process.env.DEEPGRAM_API_KEY ? deepgram(audio) : elevenlabs(audio));
  try {
    const res = await backend("stt", { body: new Uint8Array(Buffer.from(audio as ArrayBuffer)), contentType: "audio/wav" });
    if (!res) return local();
    const month = res.status === 429 ? ((await res.clone().json().catch(() => null)) as { error?: string; text?: string } | null) : null;
    if (month?.error === "month_limit" && month.text) return (await onMac(audio)) ?? { ok: false, text: month.text };
    if (month?.error === "busy") return { ok: false, text: "I'm doing a lot at once. Say that again in a second." };
    if (res.status === 429) return { ok: false, text: `You've hit today's listening limit. Type to me instead, it resets at ${resetsAt()}.` };
    if (!res.ok) {
      bb("ears", "backend_error", { status: res.status });
      return process.env.DEEPGRAM_API_KEY || process.env.ELEVENLABS_API_KEY ? local() : { ok: false, text: "I couldn't hear that. Try again?" };
    }
    const d = (await res.json()) as { text?: string };
    return { ok: true, text: (d.text ?? "").trim() };
  } catch (err) {
    bb("ears", "backend_network_error", { error: (err as Error).message });
    return local();
  }
}

/** The month is used up for the cloud: whisper on this Mac hears them, if it is ready. Null: it can't. */
async function onMac(audio: ArrayBuffer | Uint8Array): Promise<Heard | null> {
  let dir = "";
  try {
    const { localEars } = await import("./onDevice"); // (only now: the usual way needs none of it)
    if (!localEars.ready()) return localEars.prepare(), null;
    const wav = Buffer.from(audio as ArrayBuffer);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-said-")); // (their voice: a folder only they can read, gone at once)
    const file = path.join(dir, "said.wav");
    fs.writeFileSync(file, wav);
    const text = await localEars.run(file, Math.max(1, Math.ceil((wav.length - 44) / 32000)), 8000, true);
    return text ? { ok: true, text } : null;
  } catch (err) {
    bb("ears", "on_mac_failed", { error: (err as Error).message.slice(0, 80) });
    return null;
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function deepgram(audio: ArrayBuffer | Uint8Array): Promise<Heard> {
  try {
    const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&language=en&keyterm=Milo", {
      method: "POST",
      headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}`, "content-type": "audio/wav" },
      body: Buffer.from(audio as ArrayBuffer),
    });
    if (!res.ok) {
      const detail = await res.text();
      bb("ears", "deepgram_error", { status: res.status, detail: detail.slice(0, 400) });
      if (res.status === 401 || res.status === 403) return { ok: false, text: "Deepgram rejected my key. Run npm run setkey -- deepgram with your key copied." };
      return elevenlabs(audio); // try the other service
    }
    const data = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
    return { ok: true, text: (data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim() };
  } catch (err) {
    bb("ears", "deepgram_network_error", { error: (err as Error).message });
    return elevenlabs(audio);
  }
}

async function elevenlabs(audio: ArrayBuffer | Uint8Array): Promise<Heard> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return { ok: false, text: "I need an ElevenLabs key to hear you. Run npm run setkey with it copied." };

  try {
    const bytes = Buffer.from(audio as ArrayBuffer);
    const res = await limited(2, () => {
      const form = new FormData(); // rebuilt per attempt (a sent body can't be reused)
      form.append("model_id", process.env.MILO_STT_MODEL || "scribe_v1");
      form.append("language_code", "en");
      form.append("tag_audio_events", "false");
      form.append("file", new Blob([bytes], { type: "audio/wav" }), "speech.wav");
      return fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form });
    });
    if (!res.ok) {
      const detail = await res.text();
      console.warn(`[ears] ElevenLabs ${res.status}: ${detail.slice(0, 200)}`);
      bb("ears", "elevenlabs_error", { status: res.status, detail: detail.slice(0, 400) });
      if (/quota_exceeded|credits|quota/i.test(detail)) {
        return { ok: false, text: "I'm out of ElevenLabs credits, so I can't hear you right now. Type to me in the chat, or top up ElevenLabs." };
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, text: "ElevenLabs rejected my key. Check the ELEVENLABS_API_KEY in .env (it needs Speech to Text access)." };
      }
      if (res.status === 429) return { ok: false, text: "busy" };
      return { ok: false, text: `I couldn't hear that (${res.status}). Try again?` };
    }
    const data = (await res.json()) as { text?: string };
    return { ok: true, text: (data.text ?? "").trim() };
  } catch (err) {
    return { ok: false, text: `I couldn't hear that: ${(err as Error).message}` };
  }
}
