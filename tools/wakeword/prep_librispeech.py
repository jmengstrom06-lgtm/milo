"""Real speech without the name, from LibriSpeech (CC BY 4.0, (c) 2014 Vassil Panayotov; read audiobooks).
The small public subset at github.com/csukuangfj/librispeech-subset is enough here (about 58 minutes, 8 readers):

  git clone --depth 1 https://github.com/csukuangfj/librispeech-subset $LS
  python3 tools/wakeword/prep_librispeech.py --src $LS --out $WAKE_DATA

dev-clean (4 readers, ~32 min) and train-clean-100 -> <out>/train as ordinary speech the model learns to ignore.
test-clean (3 other readers, ~24 min) -> <out>/test_real: only ever used to measure false wakes.
"""

import argparse
import glob
import json
import os
import re

import numpy as np
import soundfile as sf

NAME = re.compile(r"\b(MILO|MYLO)\b")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    for part, split in (("dev-clean", "train"), ("train-clean-100", "train"), ("test-clean", "test_real")):
        out = os.path.join(a.out, split)
        os.makedirs(out, exist_ok=True)
        text = {}
        for t in glob.glob(os.path.join(a.src, part, "**", "*.trans.txt"), recursive=True):
            for line in open(t):
                k, _, v = line.strip().partition(" ")
                text[k] = v
        with open(os.path.join(out, f"manifest.ls-{part}.jsonl"), "w") as man:
            n = 0
            for f in sorted(glob.glob(os.path.join(a.src, part, "**", "*.flac"), recursive=True)):
                k = os.path.basename(f)[:-5]
                if NAME.search(text.get(k, "")):
                    continue
                x, sr = sf.read(f, dtype="float32")
                assert sr == 16000
                x = x / max(1e-4, float(np.abs(x).max())) * 0.7
                cid = "ls-" + k
                sf.write(os.path.join(out, cid + ".wav"), x, sr, subtype="PCM_16")
                man.write(json.dumps({"id": cid, "voice": "ls_" + k.split("-")[0], "kind": "neg_speech", "text": text.get(k, "")[:80].lower(), "speed": 1.0, "n": len(x)}) + "\n")
                n += len(x)
        print(part, "->", split, round(n / 16000 / 60, 1), "min")


if __name__ == "__main__":
    main()
