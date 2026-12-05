# Milo's wake word model (milo-wake.onnx)

- Made by Milo (`tools/wakeword/train.py`), Dec 2026. Part of Milo, under Milo's own license. Commercial use is fine.
- No third-party model inside: our own log-mel features (`src/main/wakeFeatures.ts`) and two small CNNs trained from
  scratch by us (m4 and m5), stored in one file that averages their scores (`tools/wakeword/ensemble.py`). It does NOT use openWakeWord's melspectrogram or embedding models (their license is unclear for paid
  apps; see `docs/engineering/WAKE_WORD_OPTIONS.md`).
- Runs with onnxruntime-node (MIT), which Milo already ships.

## What it learned from (nothing below is inside the file; credit where the license asks for it)

| Audio | Source | License |
|---|---|---|
| Generated voices | Kokoro-82M, run with kokoro-onnx (MIT) | Apache 2.0 |
| Generated voices, 754 speakers | Piper `en_US-libritts-high` ("Trained from scratch on train-clean-360", its model card), run with piper-tts (GPL-3, a tool only). Dataset: LibriTTS, Zen et al. 2019, openslr.org/60 | CC BY 4.0 |
| Generated voices, 5 accents | MeloTTS English, MyShell.ai, run with sherpa-onnx (Apache 2.0) | MIT |
| Real people reading (never the name), ~34 min | LibriSpeech dev-clean / train-clean-100 subset, (c) 2014 Vassil Panayotov et al., openslr.org/12 | CC BY 4.0 |
| What the voices say | our own sentences (`tools/wakeword/texts.py`) and Project Gutenberg books (NLTK's selection) | ours / public domain |
| Noise, music, rooms | made from numbers (`tools/wakeword/augment.py`) | ours |

Not used for training, on purpose: every other Piper English voice we looked at (libritts_r, vctk, ryan, amy, joe,
alba, ...). Their model cards say "fine-tuned from lessac" (a research-only dataset license) and several come from
non-commercial datasets. They are used only to MEASURE the model (`tools/wakeword/gen_piper_eval.py`).

`tests/fixtures/wake/` (test audio, not shipped in the app) also holds about a minute of LibriSpeech test-clean
(CC BY 4.0, (c) 2014 Vassil Panayotov et al., openslr.org/12) and Kokoro voices.
