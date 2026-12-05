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
| Piper `en_US-libritts-high` (904 speakers) | Model card: "Trained from scratch on train-clean-360" (LibriTTS, CC BY 4.0). Run with piper-tts (GPL-3, a tool only). | Fine for training, with credit (assets/wake/LICENSE.md). |
| MeloTTS English (5 accents) | MIT (MyShell.ai), run with sherpa-onnx (Apache 2.0) | Fine for training. |
| LibriSpeech dev-clean / train-clean-100 subset (real readers, never the name) | CC BY 4.0 | Fine for training, with credit. test-clean: measuring only. |
| Other Piper voices (libritts_r, vctk, ryan, amy, joe, alba) | Model cards: fine-tuned from "lessac" (research-only dataset) and/or non-commercial data | **Measuring only, never training.** |
| Ruled out | Porcupine (paid). | |
Verdict: clean path found and used. If Jake wants the stronger Google embedding later: allow kaggle.com (or
tfhub.dev) on the network, convert Google's model ourselves, confirm its Apache 2.0 page, retrain the classifier.

## How it works

- `src/main/wakeFeatures.ts`: 16 kHz audio, 25 ms windows every 10 ms, 40 log-mel bands. Same numbers as the
  training side (`tools/wakeword/features.py`); a test checks they match.
- `src/main/wakeEngine.ts`: every 80 ms, the model scores the last 1.0 s. `strict` hit = wake now. `unsure` hit = the
  whisper check on the Mac confirms first. 1.5 s refractory. Runs in the main process on onnxruntime-node, 1 thread.
  The line opens exactly at the hit (it fires about 50 ms before the name fades): nothing said before it is sent.
- Hold the audio. A strict hit chimes and shows Listening at once, but the audio from the hit on is held ON THE MAC:
  no stream, no live words, nothing sent. Whisper on the Mac hears the 2 s up to the hit; only if it hears the exact
  name within 2.5 s does the held audio go on (then live). No, a mishearing, busy, rationed, missing, an error or
  late: the buffer is deleted, he relaxes quietly, only a label is logged, nothing is acted on. **Audio that can
  leave the Mac on a false wake: none.** A line said in the go-ahead window of a wake still waiting is held the same
  way. The buffer is bounded by the line cap (20 s) and goes with the line (mute, mic off, mode change, auto-pause,
  quit). After any non-confirmation, strict hits are checked by whisper BEFORE he chimes, for 30 s.
- Engine confirmations have their own ration (6 a minute), apart from the whisper gate's 24: a lecture can't starve
  a real "Milo". Over it, engine hits are ignored for that minute (the whisper gate still hears every line).
- Added delay: none for the chime. A request that ends before whisper answers waits for it: whisper usually
  answers 0.5 to 1.5 s after the hit, and the line needs the request plus 700 ms of quiet, so a short request
  ("Milo, what's due") waits about 0 to 1 s more; at most 2.5 s after the hit, then it is dropped.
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

Every step, with the downloads and their licenses: `tools/wakeword/README.md`. Running notes (every model tried,
with scores): `tools/wakeword/NOTES.md`.

## Measured (Dec 4 2026, the shipped model: m4 + m5 averaged, 3.1 MB, strict 0.98 / unsure 0.05)

Thresholds picked on dev voices only (`pick.py`). Held-out set: 856 names quiet and 856 noisy, 214 voices of another
TTS engine the model never heard; 3.57 h of talk without the name (0.80 h of it real people reading).

| | Quiet | Noisy | Target |
|---|---|---|---|
| Names found (strict, or unsure and whisper confirms) | 97.8% | 96.7% | 97% |
| Instant (strict alone: chime well under 300 ms; the audio then waits for whisper) | 50.0% | 37.7% | (all, ideally) |
| Strict false wakes on ordinary talk | 0 in 3.57 h | | at most 1 per 8 h |
| Strict hits on sound-alike phrases ("my low", "mylo") | 51 of 670 homophone clips, 6 of 3,202 near misses | | whisper refuses these |
| When it fires, vs the end of the name | p50 -41 ms, p90 +20 ms (plus a 64 ms mic frame and IPC) | | |
| CPU (both nets + features) | 0.88% of one 2.3 GHz Xeon core | | under 3% of one M1 core |

How much to trust it:
- Every positive name in every test set (val, Kokoro test, held-out, the vitest sample) is synthetic: no real person
  says "Milo" anywhere in our data. Only the no-name talk includes real people (LibriSpeech).
- The held-out set was used to COMPARE models (m4, m5, their mean), once each, never to pick thresholds. Comparing
  models on it is still a choice made on it: these figures are a little optimistic for that reason too.
- Speakers: the training voice model (Piper libritts-high) and the held-out one (Piper libritts_r) voice the same
  904 real LibriTTS readers. Checked Dec 4: 28 of the 150 held-out LibriTTS-R speakers are also training speakers
  (other TTS model, same person). Without them: found 97.4% quiet / 96.8% noisy, instant 48.9% / 36.3% (744 names
  each). The VCTK and single voices share no speakers with training.
- Every name in the held-out set is a TTS voice, and its noise is made like the training noise. Real students into
  a MacBook mic will do worse. Read these as an upper bound.
- British voices (VCTK) are the weakest group. Only about half the names are instant; the rest wait for whisper
  (about 0.5 to 1.5 s), so "under 300 ms" holds for about half of real wakes at best.
- 0 false wakes in 3.57 h does not prove "at most 1 per 8 h": that needs about 24 h of ordinary talk with none.
- The whisper gate still checks every line the engine didn't wake on, so a missed name is slower, never lost.

To close the gap, real recordings (consented, kept for training, never from users' sessions without a clear opt-in):
- About 50 people (more is better: 100), mixed accents and genders, each saying "Milo" / "Hey Milo" 20 to 30 times:
  alone, before a request, mid-sentence, fast and slow, at 0.5 m and 2 m from a MacBook's built-in mic.
- Conditions: a quiet room, a dorm room with music or TV, a cafe or dining hall, a lecture hall, AirPods mic too.
- Plus 20 to 30 h of ordinary student talk with no "Milo" in it (lectures, study groups, TV) from the same mics, for
  false wakes. Then: fine-tune on it, re-pick thresholds on a held-back slice, measure on people never used.
- On Jake's Mac, the session log already counts the real numbers: `"wake_engine_second"` (whisper's verdict on
  every strict hit) and `"wake_refused"`.
