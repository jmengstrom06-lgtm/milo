"""Train Milo's wake word model ("Milo" / "Hey Milo") from the clips gen_tts.py made, and export it to ONNX.

  python3 tools/wakeword/train.py --data $WAKE_DATA --out src/main/assets/wake/milo-wake.onnx [--epochs 12]

A small CNN, trained end to end on our own log-mel features (features.py): no third-party model inside.
Input  "mel": [batch, 100, 40] float32 (1.0 s of log-mel, newest frame last).
Output "p":   [batch] float32, the chance that "Milo" just ended at the newest frame.
"""

import argparse
import glob
import json
import os
import random
import sys
import time

import numpy as np
import soundfile as sf
import torch
import torch.nn as nn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import augment as A  # noqa: E402
import features as F  # noqa: E402

SR = 16000
# Voices kept out of training: their clips are the validation set the thresholds are picked on (make_clipset.py).
HOLDOUT = ["am_michael", "bf_emma", "hf_alpha", "im_nicola"]


def is_holdout(voice: str) -> bool:
    """The four Kokoro voices above, one in 15 of the LibriTTS speakers, and one LibriSpeech reader."""
    if voice.startswith("lt_"):
        return int(voice[3:]) % 15 == 0
    return voice in HOLDOUT or voice == "ls_1272"
# Where the window's newest sample may sit, relative to the end of "Milo" (samples).
POS = (-800, 4800)  # 50 ms before the end to 300 ms after: "he just said it"
NEG_BEFORE = -3200  # more than 200 ms before the end: the name isn't finished ("my lo...")
NEG_AFTER = 12000  # 750 ms after: the name has mostly left the window


def load(data, split):
    recs = []
    for m in glob.glob(os.path.join(data, split, "manifest*.jsonl")):
        for line in open(m):
            r = json.loads(line)
            p = os.path.join(data, split, r["id"] + ".wav")
            if os.path.exists(p):
                recs.append(r)
    return recs


def wav(data, split, r):
    x, _ = sf.read(os.path.join(data, split, r["id"] + ".wav"), dtype="float32")
    return x


class Stream:
    """One augmented stretch of audio as log-mel, and its labelled window ends."""

    def __init__(self, mel, ends, labels):
        self.mel, self.ends, self.labels = mel, ends, labels


def label_ends(n_frames, word_end):
    ks = np.arange(F.CTX - 1, n_frames)
    t = ks * F.HOP + F.WIN  # newest sample in the window
    if word_end is None:
        return ks, np.zeros(len(ks), np.int8)
    d = t - word_end
    lab = np.full(len(ks), -1, np.int8)
    lab[(d >= POS[0]) & (d <= POS[1])] = 1
    lab[(d < NEG_BEFORE) | (d > NEG_AFTER)] = 0
    keep = lab >= 0
    return ks[keep], lab[keep]


