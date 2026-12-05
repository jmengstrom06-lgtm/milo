# Wake word: running notes (newest at the bottom)

Scratch lives in /tmp/ww (data, logs, traces in h/). Copies of anything hard to remake: /home/claude/wake-scratch.
Held-out set = Piper libritts_r (150 speakers), vctk (60), ryan/amy/joe/alba + real LibriSpeech test-clean.
856 names x quiet/noisy, 3.57 h of ordinary talk. Never trained on, never used to pick thresholds.
"instant" = strict hit alone. "found" = strict or unsure (unsure waits for whisper). FA = strict hits per hour of ordinary talk.

| Run | What | Held-out result |
|---|---|---|
| m1 (was shipped, 630 KB) | Kokoro voices only, 15 epochs | at shipped 0.999/0.5: instant 3.7%, found 48.5%. Missed half of unseen voices. |
| m2 | m1 + hard-negative mining, 24 epochs | worse: found ~46%. |
| m3 | m2 + more Kokoro speech | died at epoch 7 in the first restart. Not finished, not needed. |
| m4 (630 KB) | + 754 LibriTTS speakers (Piper libritts-high), 5 MeloTTS accents, 34 min real LibriSpeech, 30 epochs | found 94.5% quiet / 93.5% noisy (unsure 0.1). At strict 0.98: instant 56% / 42%, 0 FA in 3.57 h. At 0.95: 66% / 55%, 1 FA. Underfits (val = held-out). |
| m5 (2.5 MB) | m4 data + two more passes per speaker (b: same wording; c: name after random words), wider net 32,64,64,96,96 fc 128, 32 epochs | dev pick strict 0.995 (m4 needs 0.999: a val false wake at 0.995). Held-out at 0.995/0.05: found 97.3% quiet / 95.4% noisy, instant 47.2% / 33.9%, 0 FA. Beats m4 at every matched point (m4 at 0.999: found 94.9/94.2, instant 27/13). |
| **e45 (3.1 MB, shipped)** | the mean of m4 and m5 in one onnx file (`ensemble.py`). The one improvement round: free to test from the traces already made. | dev pick strict 0.98 (val instant 42.4% vs m5's 33.0; Kokoro test found 99.0% vs 96.3). Held-out at 0.98/0.05: **found 97.8% quiet / 96.7% noisy, instant 50.0% / 37.7%, 0 strict FA in 3.57 h** (0.80 h real readers). Strict hits on sound-alike phrases: 6/3202 near misses, 51/670 homophones ("my low", "mylo": whisper's second opinion refuses these). Real engine code on val = traces exactly; CPU 0.88% of one 2.3 GHz Xeon core. |

Tried and dropped: scoring the mean of two steps (kills instant hits faster than false wakes).

## Decisions so far
- Piper voices other than libritts-high are measuring-only (lessac lineage / non-commercial data).
- Whisper still checks every line the engine did not wake on (engineSoleEar off): the engine only adds speed.
- A strict hit is an unproven wake until whisper agrees. Line opens exactly at the hit (OPEN_BACK 0).

- Dec 4 evening (takeover): m5 had finished and been scored; its swap into assets/wake was correct (0.995 = the dev
  rule). Tried the m4+m5 mean on dev first, it won there, then looked at held-out once: better on every line. Stopped
  there, as asked: no more rounds.
- Targets not met on held-out: noisy found 96.7% (target 97%), and only 50% / 38% of names are instant (under 300 ms);
  the rest wait for whisper (about 0.5 to 1.5 s). 0 FA in 3.57 h cannot show "at most 1 per 8 h" (needs about 24 h
  of talk with 0 to show it at 95%).
- Privacy fix: a strict wake whisper refuses (or hears only a mishearing) now throws its line away on the Mac and
  closes the stream at once (before: the rest of the line went to the cloud as the go-ahead request).

- Dec 4 night (review: CHANGES NEEDED): hold the audio. A strict hit chimes at once but nothing leaves the Mac until
  whisper confirms within 2.5 s; any non-confirmation deletes the held audio. Worst case on a false wake: no audio
  out. Engine confirmations: own ration, 6/min. Tests: tests/wakeEngineEars.test.ts section 8.
- Honesty: all positive names in every set are synthetic. Held-out compared models (m4, m5, mean), never picked
  thresholds. Speaker overlap CHECKED: 28 of 150 held-out LibriTTS-R speakers are also training speakers (same
  reader, other TTS model). Without them: found 97.4 / 96.8, instant 48.9 / 36.3. 0 FA in 3.57 h cannot show
  1 per 8 h.
- Fixtures: tests/fixtures/wake is about 6.8 MB (two 2.6 MB no-name files with the real readers). Left as is: a
  squash merge of this branch keeps only the final copy; a plain merge also keeps the older blobs (about 3 MB).

- After the hold change: typecheck clean; vitest 3328 passed, 1 skipped; smoke under Xvfb: all 16 flows PASS
  (math-sandbox left out), wake_engine_ready strict 0.98 unsure 0.05.

- Re-review fix: each held line waits on its OWN check (heldOn); an older hit's answer can't release or trust a
  newer hit's line, and only the latest check talks to the app. A pause drops a check still running, so it can't
  hold up the next real line. vitest 3330 passed, 1 skipped; smoke 16 PASS.

- Final check fix: every pause path (quiet hours, mute, mic off, mode change, auto-pause, push-to-talk, quit) goes
  through dropUnconfirmed(): a strict wake still waiting for whisper closes its window, its held audio is deleted,
  the 30 s hold starts. Table test (section 10) failed first on all 7 paths. vitest 3337 passed, 1 skipped; smoke 16 PASS.

## Resume
- Training: `python3 tools/wakeword/train.py --data /tmp/ww/data --out /tmp/ww/m5/milo-wake.onnx --epochs 32 --ch 32,64,64,96,96 --fc 128 --cache /tmp/ww/streams5.pkl --threads 2 > /tmp/ww/logs/train_m5.log`
  (weights so far: /tmp/ww/streams5.pkl.weights.pt, saved each epoch).
- Score: `python3 tools/wakeword/fast_trace.py /tmp/ww/data/clipset_heldout <model> /tmp/ww/h/<run>_heldout.json`, then
  `npm run eval:wake -- /tmp/ww/data/clipset_heldout --model <dir> --trace <json>`.
- Ship: `python3 tools/wakeword/ensemble.py /tmp/ww/m4/milo-wake.onnx /tmp/ww/m5/milo-wake.onnx assets/wake/milo-wake.onnx`,
  then `python3 tools/wakeword/pick.py --val h/e45_val.json --val-dir data/clipset_val --test h/e45_test.json --test-dir data/clipset_test --out assets/wake/milo-wake.json`.
- Done: e45 adopted, fixtures rebuilt, docs. typecheck clean; vitest 3314 passed, 1 skipped (120 files, 89 s);
  smoke under Xvfb (electron ., math-sandbox left out as the known flake): every other flow PASS, and the app logged
  wake_engine_ready strict 0.98 unsure 0.05. Left: real voices (see WAKE_WORD_OPTIONS.md, "Measured").
