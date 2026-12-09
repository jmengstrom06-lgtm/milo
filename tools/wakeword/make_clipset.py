"""Build the wake word clip sets: long recordings with the name at known places, and long recordings without it.

  python3 tools/wakeword/make_clipset.py --data $WAKE_DATA --set test   # held-out voices and wording (the report)
  python3 tools/wakeword/make_clipset.py --data $WAKE_DATA --set val    # held-out TRAIN voices (thresholds are picked here)
  python3 tools/wakeword/make_clipset.py --data $WAKE_DATA --set heldout # another TTS engine's voices + real speech (the honest report)
  python3 tools/wakeword/make_clipset.py --data $WAKE_DATA --set sample --out tests/fixtures/wake   # the small committed set

Writes <out>/<cond>_{pos,neg}.wav (16 kHz int16) and <cond>_pos.json, for cond in quiet / noisy:
  pos: every positive clip once, 3 s apart, said alone or with words after it (start, middle), with the sample where
       "Milo" ends, its form, voice and speed. neg: every negative clip (near misses, ordinary talk, lectures,
       TV-like, books) end to end with short gaps. noisy = room echo + babble, music or hum at 5 to 15 dB SNR.
The TypeScript runner (tools/wakeword/evalClips.ts, npm run eval:wake) streams these through the real engine.
"""

import argparse
import json
import os
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import augment as A  # noqa: E402
from train import is_holdout, load  # noqa: E402
from train import wav as _wav  # noqa: E402

SR = 16000


def wav(data, split, r):
    return _wav(data, r.get("split", split), r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--set", choices=["test", "val", "sample", "heldout"], required=True)
    ap.add_argument("--out", default=None)
    ap.add_argument("--seed", type=int, default=11)
    a = ap.parse_args()
    split = "train" if a.set == "val" else "test"
    recs = load(a.data, split)
    if a.set == "heldout":
        # Piper voices (gen_piper_eval.py) and real LibriSpeech test-clean readers (prep_librispeech.py): none trained on
        recs = []
        for sp in ("test_piper", "test_real"):
            for r in load(a.data, sp):
                r["split"] = sp
                recs.append(r)
    if a.set == "val":
        recs = [r for r in recs if is_holdout(r["voice"])]
    recs.sort(key=lambda r: r["id"])
    if a.set == "sample":
        # a few of each kind, three voices: small enough to commit, quick enough for vitest
        vs = ["am_echo", "bf_lily", "hf_beta"]
        pos = [r for r in recs if r["voice"] in vs and r["kind"].startswith("pos") and r["speed"] == 1.0 and r["text"] in ("Milo.", "Hey Milo.", "Milo,", "So I told Milo")]
        dec4 = [r for r in recs if r["voice"] in vs and r["kind"] == "neg_near" and r["text"] in ("my low", "mylo", "mi lo", "Camilo", "my lo mein", "myelo", "my low score was a 40", "a mi lo que me gusta es")]
        recs = pos[:6] + dec4[:12]
        # ...and about a minute of real people reading (LibriSpeech test-clean, CC BY 4.0; prep_librispeech.py)
        real, secs = [], 0.0
        for r in sorted(load(a.data, "test_real"), key=lambda r: r["id"]):
            if 6 * SR < r["n"] < 14 * SR and secs < 55 and sum(1 for q in real if q["voice"] == r["voice"]) < 2:
                r["split"] = "test_real"
                real.append(r)
                secs += r["n"] / SR
        recs += real
    out = a.out or os.path.join(a.data, "clipset_" + a.set)
    os.makedirs(out, exist_ok=True)
    by_voice = {}
    for r in recs:
        by_voice.setdefault(r["voice"], []).append(r)
    rng = np.random.default_rng(a.seed)
    pool = [wav(a.data, split, r) for r in recs if r["kind"] == "neg_speech"][:200]
    if len(pool) < 10:
        pool += [wav(a.data, "train", r) for r in load(a.data, "train") if r["kind"] == "neg_speech"][:50]
    for cond in ("quiet", "noisy"):
        crng = np.random.default_rng(a.seed + (0 if cond == "quiet" else 1))
        snr = (lambda: crng.uniform(5, 15)) if cond == "noisy" else (lambda: None)

        def room(x):
            if cond == "quiet":
                return A.mix(x, crng, pool, snr_db=None, noisy_p=0.0)
            return A.mix(x, crng, pool, snr_db=snr())

        # positives
        pieces, meta, t = [], [], 0
        for r in [r for r in recs if r["kind"].startswith("pos")]:
            x = wav(a.data, split, r)[: r["end"] + 800]
            form = "alone" if r["kind"] == "pos_alone" else "with_words"
            if r["kind"] == "pos_prefix":
                cont = [c for c in by_voice[r["voice"]] if c["kind"] == "neg_speech"]
                if cont:
                    c = wav(a.data, split, cont[int(crng.integers(len(cont)))])[: int(crng.uniform(1.0, 2.5) * SR)]
                    x = np.concatenate([x, np.zeros(int(crng.uniform(0.05, 0.25) * SR), np.float32), c])
            pre = int(1.5 * SR)
            seg = np.concatenate([np.zeros(pre, np.float32), x, np.zeros(int(1.5 * SR), np.float32)])
            seg = room(seg)
            meta.append({"end": t + pre + r["end"], "form": form, "text": r["text"], "voice": r["voice"], "speed": r["speed"]})
            pieces.append(seg)
            t += len(seg)
        sf.write(os.path.join(out, f"{cond}_pos.wav"), np.concatenate(pieces), SR, subtype="PCM_16")
        json.dump(meta, open(os.path.join(out, f"{cond}_pos.json"), "w"), indent=0)
        # negatives
        pieces, kinds, segs, t = [], {}, [], 0
        for r in [r for r in recs if not r["kind"].startswith("pos")]:
            x = wav(a.data, split, r)
            gap = int(crng.uniform(0.15, 0.8) * SR)
            seg = np.concatenate([np.zeros(gap, np.float32), x])
            pieces.append(room(seg))
            segs.append({"from": t + gap, "to": t + len(seg), "kind": r["kind"], "text": r["text"][:80], "voice": r["voice"]})
            t += len(seg)
            kinds[r["kind"]] = kinds.get(r["kind"], 0) + len(x) / SR
        json.dump(segs, open(os.path.join(out, f"{cond}_neg.json"), "w"))
        neg = np.concatenate(pieces) if pieces else np.zeros(SR, np.float32)
        sf.write(os.path.join(out, f"{cond}_neg.wav"), neg, SR, subtype="PCM_16")
        print(cond, "positives", len(meta), "negative minutes", round(len(neg) / SR / 60, 1), {k: round(v / 60, 1) for k, v in kinds.items()})


if __name__ == "__main__":
    main()
