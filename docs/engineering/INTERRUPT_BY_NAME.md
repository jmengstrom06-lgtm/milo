# Interrupt by name: "Milo" heard while Milo is talking

Status: DESIGN ONLY (Dec 8, 2026). No code yet. Jake decides.

## The problem

Today a student can only stop Milo mid-sentence by being louder than him.

- While he talks the mic is "muted": `src/renderer/ears.ts` only measures loudness (`bargeBar`, `src/renderer/bargeRule.ts`).
- The wake engine is not fed while he talks (`engineOn()` needs `!this.muted`).
- Dec 8, Jake's Mac: his voice in the mic 0.101, the student's peak 0.152. The bar was 0.223. Lowering it to
  1.6 times his voice helps, but when his voice in the mic is as loud as the student's, no bar can tell them apart.
- A lower bar also makes it easier for him to interrupt himself.

Loudness can't fix this. The name can.

## The plan in one line

Keep feeding the on-Mac wake engine while he talks. A hit on "Milo" stops his voice at once, on the Mac, and the
line then goes through the same gate as every other hands-free line.

## What changes

1. **Feed the engine while he talks.** In `Ears.process`, the muted branch also sends each frame to
   `wakeEngine` (hands-free only, same throttles as today).
2. **A hit while he talks stops him.** A strict engine hit in the muted branch does what a loudness barge-in
   does today: `onBargeIn()` (his voice stops, on this Mac), the line starts from the ring buffer, `gate = "held"`.
3. **Nothing else is new.** From there the existing road runs: the audio from the hit on is HELD on this Mac
   until whisper on this Mac hears the exact name (2.5 s limit). Confirmed: the line goes on as a woken line.
   Not confirmed: the audio is dropped, and he says the one "talked over" line (`BARGE_HINT`) or picks up.
4. **Loudness stays as it is.** Two ways to interrupt: louder than him, or his name at any volume.

## Rule 6 holds exactly

- The engine and whisper both run on this Mac. No audio and no text leaves it before whisper confirms "Milo".
- The live-words connection may be opened early at a strict hit, with nothing sent on it. Same as today
  (`openEarly`, `stream_early`). Not confirmed: closed.
- A hit that whisper refuses sends nothing, ever. Same ration and hold-off as today (`MAX_ENGINE_CONFIRMS_MIN`,
  `REJECT_HOLD_MS`).
- No screenshot is taken by any of this. Stopping his voice changes nothing outside the Mac.
- Nothing is submitted or posted. Unchanged.
- The log gets labels and numbers only (`name_heard`, `name_confirmed`, a new `name_over_voice`), never words.

## What stops his own voice from waking him

He never says his own name on purpose, but a lesson line can contain "Milo", and a sound-alike can come out of
the speakers. Five guards, cheapest first:

1. **His lines are checked before they are spoken.** `say()` knows the text. If it contains "Milo" (or a known
   sound-alike: "my low", "mellow"), the engine is not fed for that line. Loudness still works for it.
2. **The mic already cancels his voice.** The mic is opened with `echoCancellation: true`, and his voice plays
   in the same window, so Chromium's canceller has the exact signal to subtract. The engine gets what is left.
   (To be measured on Jake's Mac: how much of his voice is left, on speakers and on AirPods.)
3. **A higher bar while he talks.** The strict threshold is raised while muted (a number picked from recordings
   of his own voice through the Mac's speakers, so that zero of them wake him).
4. **Whisper must agree.** A strict hit only stops the VOICE. Words only go on when whisper hears the exact
   name in the held audio. His own voice saying something else never becomes a request.
5. **A self-stop is not silent and not a loop.** If a hit stops him and whisper says no, he picks the line up
   again once (the same path a false "echo" takes today), and engine hits are ignored for the rest of that line.
   At most one false stop per line.

## What it costs

- CPU: the engine already runs all the time while he listens. Running it while he talks too adds its share
  for those seconds only (target stays under 3% of a core).
- Risk: a false stop mid-sentence. Guard 5 caps it at one per line. The bench below must show it is rare.

## Tests it needs (all free, no network)

1. `tests/wakeEngineEars.test.ts`, new cases with the fake engine, fake whisper and fake cloud:
   - a strict hit while muted stops the voice at once and holds the audio. Nothing is sent before whisper agrees.
   - whisper says no: nothing sent, connection closed, he picks the line up once, engine ignored for that line.
   - whisper slow, missing, erroring, rationed: nothing sent, ever.
   - an unsure hit while muted does nothing at all (no stop, no connection).
   - a line of his that contains "Milo": the engine is not fed for that line.
   - push-to-talk mode: the engine is not fed while muted (unchanged).
   - mic off, mute, mode change, quit while a hit is held: the held audio is freed.
2. `tests/speedMarks.test.ts`: `name_over_voice` comes before `name_confirmed`. No `audio_out` or `stream_open`
   with audio before `name_confirmed`. The presence report fails if there is.
3. `tests/fakeStudentTalk.test.ts`: a new family, "Milo, ..." said over him at any loudness: he stops, the
   question is answered, he offers to pick up. And the same line without the name does nothing but the hint.
4. `npm run eval:wake` with a new clip set: his own voice (every voice he ships with) played through the Mac's
   speakers into the mic, for an hour of real lesson lines. Bar: zero self-wakes at the raised threshold.
   A second set: a student saying "Milo" over his voice at low, normal and high volume. Bar: found at least as
   often as on the held-out set, within 300 ms.
5. On Jake's Mac: `npm run presence` adds `name_over_voice` (count, false stops, ms to stop). PASS needs zero
   audio sent before `name_confirmed` and at most one false stop in a 10 minute lesson.

## What Jake decides

1. Go or no go.
2. Speakers only first, or AirPods too (the canceller behaves differently).
3. On a false stop: pick the line up again (my pick), or stay stopped and say the hint.
4. Whether the raised threshold may make "Milo" over his voice a little harder to catch than "Milo" in silence.

## Not in this plan

- Telling the student's voice from other people's. A stranger saying "Milo" can stop him. Same as today.
- Interrupting with no name and no loudness. That would mean sending room audio somewhere. Never.
