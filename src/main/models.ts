// The on-device models Milo downloads on first use (never bundled in the app). Every file is pinned by size and
// SHA-256: a file that doesn't match is thrown away and Milo keeps using the cloud voice / cloud transcription.
// Every pin (repo commit, size, SHA-256) was printed by the real-model CI check (tests-e2e/onDevice.ts), which
// re-verifies all of them against HuggingFace on every run. An empty sha256 would mean "not pinned": refused.
// Sources: Kokoro-82M (Apache-2.0, hexgrad; ONNX export by onnx-community) and whisper.cpp's ggml models (MIT).

export type ModelFile = { name: string; url: string; sha256: string; bytes: number };

const KOKORO_REPO = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const WHISPER_REPO = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1";

/** Kokoro's 8-bit model: the smallest one that still sounds like the full model. */
export const KOKORO_MODEL: ModelFile = {
  name: "kokoro-v1.0-q8.onnx",
  url: `${KOKORO_REPO}/onnx/model_quantized.onnx`,
  sha256: "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
  bytes: 92361116,
};
/** Kokoro's phoneme -> token table (read at load time, so it always matches the model). */
export const KOKORO_TOKENIZER: ModelFile = {
  name: "kokoro-v1.0-tokenizer.json",
  url: `${KOKORO_REPO}/tokenizer.json`,
  sha256: "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
  bytes: 3497,
};

/** The voices a student can pick. am_puck is Milo's (the owner chose it). */
export const KOKORO_VOICES: Record<string, { label: string; sha256: string }> = {
  am_puck: { label: "Puck (Milo)", sha256: "fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0" },
  am_michael: { label: "Michael", sha256: "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1" },
  am_fenrir: { label: "Fenrir", sha256: "c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43" },
  af_heart: { label: "Heart", sha256: "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b" },
  af_bella: { label: "Bella", sha256: "f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b" },
  bm_george: { label: "George", sha256: "c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc" },
};
export const DEFAULT_KOKORO_VOICE = "am_puck";
export const kokoroVoiceId = (v: unknown): string => (typeof v === "string" && v in KOKORO_VOICES ? v : DEFAULT_KOKORO_VOICE);

export function kokoroVoiceFile(voice: string): ModelFile {
  const id = kokoroVoiceId(voice);
  return { name: `kokoro-voice-${id}.bin`, url: `${KOKORO_REPO}/voices/${id}.bin`, sha256: KOKORO_VOICES[id].sha256, bytes: 522240 };
}
export const kokoroFiles = (voice: string): ModelFile[] => [KOKORO_MODEL, KOKORO_TOKENIZER, kokoroVoiceFile(voice)];

/** Lecture transcription model. Apple-chip Macs get small.en (more accurate); Intel Macs get base.en (about 3x
 *  faster on a CPU, so a class doesn't keep the fans going for an hour). Both 5-bit quantized. */
export const WHISPER_MODELS: Record<"small" | "base", ModelFile> = {
  small: {
    name: "ggml-small.en-q5_1.bin",
    url: `${WHISPER_REPO}/ggml-small.en-q5_1.bin`,
    sha256: "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30",
    bytes: 190098681,
  },
  base: {
    name: "ggml-base.en-q5_1.bin",
    url: `${WHISPER_REPO}/ggml-base.en-q5_1.bin`,
    sha256: "4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f",
    bytes: 59721011,
  },
};
export const whisperModelFor = (arch: string): ModelFile => (arch === "arm64" ? WHISPER_MODELS.small : WHISPER_MODELS.base);
