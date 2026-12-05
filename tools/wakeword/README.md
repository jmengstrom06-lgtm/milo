# Milo's wake word: how the model is made and measured

Everything here costs $0: no paid AI or speech calls. Nothing in this folder ships in the app. What ships is
`assets/wake/milo-wake.onnx` + `milo-wake.json` (and the license note beside them).

## What you need

```
pip install torch onnx onnxscript onnxruntime kokoro-onnx piper-tts soundfile scipy numpy
```

Downloads (all from GitHub; put them where you like and point the scripts at them):

| What | Where | License | Used for |
|---|---|---|---|
| Kokoro-82M voices (`kokoro-v1.0.onnx`, `voices-v1.0.bin`) | github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0) | Apache 2.0 | training |
| Piper `en_US-libritts-high` (904 speakers) | github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-libritts-high.tar.bz2 | trained from scratch on LibriTTS, CC BY 4.0 | training |
| LibriSpeech subset (real readers, ~58 min) | `git clone --depth 1 https://github.com/csukuangfj/librispeech-subset` | CC BY 4.0 | dev-clean: training. test-clean: measuring only |
| Piper `libritts_r-medium`, `vctk-medium`, `ryan`, `amy`, `joe`, `alba` | same sherpa-onnx release page (`vits-piper-<name>.tar.bz2`) | fine-tuned from "lessac" (research-only) and/or non-commercial data | **measuring only, never training** |
| Gutenberg books (text) | raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/gutenberg.zip | public domain | text to read out |

## Make the data, train, measure

```
D=/tmp/ww/data   K=<kokoro dir>   P=<dir with the unpacked piper voices>   LS=<librispeech-subset>
export WAKE_GUTENBERG=<unzipped gutenberg folder>

# 1. training audio
python3 tools/wakeword/gen_tts.py --split train --out $D --kokoro $K --shard 0/2      # and --shard 1/2, in parallel
python3 tools/wakeword/gen_piper_train.py --out $D --piper $P --shard 0/2             # and --shard 1/2
python3 tools/wakeword/prep_librispeech.py --src $LS --out $D

# 2. audio the model never trains on (other voices, another TTS engine, real readers)
python3 tools/wakeword/gen_tts.py --split test --out $D --kokoro $K
python3 tools/wakeword/gen_piper_eval.py --out $D --piper $P --shard 0/2              # and --shard 1/2

# 3. train (about an hour on 2 cores), then pick thresholds on voices held back from training
python3 tools/wakeword/train.py --data $D --out assets/wake/milo-wake.onnx --epochs 30 --cache /tmp/ww/streams.pkl
python3 tools/wakeword/make_clipset.py --data $D --set val
python3 tools/wakeword/fast_trace.py $D/clipset_val assets/wake/milo-wake.onnx /tmp/ww/val.json
npm run eval:wake -- $D/clipset_val --trace /tmp/ww/val.json --pick

# 4. the honest report: the held-out set
python3 tools/wakeword/make_clipset.py --data $D --set heldout
npm run eval:wake -- $D/clipset_heldout            # the real engine code, about an hour; add --why for the phrases
#   or, in minutes, with the same numbers:
python3 tools/wakeword/fast_trace.py $D/clipset_heldout assets/wake/milo-wake.onnx /tmp/ww/heldout.json
npm run eval:wake -- $D/clipset_heldout --trace /tmp/ww/heldout.json

# 5. the small committed sample that vitest runs (tests/wakeEngine.test.ts)
python3 tools/wakeword/make_clipset.py --data $D --set sample --out tests/fixtures/wake
python3 tools/wakeword/fixture_features.py        # only if features.py changed
```

## What is in the held-out set (and what is not)

- The name: 214 voices from another TTS engine (150 LibriTTS speakers the model never heard, 60 British VCTK
  speakers, 4 single voices), each saying it alone, at the start, in the middle and at the end of a sentence, at
  speeds 0.8 to 1.25, once in a quiet room and once with echo plus babble, music or hum at 5 to 15 dB.
- Without the name: the Dec 4 near misses and 40 other sound-alikes in those voices, about 83 minutes of ordinary
  talk in those voices, and 24 minutes of real people reading (LibriSpeech test-clean), also quiet and noisy.
- No voice, no wording of the name and no book in it is in the training data.
- What it is NOT: real people saying "Milo" into a MacBook mic. Every name in it is a TTS voice, and the noise is
  made the same way as the training noise. Read its numbers as an upper bound, not as what Jake will see.

## Files

- `texts.py` what is said. `gen_tts.py`, `gen_piper_train.py`, `gen_piper_eval.py`, `prep_librispeech.py` make the clips.
- `augment.py` rooms, mics, noise (all made from numbers or from our own clips). `features.py` the log-mel the app
  also computes (`src/main/wakeFeatures.ts`; a test checks they match).
- `train.py` the model. `make_clipset.py` long recordings with the name at known places. `evalClips.ts` streams them
  through the app's real engine (`npm run eval:wake`). `fast_trace.py` the same scores, batched.
