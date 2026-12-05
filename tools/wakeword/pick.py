"""Pick the shipped thresholds from score traces of the DEV sets only (never the held-out set), and write milo-wake.json.

  python3 tools/wakeword/pick.py --val <val trace> --val-dir <clipset_val> --test <test trace> --test-dir <clipset_test> \
      --out assets/wake/milo-wake.json

Traces come from fast_trace.py. The rule (privacy first):
  strict = the LOWEST value on the grid with ZERO strict false wakes on the ordinary talk of BOTH dev sets
           (val: voices held back from training; test: the Kokoro test voices). A strict hit wakes him at once.
  unsure = the lowest value on the grid (most names found). An unsure hit sends nothing: whisper on this Mac checks
           it first, so its only cost is an extra on-device check.
"""

import argparse
import json

GRID_STRICT = [0.8, 0.9, 0.95, 0.98, 0.99, 0.995, 0.999]
GRID_UNSURE = [0.05, 0.1, 0.2]
SR = 16000


def replay(steps, strict, unsure):
    """The app's decision (wakeEngine.ts Decider): strict at once; unsure waits one step; 1.5 s refractory."""
    quiet = -1
    pend = None
    hits = []
    for st in steps:
        s, at = st["s"], st["at"]
        w = pend
        pend = None
        if at < quiet:
            continue
        if s >= strict:
            hits.append(("strict", at))
            quiet = at + int(1.5 * SR)
            continue
        if w is not None:
            hits.append(("unsure", w))
            quiet = at + int(1.5 * SR)
            continue
        if s >= unsure:
            pend = at
    return hits


def score(trace, d, strict, unsure):
    D = json.load(open(trace))
    found = n = instant = fa = 0
    hours = 0.0
    for c in ["quiet", "noisy"]:
        x = D[c]
        hits = replay(x["pos"], strict, unsure)
        for e in x["ends"]:
            m = [k for k, a in hits if e - 4800 <= a <= e + 16000]
            n += 1
            found += bool(m)
            instant += "strict" in m
        segs = json.load(open(f"{d}/{c}_neg.json"))
        for k, a in replay(x["neg"], strict, unsure):
            g = next((g for g in segs if g["from"] <= a <= g["to"] + 9600), None)
            if k == "strict" and (g is None or g["kind"] == "neg_speech"):
                fa += 1
        hours += sum(g["to"] - g["from"] for g in segs if g["kind"] == "neg_speech") / SR / 3600
    return {"found": found / n, "instant": instant / n, "fa": fa, "hours": hours}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--val", required=True)
    ap.add_argument("--val-dir", required=True)
    ap.add_argument("--test", required=True)
    ap.add_argument("--test-dir", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    unsure = GRID_UNSURE[0]
    strict = None
    for s in GRID_STRICT:
        v = score(a.val, a.val_dir, s, unsure)
        t = score(a.test, a.test_dir, s, unsure)
        print(f"strict {s}: val instant {v['instant']:.1%} found {v['found']:.1%} FA {v['fa']} in {v['hours']:.2f} h | "
              f"test instant {t['instant']:.1%} found {t['found']:.1%} FA {t['fa']} in {t['hours']:.2f} h")
        if strict is None and v["fa"] == 0 and t["fa"] == 0:
            strict = s
    if strict is None:
        raise SystemExit("no strict on the grid is free of false wakes on the dev sets: do not ship this model")
    out = {
        "model": "milo-wake.onnx",
        "strict": strict,
        "unsure": unsure,
        "pickedOn": "voices held back from training (clipset_val) and the Kokoro test voices (clipset_test): the lowest strict with no false wake on their ordinary talk. Never the held-out set.",
        "note": "strict: he wakes at once (an unproven wake until whisper on this Mac agrees). unsure: whisper on this Mac confirms first.",
    }
    json.dump(out, open(a.out, "w"), indent=2)
    open(a.out, "a").write("\n")
    print("picked", out["strict"], out["unsure"])


if __name__ == "__main__":
    main()
