"""Make the raw speech clips for Milo's wake word (training and test), with Kokoro-82M (Apache 2.0) voices.

  python3 tools/wakeword/gen_tts.py --split train --out $WAKE_DATA --kokoro <dir with kokoro-v1.0.onnx, voices-v1.0.bin>
  python3 tools/wakeword/gen_tts.py --split test  --out $WAKE_DATA --kokoro <dir>

Model files (download once, GitHub releases of kokoro-onnx, MIT; the weights are Kokoro-82M, Apache 2.0):
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
Text: tools/wakeword/texts.py (our own sentences + public-domain Gutenberg books from NLTK's "gutenberg" corpus:
  https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/gutenberg.zip, unzipped into --gutenberg).
Output: <out>/<split>/<id>.wav (16 kHz mono int16) and <out>/<split>/manifest.jsonl, one line per clip:
  {"id", "voice", "kind": pos_alone|pos_prefix|neg_near|neg_speech, "text", "speed", "end": samples where the name
   ends (positives only)}. Deterministic for a given seed. Train and test share no voice and no wording.
"""

import argparse
import json
import os
import random
import sys

import numpy as np
import onnxruntime as ort
import soundfile as sf
from scipy.signal import resample_poly

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import texts as T  # noqa: E402

TEST_VOICES = ["af_nova", "af_sky", "af_river", "am_echo", "am_onyx", "am_santa", "bf_lily", "bm_lewis", "em_santa",
               "hf_beta", "if_sara", "jm_kumo", "pm_santa", "zf_xiaoyi"]
SR = 16000


def lang_for(v: str) -> str:
    return "en-gb" if v[0] == "b" else "en-us"


