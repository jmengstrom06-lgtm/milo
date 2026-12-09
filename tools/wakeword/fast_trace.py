"""Every 80 ms step's score over a clip set, in batches (minutes instead of an hour on a small box). The same
steps and numbers as the app's engine fed from the first sample (checked against tools/wakeword/evalClips.ts).

  python3 tools/wakeword/fast_trace.py <clipset dir> <model.onnx> <out.json>
  npm run eval:wake -- <clipset dir> --trace <out.json>        # the report, at the thresholds in milo-wake.json
"""
import json
import os
import sys

import numpy as np
import onnxruntime as ort
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F  # noqa: E402

d, model, out = sys.argv[1], sys.argv[2], sys.argv[3]
so = ort.SessionOptions()
so.intra_op_num_threads = int(os.environ.get("THREADS", "1"))
s = ort.InferenceSession(model, so, providers=["CPUExecutionProvider"])


def trace(path):
    x, _ = sf.read(path, dtype="int16")
    x = x.astype(np.float32) / 32768
    x = x[: len(x) // 1024 * 1024]  # the mic sends whole 1024-sample frames
    steps = []
    nfr = (len(x) - F.WIN) // F.HOP + 1
    ks = np.arange(F.CTX - 1, nfr, F.STEP)  # the engine's first score is at its 100th frame, then every 8th
    for b0 in range(0, len(ks), 4096):
        kk = ks[b0 : b0 + 4096]
        a, b = (kk[0] - F.CTX + 1) * F.HOP, kk[-1] * F.HOP + F.WIN
        mel = F.logmel(x[a:b])
        off = kk - (kk[0] - F.CTX + 1)
        batch = np.stack([mel[o - F.CTX + 1 : o + 1] for o in off])
        for i in range(0, len(batch), 512):
            p = s.run(None, {"mel": batch[i : i + 512]})[0]
            steps += [{"s": float(v), "at": int(k * F.HOP + F.WIN)} for v, k in zip(p, kk[i : i + 512])]
    return steps, len(x) / 16000 / 3600


D = {}
for c in ["quiet", "noisy"]:
    ends = [m["end"] for m in json.load(open(f"{d}/{c}_pos.json"))]
    pos, _ = trace(f"{d}/{c}_pos.wav"); neg, h = trace(f"{d}/{c}_neg.wav")
    D[c] = {"ends": ends, "pos": pos, "neg": neg, "h": h}
json.dump(D, open(out, "w"))
print("wrote", out)
