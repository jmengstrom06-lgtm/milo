"""Held-out speech for MEASURING the wake word only: a different TTS engine (Piper/VITS) and voices the model never
trained on. NOT for training: Piper's English voices are fine-tuned from the "lessac" voice (a research-only
dataset license) and some datasets are non-commercial, so nothing made here may go into the shipped model.

  pip install piper-tts   (GPL-3: a tool we run to measure, never shipped)
  # voices: github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-<name>.tar.bz2, unpacked in --piper
  python3 tools/wakeword/gen_piper_eval.py --out $WAKE_DATA --piper <dir> --shard 0/2   # and 1/2, in parallel

Output: <out>/test_piper/<id>.wav + manifest.<shard>.jsonl, the same format as gen_tts.py (so make_clipset.py
--set test_piper builds the clip set). Voices: 150 of libritts_r's 904 speakers, 60 of vctk's 109 (British accents),
and ryan, amy, joe, alba. Wording: the test wording of texts.py plus mid-sentence lines used nowhere in training.
"""

import argparse
import json
import os
import random
import sys

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import texts as T  # noqa: E402
from gen_tts import speech_end  # noqa: E402

SR = 16000
MODELS = [("libritts_r", "vits-piper-en_US-libritts_r-medium", "en_US-libritts_r-medium.onnx", 904, 150),
          ("vctk", "vits-piper-en_GB-vctk-medium", "en_GB-vctk-medium.onnx", 109, 60),
          ("ryan", "vits-piper-en_US-ryan-medium", "en_US-ryan-medium.onnx", 1, 1),
          ("amy", "vits-piper-en_US-amy-medium", "en_US-amy-medium.onnx", 1, 1),
          ("joe", "vits-piper-en_US-joe-medium", "en_US-joe-medium.onnx", 1, 1),
          ("alba", "vits-piper-en_GB-alba-medium", "en_GB-alba-medium.onnx", 1, 1)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--piper", required=True)
    ap.add_argument("--gutenberg", default=os.environ.get("WAKE_GUTENBERG", "/tmp/ww/nltk/gutenberg"))
    ap.add_argument("--speech-minutes", type=float, default=75)
    ap.add_argument("--shard", default="0/1")
    ap.add_argument("--seed", type=int, default=23)
    a = ap.parse_args()
    shard_i, shard_n = (int(s) for s in a.shard.split("/"))
    from piper import PiperVoice, SynthesisConfig

    rng = random.Random(a.seed)
    voices = []
    for name, folder, onnx, n, take in MODELS:
        for sid in sorted(rng.sample(range(n), take)):
            voices.append((f"{name}_{sid}", folder, onnx, sid))
    per_voice_s = a.speech_minutes * 60 / len(voices)
    gut = T.gutenberg_sentences(a.gutenberg, T.TEST_BOOKS)
    rng.shuffle(gut)
    out = os.path.join(a.out, "test_piper")
    os.makedirs(out, exist_ok=True)
    man = open(os.path.join(out, f"manifest.{shard_i}.jsonl"), "a")
    done = set()
    for f in os.listdir(out):
        if f.startswith("manifest"):
            done.update(json.loads(line)["id"] for line in open(os.path.join(out, f)))
    loaded = {}

    def tts(folder, onnx):
        if folder not in loaded:
            loaded.clear()
            loaded[folder] = PiperVoice.load(os.path.join(a.piper, folder, onnx))
        return loaded[folder]

    def say(cid, name, folder, onnx, sid, text, speed, kind):
        if cid in done:
            p = os.path.join(out, cid + ".wav")
            return sf.info(p).duration if os.path.exists(p) else 0.0
        v = tts(folder, onnx)
        ch = list(v.synthesize(text, syn_config=SynthesisConfig(speaker_id=sid if v.config.num_speakers > 1 else None, length_scale=1.0 / speed)))
        x = np.concatenate([c.audio_float_array for c in ch]).astype(np.float32) if ch else np.zeros(0, np.float32)
        if len(x) < 800:
            return 0.0
        x = resample_poly(x, 320, 441).astype(np.float32)  # 22.05 kHz -> 16 kHz
        x = x / max(1e-4, float(np.abs(x).max())) * 0.7
        sf.write(os.path.join(out, cid + ".wav"), x, SR, subtype="PCM_16")
        rec = {"id": cid, "voice": name, "kind": kind, "text": text, "speed": round(speed, 2), "n": len(x)}
        if kind.startswith("pos"):
            rec["end"] = speech_end(x)
        man.write(json.dumps(rec) + "\n")
        man.flush()
        return len(x) / SR

    for vi, (name, folder, onnx, sid) in enumerate(voices):
        if vi % shard_n != shard_i:
            continue
        vr = random.Random(f"{a.seed}-{name}")
        # the name: alone, at the start, in the middle (words follow in the clip set), at the end
        for form, ts in T.TEST_FORMS.items():
            t = vr.choice(ts + T.EVAL_FORMS[form])
            say(f"{name}-p-{form}", name, folder, onnx, sid, t, vr.uniform(0.8, 1.25), "pos_alone" if form in ("alone", "end") else "pos_prefix")
        near = (T.DEC4 if vr.random() < 0.4 else vr.sample(T.DEC4, 2)) + vr.sample(T.SOUNDALIKE, 5)
        for j, t in enumerate(near):
            say(f"{name}-n{j}", name, folder, onnx, sid, t, vr.uniform(0.8, 1.25), "neg_near")
        made, j = 0.0, 0
        while made < per_voice_s and j < 40:
            t = " ".join(T.everyday(vr, 2)) if vr.random() < 0.4 else gut[(vi * 613 + j * 17) % len(gut)]
            made += say(f"{name}-g{j}", name, folder, onnx, sid, t, vr.uniform(0.85, 1.2), "neg_speech") or 1.0
            j += 1
        print(f"piper {name} done ({vi + 1}/{len(voices)})", flush=True)


if __name__ == "__main__":
    main()