def build(data, split, recs, rng, pos_var, neg_var, pool, noise_minutes):
    by_voice = {}
    for r in recs:
        by_voice.setdefault(r["voice"], []).append(r)
    streams = []
    speech = [r for r in recs if r["kind"] == "neg_speech"]
    t0 = time.time()
    for i, r in enumerate(recs):
        x = wav(data, split, r)
        many = r["voice"].startswith(("lt_", "ls_"))  # hundreds of speakers with a few clips each: fewer copies per clip
        if r["kind"].startswith("pos"):
            for _ in range(2 if many else pos_var):
                s = rng.uniform(0.87, 1.15)  # (resampling: a smaller or larger speaker, and a little faster or slower)
                y = A.stretch(x, s)
                end = int(r["end"] * len(y) / len(x))
                y = y[: end + int(rng.uniform(0, 0.08) * SR)]
                if r["kind"] == "pos_prefix" or rng.random() < 0.3:
                    same = [c for c in by_voice[r["voice"]] if c["kind"] == "neg_speech"] or speech
                    cont = wav(data, split, same[rng.integers(len(same))])
                    gap = np.zeros(int(rng.uniform(0.0, 0.3) * SR), np.float32)
                    y = np.concatenate([y, gap, A.stretch(cont, s)[: int(rng.uniform(0.6, 2.0) * SR)]])
                pre_n = int(rng.uniform(0.3, 1.2) * SR)
                pre = np.zeros(pre_n, np.float32)
                if rng.random() < 0.4:  # talking just before the name
                    c = wav(data, split, speech[rng.integers(len(speech))])[-pre_n:]
                    pre[-len(c):] = c * rng.uniform(0.3, 1.0)
                z = np.concatenate([pre, y, np.zeros(int(0.5 * SR), np.float32)])
                z = A.mix(z, rng, pool)
                mel = F.logmel(z)
                ks, lab = label_ends(len(mel), pre_n + end)
                streams.append(Stream(mel.astype(np.float16), ks, lab))
        else:
            for _ in range((2 if many else neg_var) if r["kind"] == "neg_near" else (2 if many else 3)):
                z = np.concatenate([np.zeros(int(rng.uniform(0.2, 1.0) * SR), np.float32), A.stretch(x, rng.uniform(0.9, 1.1)), np.zeros(int(0.4 * SR), np.float32)])
                z = A.mix(z, rng, pool)
                mel = F.logmel(z)
                ks, lab = label_ends(len(mel), None)
                streams.append(Stream(mel.astype(np.float16), ks[::2], lab[::2]))
        if i % 500 == 0:
            print(f"  {split}: {i}/{len(recs)} clips ({time.time() - t0:.0f}s)", flush=True)
    # backgrounds alone: noise, music, babble, quiet rooms
    for _ in range(int(noise_minutes * 6)):
        n = 10 * SR
        z = A.noise(n, rng, pool) * 10 ** (rng.uniform(-40, -5) / 20)
        z = A.mic(z, rng).astype(np.float32)
        mel = F.logmel(z)
        ks, lab = label_ends(len(mel), None)
        streams.append(Stream(mel.astype(np.float16), ks[::4], lab[::4]))
    return streams


class Net(nn.Module):
    def __init__(self, mean, std, ch=(24, 48, 48, 64, 64), fc=96):
        super().__init__()
        self.register_buffer("mean", torch.tensor(mean, dtype=torch.float32).view(1, 1, 1, -1))
        self.register_buffer("std", torch.tensor(std, dtype=torch.float32).view(1, 1, 1, -1))

        def c(cin, cout, k, stride, pad):
            return nn.Sequential(nn.Conv2d(cin, cout, k, stride, pad, bias=False), nn.BatchNorm2d(cout), nn.ReLU())

        # 1.0 s x 40 mel -> 7 x 5 x C (time keeps its order, so it knows the name JUST ended) -> one score.
        # About 12 M multiply-adds per step (every 80 ms): ~0.2 ms on one laptop core.
        self.body = nn.Sequential(
            c(1, ch[0], (5, 3), (1, 2), (2, 1)), c(ch[0], ch[1], 3, 2, 1), c(ch[1], ch[2], 3, 2, 1), c(ch[2], ch[3], 3, (2, 1), 1), c(ch[3], ch[4], 3, (2, 1), 1),
        )
        self.head = nn.Sequential(nn.Flatten(), nn.Dropout(0.3), nn.Linear(ch[4] * 7 * 5, fc), nn.ReLU(), nn.Linear(fc, 1))

    def forward(self, mel):  # [B, 100, 40]
        x = (mel.unsqueeze(1) - self.mean) / self.std
        return torch.sigmoid(self.head(self.body(x)).squeeze(-1))


def window_lists(streams):
    pos = [(i, k) for i, s in enumerate(streams) for k, l in zip(s.ends, s.labels) if l == 1]
    neg = [(i, k) for i, s in enumerate(streams) for k, l in zip(s.ends, s.labels) if l == 0]
    print(f"  windows: {len(pos)} positive, {len(neg)} negative", flush=True)
    return pos, neg


def stack(streams, pick):
    return np.stack([streams[i].mel[k - F.CTX + 1 : k + 1] for i, k in pick]).astype(np.float32)


def mine(net, streams, neg, rng, n=60000, keep=6000):
    """The negatives the model likes most right now (hard negatives), from a random sample."""
    net.eval()
    sample = [neg[j] for j in rng.integers(len(neg), size=n)]
    scores = []
    with torch.no_grad():
        for b in range(0, n, 1024):
            scores.append(net(torch.from_numpy(stack(streams, sample[b : b + 1024]))).numpy())
    sc = np.concatenate(scores)
    top = np.argsort(-sc)[:keep]
    net.train()
    print(f"  mined {keep} hard negatives (score >= {sc[top[-1]]:.3f}; {int((sc > 0.5).sum())} of {n} over 0.5)", flush=True)
    return [sample[j] for j in top]


