"""More training voices for the wake word: Piper's en_US-libritts-high (904 speakers). Its model card: "Trained from
scratch on train-clean-360", dataset LibriTTS, CC BY 4.0 (commercial use fine, with credit: assets/wake/LICENSE.md).
Only this Piper voice is used for training: most other Piper English voices are fine-tuned from "lessac" (a
research-only license) or made from non-commercial datasets; those are for measuring only (gen_piper_eval.py).

  pip install piper-tts   (GPL-3: a tool we run to make audio; nothing of it ships)
  # voice: github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-libritts-high.tar.bz2
  python3 tools/wakeword/gen_piper_train.py --out $WAKE_DATA --piper <dir with the unpacked voice> --shard 0/2   # and 1/2
  # the shipped model also had two more passes (other clips of the same speakers):
  #   --tag b --seed 6                                   (4 more names, 2 sound-alikes, 1 sentence per speaker)
  #   --tag c --seed 8 --pos 0 --near 1 --speech 0 --leads 4   (the name after a few random everyday words)

The 150 speakers gen_piper_eval.py measures with (same people in the libritts_r voice) are never used here.
Output: <out>/train/lt_<speaker>-*.wav and manifest.piper<shard>.jsonl, the format of gen_tts.py.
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
EVAL_SEED = 23  # gen_piper_eval.py's seed: its first draw picks the 150 measuring speakers
HELD_OUT = set(random.Random(EVAL_SEED).sample(range(904), 150))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--piper", required=True)
    ap.add_argument("--gutenberg", default=os.environ.get("WAKE_GUTENBERG", "/tmp/ww/nltk/gutenberg"))
    ap.add_argument("--shard", default="0/1")
    ap.add_argument("--pos", type=int, default=4, help="names per speaker")
    ap.add_argument("--near", type=int, default=2, help="sound-alikes per speaker")
    ap.add_argument("--speech", type=int, default=1, help="ordinary sentences per speaker")
    ap.add_argument("--leads", type=int, default=0, help="more names per speaker after a few random everyday words (texts.lead_in)")
    ap.add_argument("--tag", default="", help="a second pass with other wording: ids get this tag")
    ap.add_argument("--seed", type=int, default=5)
    a = ap.parse_args()
    shard_i, shard_n = (int(s) for s in a.shard.split("/"))
    from piper import PiperVoice, SynthesisConfig

    v = PiperVoice.load(os.path.join(a.piper, "vits-piper-en_US-libritts-high", "en_US-libritts-high.onnx"))
    gut = T.gutenberg_sentences(a.gutenberg, T.TRAIN_BOOKS, hi=16)
    random.Random(a.seed).shuffle(gut)
    out = os.path.join(a.out, "train")
    os.makedirs(out, exist_ok=True)
    man = open(os.path.join(out, f"manifest.piper{a.tag}{shard_i}.jsonl"), "a")
    done = set()
    for f in os.listdir(out):
        if f.startswith("manifest"):
            done.update(json.loads(line)["id"] for line in open(os.path.join(out, f)))
    sids = [s for s in range(904) if s not in HELD_OUT]

    def say(cid, name, sid, text, speed, kind, vr):
        if cid in done:
            return
        cfg = SynthesisConfig(speaker_id=sid, length_scale=1.0 / speed, noise_scale=vr.uniform(0.45, 0.85), noise_w_scale=vr.uniform(0.6, 1.0))
        ch = list(v.synthesize(text, syn_config=cfg))
        x = np.concatenate([c.audio_float_array for c in ch]).astype(np.float32) if ch else np.zeros(0, np.float32)
        if len(x) < 800:
            return
        x = resample_poly(x, 320, 441).astype(np.float32)  # 22.05 kHz -> 16 kHz
        x = x / max(1e-4, float(np.abs(x).max())) * 0.7
        sf.write(os.path.join(out, cid + ".wav"), x, SR, subtype="PCM_16")
        rec = {"id": cid, "voice": name, "kind": kind, "text": text, "speed": round(speed, 2), "n": len(x)}
        if kind.startswith("pos"):
            rec["end"] = speech_end(x)
        man.write(json.dumps(rec) + "\n")
        man.flush()

    for i, sid in enumerate(sids):
        if i % shard_n != shard_i:
            continue
        name = f"lt_{sid}"
        vr = random.Random(f"{a.seed}-{a.tag}-{name}")
        # the name: half alone, half ending a lead-in (words are added after it at training time)
        pos = [(t, "pos_alone") for t in vr.sample(T.ALONE, (a.pos + 1) // 2)] + [(t, "pos_prefix") for t in vr.sample(T.PREFIX, a.pos // 2)]
        for j, (t, kind) in enumerate(pos):
            say(f"{name}{a.tag}-p{j}", name, sid, t, vr.uniform(0.8, 1.3), kind, vr)
        for j in range(a.leads):
            say(f"{name}{a.tag}-l{j}", name, sid, T.lead_in(vr, gut), vr.uniform(0.8, 1.3), "pos_prefix", vr)
        near = vr.sample(T.DEC4 + T.SOUNDALIKE + T.TRAIN_NEAR + T.TRAIN_NEAR, a.near)
        for j, t in enumerate(near):
            say(f"{name}{a.tag}-n{j}", name, sid, t, vr.uniform(0.8, 1.25), "neg_near", vr)
        for j in range(a.speech):
            t = " ".join(T.everyday(vr, 1)) if vr.random() < 0.5 else gut[(i * 131 + j * 17 + len(a.tag) * 7) % len(gut)]
            say(f"{name}{a.tag}-g{j}", name, sid, t, vr.uniform(0.85, 1.2), "neg_speech", vr)
        if i % 20 < shard_n:
            print(f"piper train {name} done ({i + 1}/{len(sids)})", flush=True)


if __name__ == "__main__":
    main()
