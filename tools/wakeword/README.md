# Milo's wake word: how the model is made and measured

Everything here costs $0: no paid AI or speech calls. Nothing in this folder ships in the app. What ships is
`assets/wake/milo-wake.onnx` + `milo-wake.json` (and the license note beside them).

## What you need

```
pip install torch onnx onnxscript onnxruntime kokoro-onnx piper-tts sherpa-onnx soundfile scipy numpy
```

Downloads (all from GitHub; put them where you like and point the scripts at them):

| What | Where | License | Used for |
|---|---|---|---|
| Kokoro-82M voices (`kokoro-v1.0.onnx`, `voices-v1.0.bin`) | github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0) | Apache 2.0 | training |
| MeloTTS English (5 accents: US, British, Indian, Australian, default) | github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-en.tar.bz2 | MIT (MyShell.ai) | training |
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
python3 tools/wakeword/gen_melo_train.py --out $D --melo $M --shard 0/2               # and --shard 1/2 (M = vits-melo-tts-en)
python3 tools/wakeword/prep_librispeech.py --src $LS --out $D

# 2. audio the model never trains on (other voices, another TTS engine, real readers)
python3 tools/wakeword/gen_tts.py --split test --out $D --kokoro $K
python3 tools/wakeword/gen_piper_eval.py --out $D --piper $P --shard 0/2              # and --shard 1/2

# 3. train the two nets (about 1 h and 1.3 h on 2 cores), then put them in one file
python3 tools/wakeword/train.py --data $D --out /tmp/ww/m4/milo-wake.onnx --epochs 30 --cache /tmp/ww/streams4.pkl
#   m5: two more Piper passes first (gen_piper_train.py's docstring: --tag b, --tag c), then a wider net
python3 tools/wakeword/train.py --data $D --out /tmp/ww/m5/milo-wake.onnx --epochs 32 --ch 32,64,64,96,96 --fc 128 --cache /tmp/ww/streams5.pkl --threads 2
python3 tools/wakeword/ensemble.py /tmp/ww/m4/milo-wake.onnx /tmp/ww/m5/milo-wake.onnx assets/wake/milo-wake.onnx
#   (m4 was trained before the b and c passes existed: to remake it exactly, move manifest.piperb*/piperc* aside first)

# 3b. thresholds: picked on the DEV sets only (voices held back from training + the Kokoro test voices)
python3 tools/wakeword/make_clipset.py --data $D --set val
python3 tools/wakeword/make_clipset.py --data $D --set test
python3 tools/wakeword/fast_trace.py $D/clipset_val assets/wake/milo-wake.onnx /tmp/ww/val.json
python3 tools/wakeword/fast_trace.py $D/clipset_test assets/wake/milo-wake.onnx /tmp/ww/test.json
python3 tools/wakeword/pick.py --val /tmp/ww/val.json --val-dir $D/clipset_val --test /tmp/ww/test.json --test-dir $D/clipset_test --out assets/wake/milo-wake.json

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

- `texts.py` what is said. `gen_tts.py`, `gen_piper_train.py`, `gen_melo_train.py`, `gen_piper_eval.py`, `prep_librispeech.py` make the clips.
- `augment.py` rooms, mics, noise (all made from numbers or from our own clips). `features.py` the log-mel the app
  also computes (`src/main/wakeFeatures.ts`; a test checks they match).
- `train.py` one net. `ensemble.py` two nets in one file (their mean). `pick.py` the thresholds (dev sets only). `make_clipset.py` long recordings with the name at known places. `evalClips.ts` streams them
  through the app's real engine (`npm run eval:wake`). `fast_trace.py` the same scores, batched.

## In vitest, and the full set

- `npx vitest run tests/wakeEngine.test.ts`: the real shipped model on `tests/fixtures/wake` (6 names quiet + 6 noisy,
  the Dec 4 near misses, about a minute of real readers). About 3 s.
- `npm run eval:wake -- <clip set>`: the full sets (held-out: about an hour through the real engine code, or minutes
  with `--trace`). $0: no network, no paid calls. Not part of vitest.