def batches(streams, rng, bs, steps, pos, neg, hard):
    for _ in range(steps):
        nh = (bs - bs // 4) // 3 if hard else 0
        pick = [pos[j] for j in rng.integers(len(pos), size=bs // 4)] + [neg[j] for j in rng.integers(len(neg), size=bs - bs // 4 - nh)]
        if nh:
            pick += [hard[j] for j in rng.integers(len(hard), size=nh)]
        x = stack(streams, pick)
        y = np.array([1.0] * (bs // 4) + [0.0] * (bs - bs // 4), np.float32)
        # SpecAugment-lite: a few masked mel bands
        for b in range(bs):
            if rng.random() < 0.3:
                f0 = rng.integers(0, F.NMEL - 6)
                x[b, :, f0 : f0 + rng.integers(1, 6)] = x[b].mean()
        yield torch.from_numpy(x), torch.from_numpy(y)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--steps", type=int, default=400, help="batches per epoch")
    ap.add_argument("--pos-var", type=int, default=6)
    ap.add_argument("--neg-var", type=int, default=4)
    ap.add_argument("--noise-minutes", type=float, default=15)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--neg-weight", type=float, default=2.0)
    ap.add_argument("--threads", type=int, default=1, help="more threads is slower on a busy 2-core box")
    ap.add_argument("--cache", default="", help="save/load the augmented features here (fast reruns)")
    ap.add_argument("--ch", default="24,48,48,64,64", help="channels of the five conv layers (the first model: 16,32,32,48,48)")
    ap.add_argument("--fc", type=int, default=96, help="width of the last hidden layer (the first model: 64)")
    a = ap.parse_args()
    torch.manual_seed(a.seed)
    torch.set_num_threads(a.threads)
    rng = np.random.default_rng(a.seed)
    recs = [r for r in load(a.data, "train") if not is_holdout(r["voice"])]
    print(f"{len(recs)} train clips", flush=True)
    sp = [r for r in recs if r["kind"] == "neg_speech"]
    pool = [wav(a.data, "train", r) for r in random.Random(a.seed).sample(sp, min(150, len(sp)))]
    import pickle
    if a.cache and os.path.exists(a.cache):
        streams = pickle.load(open(a.cache, "rb"))
    else:
        streams = build(a.data, "train", recs, rng, a.pos_var, a.neg_var, pool, a.noise_minutes)
        if a.cache:
            pickle.dump(streams, open(a.cache, "wb"), protocol=4)
    allmel = np.concatenate([s.mel[::5] for s in streams]).astype(np.float32)
    mean, std = allmel.mean(0), allmel.std(0) + 1e-3
    net = Net(mean, std, tuple(int(c) for c in a.ch.split(",")), a.fc)
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-3)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=3e-3, total_steps=a.epochs * a.steps)
    lossf = nn.BCELoss()
    pos, neg = window_lists(streams)
    hard = []
    for ep in range(a.epochs):
        net.train()
        if ep >= 3 and ep % 3 == 0:
            hard = mine(net, streams, neg, rng)
        tot, t0 = 0.0, time.time()
        for x, y in batches(streams, rng, 256, a.steps, pos, neg, hard):
            p = net(x)
            # misses and false wakes both matter; false wakes more (privacy)
            w = torch.where(y > 0.5, torch.tensor(1.0), torch.tensor(a.neg_weight))
            loss = (nn.functional.binary_cross_entropy(p.clamp(1e-6, 1 - 1e-6), y, reduction="none") * w).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tot += loss.item()
        print(f"epoch {ep + 1}/{a.epochs} loss {tot / a.steps:.4f} ({time.time() - t0:.0f}s)", flush=True)
        if a.cache:  # (a crash or a restart late in a long run: the weights so far are beside the cache)
            torch.save(net.state_dict(), a.cache + ".weights.pt")
    net.eval()
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    torch.onnx.export(net, (torch.zeros(1, F.CTX, F.NMEL),), a.out, input_names=["mel"], output_names=["p"],
                      dynamic_axes={"mel": {0: "batch"}, "p": {0: "batch"}}, opset_version=17, dynamo=False)
    print("wrote", a.out, os.path.getsize(a.out), "bytes")


if __name__ == "__main__":
    main()