def speech_end(x: np.ndarray) -> int:
    """Last sample of real speech (trailing silence ignored): 10 ms frames, 35 dB under the loudest."""
    n = len(x) // 160
    if n == 0:
        return len(x)
    e = 10 * np.log10(np.mean(x[: n * 160].reshape(n, 160) ** 2, axis=1) + 1e-12)
    loud = np.where(e > e.max() - 35)[0]
    return int((loud[-1] + 1) * 160) if len(loud) else len(x)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", choices=["train", "test"], required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--kokoro", required=True)
    ap.add_argument("--gutenberg", default=os.environ.get("WAKE_GUTENBERG", "/tmp/ww/nltk/gutenberg"))
    ap.add_argument("--neg-minutes", type=float, default=None, help="minutes of ordinary speech to make")
    ap.add_argument("--threads", type=int, default=1)
    ap.add_argument("--shard", default="0/1", help="i/n: make only every n-th voice starting at i (run in parallel)")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--speech-only", action="store_true", help="only more ordinary speech (no names, no near misses)")
    ap.add_argument("--voices", default="", help="only these voices (comma list; blends are skipped)")
    a = ap.parse_args()
    shard_i, shard_n = (int(s) for s in a.shard.split("/"))

    from kokoro_onnx import Kokoro

    so = ort.SessionOptions()
    so.intra_op_num_threads = a.threads
    so.inter_op_num_threads = 1
    sess = ort.InferenceSession(os.path.join(a.kokoro, "kokoro-v1.0.onnx"), so, providers=["CPUExecutionProvider"])
    k = Kokoro.from_session(sess, os.path.join(a.kokoro, "voices-v1.0.bin"))
    rng = random.Random(a.seed + (0 if a.split == "train" else 1000))
    all_v = sorted(k.get_voices())
    base = [v for v in all_v if (v in TEST_VOICES) == (a.split == "test")]
    # blended voices: new people from two styles
    blends = []
    for i in range(12 if a.split == "train" else 4):
        v1, v2 = rng.sample(base, 2)
        w = rng.uniform(0.3, 0.7)
        blends.append((f"mix_{v1}_{v2}_{int(w * 100)}", v1, v2, w))
    voices = [(v, v, None, 1.0) for v in base] + blends
    if a.voices:
        keep = a.voices.split(",")
        voices = [v for v in voices if v[0] in keep]
    neg_min = a.neg_minutes if a.neg_minutes is not None else (20 if a.split == "train" else 42)
    per_voice_s = neg_min * 60 / max(1, len(voices))
    voices = [v for i, v in enumerate(voices) if i % shard_n == shard_i]

    out = os.path.join(a.out, a.split)
    os.makedirs(out, exist_ok=True)
    man = open(os.path.join(out, f"manifest.{shard_i}.jsonl"), "a")
    done = set()
    for f in os.listdir(out):
        if f.startswith("manifest"):
            for line in open(os.path.join(out, f)):
                done.add(json.loads(line)["id"])

    books = T.TRAIN_BOOKS if a.split == "train" else T.TEST_BOOKS
    gut = T.gutenberg_sentences(a.gutenberg, books)
    rng.shuffle(gut)

    def say(cid, name, v1, v2, w, text, speed, kind, lang=None):
        if cid in done:
            return
        style = k.get_voice_style(v1) if v2 is None else (w * k.get_voice_style(v1) + (1 - w) * k.get_voice_style(v2))
        try:
            x, sr = k.create(text, voice=style, speed=speed, lang=lang or lang_for(v1))
        except Exception as e:  # a text the phonemizer can't take: skip it
            print("skip", cid, e, file=sys.stderr)
            return
        x = resample_poly(x.astype(np.float32), 2, 3).astype(np.float32)  # 24 kHz -> 16 kHz
        x = x / max(1e-4, float(np.abs(x).max())) * 0.7
        sf.write(os.path.join(out, cid + ".wav"), x, SR, subtype="PCM_16")
        rec = {"id": cid, "voice": name, "kind": kind, "text": text, "speed": round(speed, 2), "n": len(x)}
        if kind.startswith("pos"):
            rec["end"] = speech_end(x)
        man.write(json.dumps(rec) + "\n")
        man.flush()

    for vi, (name, v1, v2, w) in enumerate(voices):
        vr = random.Random(f"{a.seed}-{a.split}-{name}")
        if a.speech_only:
            pass
        elif a.split == "train":
            pos = [(t, "pos_alone") for t in T.ALONE] + [(t, "pos_prefix") for t in T.PREFIX]
            for j, (t, kind) in enumerate(pos):
                for r in range(2 if kind == "pos_alone" else 1):  # the name alone twice (two speeds)
                    say(f"{name}-p{j}-{r}", name, v1, v2, w, t, vr.uniform(0.75, 1.3), kind)
            near = T.DEC4 + vr.sample(T.SOUNDALIKE, 8)
        else:
            j = 0
            for form, ts in T.TEST_FORMS.items():
                for t in ts:
                    for sp in (0.85, 1.0, 1.2):
                        say(f"{name}-p{j}-{sp}", name, v1, v2, w, t, sp, "pos_alone" if form in ("alone", "end") else "pos_prefix")
                    j += 1
            near = T.DEC4 + T.SOUNDALIKE
        for j, t in enumerate([] if a.speech_only else near):
            say(f"{name}-n{j}", name, v1, v2, w, t, vr.uniform(0.8, 1.25), "neg_near")
        if not a.speech_only and (v1[0] == "e" or vr.random() < 0.15):
            for j, t in enumerate(T.SPANISH):
                say(f"{name}-s{j}", name, v1, v2, w, t, vr.uniform(0.85, 1.2), "neg_near", lang="es")
        # ordinary speech: everyday talk, lectures, TV, and book sentences (about per_voice_s seconds)
        made, j = 0.0, 0
        while made < per_voice_s:
            t = " ".join(T.everyday(vr, 2)) if vr.random() < 0.45 else gut[(vi * 997 + j * 31 + shard_i * 7) % len(gut)]
            cid = f"{name}-g{j}"
            say(cid, name, v1, v2, w, t, vr.uniform(0.85, 1.2), "neg_speech")
            p = os.path.join(out, cid + ".wav")
            made += sf.info(p).duration if os.path.exists(p) else 2.0
            j += 1
        print(f"{a.split} {name} done ({vi + 1}/{len(voices)})", flush=True)


if __name__ == "__main__":
    main()
