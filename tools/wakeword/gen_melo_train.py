"""Five more training voices with other accents: MeloTTS English (MIT, MyShell.ai): US, British, Indian, Australian
and a default voice. Run with sherpa-onnx (Apache 2.0).

  pip install sherpa-onnx
  # voice: github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-en.tar.bz2, unpacked in --melo
  python3 tools/wakeword/gen_melo_train.py --out $WAKE_DATA --melo <dir>/vits-melo-tts-en --shard 0/2   # and 1/2

Output: <out>/train/melo_<n>-*.wav and manifest.melo<shard>.jsonl, the format of gen_tts.py.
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--melo", required=True)
    ap.add_argument("--gutenberg", default=os.environ.get("WAKE_GUTENBERG", "/tmp/ww/nltk/gutenberg"))
    ap.add_argument("--shard", default="0/1")
    ap.add_argument("--seed", type=int, default=9)
    a = ap.parse_args()
    shard_i, shard_n = (int(s) for s in a.shard.split("/"))
    import sherpa_onnx

    cfg = sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=os.path.join(a.melo, "model.onnx"), tokens=os.path.join(a.melo, "tokens.txt"), lexicon=os.path.join(a.melo, "lexicon.txt")),
        num_threads=1), max_num_sentences=1)
    tts = sherpa_onnx.OfflineTts(cfg)
    gut = T.gutenberg_sentences(a.gutenberg, T.TRAIN_BOOKS, hi=16)
    random.Random(a.seed).shuffle(gut)
    out = os.path.join(a.out, "train")
    os.makedirs(out, exist_ok=True)
    man = open(os.path.join(out, f"manifest.melo{shard_i}.jsonl"), "a")
    jobs = []
    for sid in range(tts.num_speakers):
        name = f"melo_{sid}"
        vr = random.Random(f"{a.seed}-{name}")
        for j, t in enumerate(T.ALONE + T.PREFIX):
            for r in range(2):
                jobs.append((f"{name}-p{j}-{r}", name, sid, t, vr.uniform(0.8, 1.3), "pos_alone" if t in T.ALONE else "pos_prefix"))
        for j in range(40):  # the name after a few random everyday words
            jobs.append((f"{name}-l{j}", name, sid, T.lead_in(vr, gut), vr.uniform(0.8, 1.3), "pos_prefix"))
        for j, t in enumerate(T.DEC4 + vr.sample(T.SOUNDALIKE + T.TRAIN_NEAR, 16)):
            jobs.append((f"{name}-n{j}", name, sid, t, vr.uniform(0.8, 1.25), "neg_near"))
        for j in range(16):
            t = " ".join(T.everyday(vr, 1)) if vr.random() < 0.5 else gut[(sid * 211 + j * 13) % len(gut)]
            jobs.append((f"{name}-g{j}", name, sid, t, vr.uniform(0.85, 1.2), "neg_speech"))
    done = set()
    for f in os.listdir(out):
        if f.startswith("manifest"):
            done.update(json.loads(line)["id"] for line in open(os.path.join(out, f)))
    for i, (cid, name, sid, text, speed, kind) in enumerate(jobs):
        if i % shard_n != shard_i or cid in done:
            continue
        au = tts.generate(text, sid=sid, speed=speed)
        x = np.asarray(au.samples, dtype=np.float32)
        if len(x) < 2000:
            continue
        x = resample_poly(x, 160, 441).astype(np.float32)  # 44.1 kHz -> 16 kHz
        x = x / max(1e-4, float(np.abs(x).max())) * 0.7
        sf.write(os.path.join(out, cid + ".wav"), x, SR, subtype="PCM_16")
        rec = {"id": cid, "voice": name, "kind": kind, "text": text, "speed": round(speed, 2), "n": len(x)}
        if kind.startswith("pos"):
            rec["end"] = speech_end(x)
        man.write(json.dumps(rec) + "\n")
        man.flush()
    print("melo done", shard_i, flush=True)


if __name__ == "__main__":
    main()
