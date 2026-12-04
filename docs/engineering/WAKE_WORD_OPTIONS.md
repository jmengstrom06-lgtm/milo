# Wake word options: is openWakeWord worth adding?

Investigation only (Dec 4 2026), nothing added. Facts from the openWakeWord README; (check) = from memory.

## Today

- "Milo" is heard by whisper.cpp on the Mac (`src/main/wakeGate.ts`): a short clip is transcribed and the text
  is matched against the name and its common misspellings.
- Cost: about 2.2 s per check (Dec 4 logs). That is the floor on how fast the chime can come.
- It transcribes, it does not detect: it guesses spellings ("my low"), so we keep a list.

## What openWakeWord is

- A wake word detector that runs all the time on 80 ms frames of 16 kHz audio. Fully on-device, free.
- Three small models in a row: a mel spectrogram, a shared speech embedding (Google's, re-implemented), then a
  tiny classifier per wake word. Only the classifier is trained for a new phrase.
- Light: one Raspberry Pi 3 core runs 15 to 20 models in real time (README).
- Stated goal: under 5% missed wakes, under 0.5 false wakes per hour after tuning (README: small samples).

## Could it run in Milo (Electron, macOS arm64)?

- Yes, but it is a port, not a drop-in. The project is Python. The README says browser JavaScript is not on its
  roadmap; the models are ONNX, so the runtime is fine, but the audio plumbing around them must be rewritten.
- Likely shape: `onnxruntime-node` in the main process (has darwin-arm64 builds) (check), fed 80 ms frames from
  the renderer over the existing audio path. Roughly 200 to 300 lines of TypeScript for buffering, the mel and
  embedding windows, and the score smoothing. A native addon means one more thing to sign and notarize.
- Or `onnxruntime-web` (WASM) in the renderer: no native addon, a bit slower, still fast enough.
- Size: the ONNX files are a few MB together (check); onnxruntime-node adds tens of MB (check).

## Training a "hey milo" model

- Trained on synthetic speech (text-to-speech voices saying the phrase), plus lots of "not the phrase" audio.
  A Colab notebook makes a basic model in under an hour; the README says to use several thousand examples and
  that the simple notebook is not meant for production quality.
- "Milo" is short and sounds like "my low", "mellow", "Mila". Short names false-wake more. "Hey Milo" as the
  trained phrase is safer than "Milo" alone, which changes what students may say.
- Needs a real-voice test before shipping (20+ people, a classroom recording). That is the real work.

## License

- Code: Apache 2.0. Fine for Milo.
- The ready-made models: CC BY-NC-SA 4.0 (non-commercial). We would not ship those anyway.
- Our own "hey milo" classifier: the README does not say. It sits on the shared embedding model (Google's
  original is Apache 2.0) (check), and the training negatives may carry their own terms. Needs a real check
  before a paid launch.

## How it would fit the privacy gate

- Same rule, stronger: nothing leaves the Mac until the detector fires. It would replace "cut a line, then
  transcribe it" with "fire the instant the name is said", so the chime comes in about 0.1 to 0.3 s, not 2 to 4 s.
- Keep whisper as a second check for a while: wake fires, whisper confirms on the same audio, log disagreements
  (never the words). That gives real false-wake numbers before trusting it alone.

## Verdict

- Feasible, and the only way to get an instant chime. Not a quick win: a JS port, a new native dependency, a
  custom model, and a real-voice test set. About 1 to 2 weeks to do properly.
- Do it if the pilot shows the fixed whisper gate is still too slow or deaf. Cheaper first: whisper's
  `--prompt "Milo"` and a smaller audio context for short clips (both need real audio on Jake's Mac).
