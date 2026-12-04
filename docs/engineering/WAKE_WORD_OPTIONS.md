# Wake word: Milo's own engine

Dec 4 2026. Was an investigation ("is openWakeWord worth adding?"); now built. "Milo" is heard by Milo's own small
model on the Mac in a fraction of a second, with the whisper check as backup.

## License gate (checked Dec 4 2026)

| Piece | License | Verdict |
|---|---|---|
| openWakeWord code | Apache 2.0 | Fine, but we don't ship it. We copied the design (80 ms steps, a small classifier), not the code. |
| openWakeWord `melspectrogram.onnx`, `embedding_model.onnx` | Unclear. README: "All of the included pre-trained models are licensed under CC BY-NC-SA 4.0" (non-commercial). The embedding is a re-implementation of Google's Apache 2.0 model, but the repo never carves it out. Five GitHub issues ask exactly this (#313, #338, #346, #348, #357); none has a maintainer answer. | **Blocked.** Not shipped, not used. |
| Google's original `speech_embedding` (TF Hub / Kaggle) | Apache 2.0 per openWakeWord's README (not confirmed: the Kaggle page doesn't show a license to our fetcher) | Would be the clean substitute, but this build box's network refuses tfhub.dev, kaggle.com and storage.googleapis.com. Not used. |
| **What we ship:** our own log-mel features + a small CNN trained from scratch | Ours (Milo's license) | **Clean.** No third-party weights inside. |
| onnxruntime-node 1.23.2 | MIT | Already shipped (Kokoro). No new dependency. |
| Kokoro-82M (the voices that made the training audio) | Apache 2.0, "deployed in numerous projects and commercial APIs" (model card). Voices are in the same Apache repo. | Fine. Only used to make data; nothing of it is in the model. Downloaded via kokoro-onnx's GitHub release (kokoro-onnx: MIT). |
| espeak-ng (turns text into phonemes for Kokoro, at data time only) | GPL-3 | Fine: a tool we run, not shipped. Its output isn't covered. |
| Text | Our own sentences + Project Gutenberg (public domain, NLTK's selection) | Fine. |
| Noise, music, rooms | Made from numbers (`tools/wakeword/augment.py`) | Fine. |
| Ruled out | Porcupine (paid). Piper voices (each voice has its dataset's license, some non-commercial; their host was blocked anyway). Real speech corpora such as LibriSpeech (CC BY 4.0 would be fine, but openslr.org, Hugging Face and archive.org are blocked here). | |

Verdict: clean path found and used. If Jake wants the stronger Google embedding later: allow kaggle.com (or
tfhub.dev) on the network, convert Google's model ourselves, confirm its Apache 2.0 page, retrain the classifier.

## How it works

- `src/main/wakeFeatures.ts`: 16 kHz audio, 25 ms windows every 10 ms, 40 log-mel bands. Same numbers as the
  training side (`tools/wakeword/features.py`); a test checks they match.
- `src/main/wakeEngine.ts`: every 80 ms, the model scores the last 1.0 s. `strict` hit = open the line now.
  `unsure` hit = the whisper check on the Mac confirms first. 1.5 s refractory. Runs in the main process on
  onnxruntime-node, 1 thread. The line opens ~200 ms before the moment it fired (about where the name ended), so the
  first word of the request isn't clipped; nothing said before the name is ever sent.
- `src/renderer/ears.ts`: the mic sends every frame (hands-free, mic on, Milo not talking, not quiet hours). Strict
  hit: chime and listening at once, the go-ahead window opens, the line streams from the hit. While the engine hears a
  whole line, the slow whisper checks are skipped for it. Engine not loaded, failed, stuck (2 s) or paused: the
  whisper gate, exactly as before. A failure is logged once as a label (`"ears","wake_engine_off"` /
  `"wake_engine_fallback"`), never words.
- Quiet hours pause the engine (as asked); the whisper gate covers those hours, so hands-free still works then,
  just slower. If Jake would rather keep the fast engine on in quiet hours, delete one line in App.tsx
  (`e.enginePaused`).
- After a wake: Flux decides the end of turn, with a 700 ms local backstop (was 1.8 to 3.2 s); words that stop
  mid-thought ("and", "so", "the", "of", "to", "um", "uh", "like") get up to 1.5 s more. Before a wake: unchanged.
- Live words under Milo only for a line after a wake (or push-to-talk); faded while arriving, solid when final.

## Retrain

```
pip install --break-system-packages torch onnx onnxscript kokoro-onnx soundfile scipy
# kokoro-v1.0.onnx and voices-v1.0.bin from github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0)
# gutenberg.zip from raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/, unzipped
python3 tools/wakeword/gen_tts.py --split train --out $DATA --kokoro $KOKORO --shard 0/2   # and 1/2, in parallel
python3 tools/wakeword/gen_tts.py --split test  --out $DATA --kokoro $KOKORO --shard 0/2   # and 1/2
python3 tools/wakeword/train.py --data $DATA --out assets/wake/milo-wake.onnx
python3 tools/wakeword/make_clipset.py --data $DATA --set val && npm run eval:wake -- $DATA/clipset_val --pick
python3 tools/wakeword/make_clipset.py --data $DATA --set test && npm run eval:wake -- $DATA/clipset_test
```

The clip audio is not committed (hundreds of MB). `tests/fixtures/wake/` holds a small fixed sample that vitest runs
through the real model.

## Results

See "Measured" below (filled in by the run that produced the shipped model).
