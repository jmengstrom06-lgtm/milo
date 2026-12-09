"""Write tests/fixtures/wake/features.json: the Python log-mel of a fixed made-up signal, so tests/wakeEngine.test.ts
can check the app's TypeScript features give the same numbers the model was trained on."""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import features as F

def signal(n=4000):
    s, out = 1, []
    for i in range(n):
        s = (s * 1103515245 + 12345) % 2147483648
        out.append(0.3 * np.sin(2 * np.pi * 440 * i / 16000) + 0.1 * np.sin(2 * np.pi * 1234.5 * i / 16000) + 0.05 * (s / 2147483648 - 0.5))
    return np.array(out, dtype=np.float32)

m = F.logmel(signal())
out = os.path.join(os.path.dirname(__file__), "..", "..", "tests", "fixtures", "wake", "features.json")
json.dump({"frames": int(m.shape[0]), "mel": [round(float(v), 4) for v in m.reshape(-1)]}, open(out, "w"))
print(out, m.shape)
