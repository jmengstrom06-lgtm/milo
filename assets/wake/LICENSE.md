# Milo's wake word model (milo-wake.onnx)

- Made by Milo (tools/wakeword/train.py), Dec 2026. Part of Milo, under Milo's own license. Commercial use is fine.
- No third-party model inside: our own log-mel features (src/main/wakeFeatures.ts) and a small CNN trained from
  scratch. It does NOT use openWakeWord's melspectrogram or embedding models (their license is unclear for paid
  apps; see docs/engineering/WAKE_WORD_OPTIONS.md).
- Training audio was generated, not recorded:
  - Voices: Kokoro-82M (Apache 2.0), run with kokoro-onnx (MIT). The voices only made training data; nothing of
    Kokoro is inside this file.
  - Text: our own sentences (tools/wakeword/texts.py) and public-domain Project Gutenberg books (NLTK's selection).
  - Noise and music: made from numbers (tools/wakeword/augment.py).
- Runs with onnxruntime-node (MIT), which Milo already ships.
