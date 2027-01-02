# How to prove Milo works

Every change is checked before it merges. "It compiled" and "the unit tests pass" are not proof that a student
gets the right result. For each area below: run its check, and only call it done when the bar is met.

## The loop (every change)

1. `npm run typecheck` and `npx vitest run` (pure logic, about 1,000 tests).
2. Push the branch. CI runs the real-AI benches in parallel (`.github/workflows/writing-eval.yml`):
   `eval:writing`, `eval:doc`, `eval:classes`, `eval:assignments`, `eval:area`, `eval:guide`. A push runs the
   fixed PR slice (`EVAL_SLICE=pr`, every category; docs/engineering/EVAL_SLICES.md) of only the benches that push
   changed, never the full suites. When the PR is final (reviewed, nothing left to push), add the `full-evals`
   label: that runs the full suites once on that commit (only the benches the PR touches). A push after that takes
   the label off: add it again on the new final commit. Merge only when every check is green, including
   `full evals passed` (a full pass on the PR's current head commit). Every real-AI job has a dollar cap
   (`MILO_EVAL_MAX_USD`) and fails over it. Locally, `EVAL_SLICE=pr npm run eval:classes` runs the slice; no
   variable = the full bench.
3. A bench that fails is a finding, not noise: read its `!!` line, fix the cause, push again. Never loosen a
   bench to make it pass unless the bench itself was wrong (say so in the commit).
4. After it ships, read the student's next real log (below) and confirm the change did what it should.

## Area by area

### Writing papers ("Do it for me")
- **Bench:** `eval:assignments` (sorting, spec, single part, end to end on several assignment types, stop and
  finish, research down, problem set, source fit) and the real-assignment set in `evals/real/` when present.
- **Done means:** every part written to length; required source count met with on-topic sources; every in-text
  citation in the reference list and every reference cited; no chat text, markdown or made-up personal stories
  (missing experiences are yellow `[YOUR EXAMPLE: ...]` spots); the self-check passes; first part within 120s.
- **Real check:** read the Google Doc it produced (Drive connector) against the instructions, not just the log.
- **Watch it write:** the end-to-end bench writes into a stand-in Google Doc (`evals/fakeDocs.ts`): the doc must
  open within 40s, real text must show up in it within 130s, and it must end as the full paper with no
  placeholder left. `tests/liveDoc.test.ts` checks every Docs range the reveal sends.

### Homework help (Teach me / Help me / Do it for me, worksheets)
- **Bench:** `eval:writing` (sources, discussion, reading), `eval:sweep`, `eval:preflight`, `eval` (router).
- **Done means:** the right mode, correct answers on the bench problems, nothing submitted for the student.
- **Discussion posts:** nothing about the student's life is made up, in the post or a reply: it is a `[YOUR EXAMPLE: ...]`
  spot, or marked `[CHECK: ...]` by the check after writing, and nothing with an open spot can be posted. The post is
  really there, or he says he couldn't write it. Tests: `tests/discussionHonest.test.ts`, `tests/discussionWhole.test.ts`,
  `tests/discussionChange.test.ts`, `tests/draftLine.test.ts`. **Real check:** `"discussion","personal_flagged"`; a few real
  prompts read by eye, since too many `[CHECK]` marks on a good post is a failure too.
- **"Answered" means answered:** a stand-in ("x", "?", "n/a") is asked for once more, then never counted and never typed
  into a box; on the card it says he couldn't work it out. One that can be right ("x", "undefined", "n/a", "{}") counts when
  real work stands behind it. Tests: `tests/noAnswer.test.ts`, `tests/shownAnswers.test.ts`, `tests/honestRound2.test.ts`.
- **Several problems in a picked area:** `eval:area` (real AI on real screenshots: a 13-question test with #2
  marked wrong, part of a page, lettered parts, one named problem) and `tests/problemQueue.test.ts`. Done means
  he starts at the first problem in the area, lists every one in it (none outside), asks "all nonstop or one at
  a time", then goes in number order. "Solve all the problems in my area" never turns into a whole-page sweep.
- **Real study guide:** `eval:guide` runs the exact asks that failed on Nov 30 against Jake's Geology Lab Final
  study guide in a document viewer (`evals/fixtures/geology-study-guide.html`): picked area, "first ten, stop
  after each", "do one through thirteen" (read-only page: answers on the card, never "couldn't fill", never a
  jump to the top of the doc, answers checked against the guide's own key), and a picked area with the fast
  answers (no scrolling).

- **A problem with parts (a, b, c):** `tests/lessonParts.test.ts`, `tests/lessonWiring.test.ts`,
  `tests/voiceChunks.test.ts` (every voice path, the fallback voice too) (no AI: a recorded 3-part lesson, a fake voice and
  a fake audio device). Done means the purple box sits on the whole problem until he speaks, moves to a part only
  when the voice starts that part's first chunk, never on a timer; "Part A of 3" on the box; next / go back /
  repeat that / just do part B and the arrow keys stop at the first and last part; parts that are not printed in
  the problem are never shown (quietly one problem); the box is hidden if the page moved since he looked; "explain it differently" sends the old explanation
  with "don't reuse this" and the third ask offers a worked example. **Real check:** `"lesson","parts"` (claimed,
  kept, why) and `"app","lesson_part"` lines in the session log, next to the `"voice","play"` lines.
### The right class, and class study guides
- **Tests:** `tests/taskClass.test.ts` (the order: named, screen, last task, ask; a clash asks),
  `tests/kitTaskClass.test.ts` (the Dec 4 run replayed through the Kit's IPC: one class for every step),
  `tests/classGuide.test.ts` (a fake D2L and a fake Google Docs: the exam, the files, Sources, the folder).
- **Done means:** a Kit task's class is decided once and every step keeps it; a guess is never used to save (Milo
  asks with two classes and "No class"); a study guide names the exam D2L has (or asks), is built from the class's
  own files, lists only files it really read, and lands in Google Docs under `Milo Study Guides/<Class>` with a
  linked copy in Milo's notes. No class files: he says so.
- **Real check:** `"kit","task_class"` (class, how, why) then `"kit","class"` lines with one `task` and one class;
  `"guide","exam"`, `"guide","material"` (file names only) and `"guide","built"`.

### Deadlines and grades
- **Bench:** `eval:classes` (40 questions about grades, quizzes, discussions, turn-ins).
- **Done means:** every number comes from D2L data, never guessed; sign-in problems say so plainly.
- **Tests:** `tests/dueWindow.test.ts` (which days a "what's due" line asks for: the one rule in
  `src/renderer/dueWindow.ts` that the app and the fake student share).

### First run (the first impression)
- **Tests:** `tests/firstRun.test.ts` (every line 15 words or fewer, titles, days, grades, school search).
- **Walk it:** a preview with fake D2L data (`preview/`, not committed: mount `FirstRun` with a fake `window.milo`)
  and screenshot every step on four paths: sign in, already signed in, sign-in closed, nothing due.
- **Done means:** under 60 seconds to the offer, at most 3 taps before the classes show up, real voice from the
  first word (a quiet account is made at launch), never a bad grade out loud, no dead ends (every path ends on a
  button that does something).
- **Real check:** the `firstrun_*` lines in the session log, with the seconds at each step.

### Studying a document section by section ("teach me lab 1", "move on", "lab 3", "go back")
- **Tests:** `tests/studySection.test.ts` (find a section up or down, read all of it across screens, next and
  previous by name), `tests/studyNav.test.ts` (Jake's exact words, follow-ups, things that are not moving on).
- **Bench:** `eval:guide` studies the real Geology study guide with real AI: Lab 1, "move on" to Lab 2 (all of
  it, down to the last specimen), "lab three", "go back". Each lesson must come from that section only, know the
  next one by name, and never say it lacks the handout.
- **Done means:** "move on" never teaches from memory, never answers "I can't", never operates another app.

### Reliability (never stuck, never loses work)
- **Tests:** `tests/writeResume.test.ts`, `tests/d2lState.test.ts`; bench "stop and finish" and "research down".
- **Done means:** a stop, quit, crash, Google or D2L sign-out keeps the work and offers to finish it.

### Big jobs and this month's AI (Dec 31)
- **Tests (no AI, no network):** `tests/bigJob.test.ts` (room first, the id on every call, a late answer, an older server, a crash, the ceiling, a
  $1.50 project day on the strong model), `tests/bigJobWired.test.ts` and `tests/homeworkWindowMain.test.ts` (each feature's own code: kind, size,
  how it ends, what the student reads), `tests/monthWords.test.ts` (every word, the same on the Mac and the phone).
  `tests/bigJobServer.test.ts`: the app's code against the server's own code on a throwaway Postgres (skipped where there is none).
- **Done means:** a whole job starts only when there is room for it, and if not the student hears what fits; a failed one says it was given back; nothing
  small waits for the server. The contract is `docs/jobs-and-budgets.md`; what makes an AI call part of a job is `src/main/bigJob.ts`.
- **Look at it:** Home at 75, 90 and 100% on the phone (`node mobile/test/look.mjs home-month`) and on the Mac, also at 480 x 560.
- **Real check:** `"job_room","open"` (kind, size, how the server answered, ms) and `"job_room","end"` in the session log. `ms` is never over about 1000.

### Quitting and the mic (privacy)
- **Tests:** `tests/quit.test.ts` (every quit path, streams that hang, force-exit at 3s, the name "Milo"),
  `tests/wakeGate.test.ts` (hands-free sends nothing to the cloud before "Milo" is heard on the Mac),
  `tests/micPrivacy.test.ts` (no clips unless debug, no one else's words in the log, hands-free off by default).
- **Done means:** Quit always finishes within 3s; while listening, nothing leaves the Mac until "Milo"; the mic pill
  shows whenever the mic is on.
- **Dev builds:** hands-free needs the on-device whisper tool (`npm run build:whisper`) and its model. A dev build
  without them can't hear "Hey Milo" at all (fail-closed: nothing is sent); use push-to-talk (⌘⇧Space).
- **Real check:** in the session log, `"ears","wake_check"` lines (result and time, never words), `"main","quit_start"`
  then `"quit_ready"` within a second or two, and no `"ears","clip"` lines unless `MILO_DEBUG_CLIPS=1`.

### The wake word engine ("Milo" heard in a fraction of a second, on the Mac)
- **Tests:** `tests/wakeEngineEars.test.ts` (a fake engine, a fake whisper, a fake cloud: a strict hit chimes at
  once but its audio is HELD on this Mac until whisper hears the exact name within 2.5 s, then only audio from the
  hit on leaves; rationed, missing, slow, erroring or refusing whisper = nothing sent, ever; a minute of sound-alikes
  sends nothing; the held buffer is freed on mic off, mute, mode change, auto-pause, quit; an unsure hit sends
  nothing before whisper agrees; a card is confirmed by whisper only; answers from before a pause, mute or mode
  change never act; engine off, failed, loading or stuck = the whisper gate; whisper still checks every line the
  engine did not wake on) and `tests/wakeEngine.test.ts` (features match training, the hit decision, every failure
  is a label logged once, and the real shipped model on the small sample in `tests/fixtures/wake`).
- **Bench ($0, no network):** `npm run eval:wake -- <clip set>` streams long recordings through the app's real
  engine and reports names found, false wakes per hour, latency and CPU. How to build the clip sets, and what the
  held-out set is: `tools/wakeword/README.md`. Results: `docs/engineering/WAKE_WORD_OPTIONS.md`.
- **Known limit:** when the whisper gate (not the engine) hears "Milo" with a request mid-line, the line goes on from
  the start of the check window that heard it (up to about 1 s plus the window before the name), because the
  on-device check returns a label, not word times. If the engine also hit inside that window, it is cut at the hit.
- **Done means:** on the held-out set, at the shipped thresholds: names found, strict false wakes on ordinary talk
  and latency as written in WAKE_WORD_OPTIONS.md, and never worse after a retrain. A retrain that scores worse on
  the held-out set is not shipped. The held-out set is never used to train or to pick thresholds.
- **Real check (only a Mac and real voices can do this):** in the session log, `"ears","wake_engine"` (kind, score,
  lag: never words), `"wake_engine_second"` (what whisper said about each strict hit: the real false-wake count),
  `"wake"` with `unproven`, then `"wake_proven"` or `"wake_refused"`; `"wake_engine_off"` / `"wake_engine_fallback"`
  at most once per launch. Chime within 300 ms of the end of the name; under 3% of one core in Activity Monitor.

### The new Milo look (preview: the light and the line)
- **Switch:** pref `newMilo`, off by default. Jake turns it on with the hidden shortcut Cmd+Option+Shift+M (a
  notice says "New Milo look on" / "off") or `MILO_NEW_LOOK=1`. The Settings row "New Milo look (preview)" shows only
  while it is on, so students never see it. Off means the app is exactly as before.
- **Tests:** `tests/newMilo.test.ts` (every pose is N points, morphs stay finite, he rests on the line in every
  stationary pose, the moment for each real signal, reduced motion, stitches follow job steps, the check is never
  a swoosh, every pose and morph frame turns smoothly, and the Dive: hidden while under, surfaces at the
  destination, ends in his J, short hops glide, reduced motion fades, a retarget mid-dive) and
  `tests/characterState.test.ts`.
- **Render check:** `MILO_CHROMIUM=<chrome> npx tsx tools/newmilo-shots/shots.ts <dir>`: headless Chromium (WebGL2
  through SwiftShader) acts out every moment on a dark and a white screen and saves 2x screenshots (the Dive frame by
  frame on a stepped clock: settle, under, surfacing, resolved; and 4x close-ups of the curves). It fails on an
  empty canvas, a page error or a renderer that isn't WebGL2. Look at the pictures, not just the exit code.
- **Done means:** nothing pixelated or banded at 2x, the line razor sharp, he always rests on the line when still,
  60fps on Jake's Mac with the GPU mostly idle at rest, and clicks and file drops on Milo still work.

### The black block Milo (preview body for the new look)
- **Switch:** pref `miloBody` ("light" by default; "block" = 3D, "flat" = the same Milo drawn flat). `MILO_BLOCK=1` or
  `MILO_BLOCK=flat` turns it on for one run. Off means the light look and the frog are exactly as before.
- **Tests:** `tests/blockMilo.test.ts` (a picture per moment, every change stays finite, the corner's light follows real
  job steps and the student's voice, an arm up only when he needs an OK, same motion at 30 and 120 fps, reduced motion
  holds still, the leap follows the app's own move plan, the switch).
- **Render check:** `MILO_CHROMIUM=<chrome> npx tsx tools/blockmilo-shots/shots.ts <dir>`: every moment, both bodies, on a
  dark and a white screen, plus `sheet-dark.png` and `sheet-white.png`. Look at the sheets, not just the exit code.
- **Done means:** on Jake's Mac he is smooth, clicks and file drops on him still work, and at rest Activity Monitor shows
  no more energy use than the light look. If 3D costs too much, the overlay uses "flat" and Home base keeps 3D.

### The new home base (Dec 25, off by default)

- **Switch:** pref `newHome`; `MILO_HOME=1` turns it on for one run (with the new look and the block Milo). Off means
  the old home is exactly as before.
- **Free tests:** `npx vitest run tests/homeWork.test.ts tests/blockMilo.test.ts tests/newMilo.test.ts`.
- **Decided Dec 26:** Jake said yes to the three homework channels (`milo:work-list`, `milo:work-save`, `milo:work-remove`).
  They are in `CHANNELS_TODAY`; P7 passes.
- **What they do:** homework answers are kept in `work.json` in the app's own folder on this Mac. Never synced or sent.
- **By hand on a Mac (not done yet):** home opens with the real classes and due dates; a homework run shows
  "Your homework, 3 of 10 answered" and Stop ends it; with home closed, run a homework, open home, it is in Library;
  half-screen width; signed out and offline say so; note the fan and battery with home left open.
- **One Milo** (`src/renderer/oneMilo.ts`, `tests/oneMilo.test.ts`, mac-smoke flow "one-milo"): he is drawn in home or on the
  screen, never both. By hand on a Mac: open home, he leaves the screen; cover home fully with Chrome, he is on the screen;
  half and half, he stays home; start a job, he walks off home and shows up on the screen; close home, he is on the screen.
  While he is home, click and scroll in another app right where he used to stand: it must work. The mic sign never hides.
  Known: with "Hide Milo" chosen in the menu bar, a heads-up can keep him away from home until it is answered.
- **Rooms** (`home/base/data.ts`, `Rooms` in `Shell.tsx`, `tests/rooms.test.ts`): Solve, Write, Study, Research, Plan open 3 or 4
  tools under the message box and on every class page, where they already know the class. A tool that isn't built is not there.
- **Home steps aside** (`src/main/aside.ts`): an ask about the page behind (Snap, Check my work, this homework) puts a Home base
  that covers the screen in the Dock first. By hand on a Mac: home full size over Chrome, click Snap and Solve: Chrome shows, the
  box can be drawn. Same from macOS full screen. At half a screen home stays.
- **The click card** (`MiloCard.tsx`): ask box, Snap, Look, Talk, Home. Only with `newHome`; otherwise the old menu.

### Speed (fast after the student stops talking)
- **Tests:** `tests/localRoute.test.ts` (the common commands route on the Mac in well under 50 ms; checked against
  the router bench's own labels; the early do-mode look only for a trusted line, never before a needed OK),
  `tests/lookFast.test.ts` (the fast look: picture and locate call, the box first, the lesson streamed line by line),
  `tests/lookFastReview.test.ts` (never teach one problem while the box sits on another, no wrong reuse, no promised
  parts, at most one extra paid call), `tests/progressLine.test.ts` (one progress line at 1.5 s, none when the answer
  lands first, voice starts on the first sentence; no timed line while a wake is checked on this Mac or the student is
  mid-line) and `tests/latency.test.ts` (the timing marks and the report). No AI.
- **Report ($0, no network):** `node tools/latency-report.cjs [session.jsonl ...]` (no files: the newest log in
  `~/Milo Logs`). Milliseconds per request, labels only, never words.
- **Done means:** a local route needs no router call; something is said or shown within 1.5 s of every request;
  a timed line never cuts off "Milo, ..." (a wake still being checked, or the student talking).
### Lesson controls in hands-free ("next", "go back" with no "Milo")
- **Tests:** `tests/lessonVoiceOnMac.test.ts` (only while a lesson is up; heard ON this Mac by the same
  on-device check as the wake word; a whole short line only (3.5 s at most, one check from its start); a line with
  "Milo" wakes him as usual; a late answer after the lesson closed does nothing; nothing reaches the cloud) and
  `tests/openingAnswerHeard.test.ts` ("Teach it, please." right after "teach it, or do it?" is never room talk).
- **Known limit:** while he waits on "Ready for part B?", any short "yes", "ok", "go" or "ready" in the room moves
  on, and "huh" / "what was that" repeats. It only moves the box; no words leave the Mac.
- **Dec 12 (L2, Jake: "accurate and more private"):** when he is NOT waiting, everyday words ("yeah", "ok", "what
  was that", "come again", "what did you say", "again", "back up", "start over", "go on") need "Milo", and are not
  read as a lesson line either (`sideTalk` in src/main/wakeGate.ts). Unchanged with no name: stop / hold on / pause /
  wait, and commands that name the lesson (next, next part, go back, go to part C, repeat that, keep going).
  Tests: `tests/listenL2.test.ts`. The student's reply right after he talks (L1): `tests/listenL1.test.ts`.
- **Dec 12 (L3, Jake, option B):** a short answer begun within 5 s after "Your turn. What do you get?" ends counts
  with no "Milo" (5 words at most; `src/main/answerLine.ts`). The window opens only when that line was played aloud
  (voice off, or shown on screen only: no window). What counts, matched to the lesson's ANSWER (round 2):
  a number only within 10x of a number in the answer (percents and decimals both ways, cents, "one seventy one" =
  1.71, word numbers in the answer; no number in the answer, no number counts); a letter, "option B" or "the second
  one" only when 2+ lettered options ("A. ... B. ..." / "A) ... B) ...") are printed in the problem or his question;
  a word or phrase only from the answer, or one of the two things his question offers ("mafic or felsic?"); a term
  in capitals from the problem ("SAM") only when heard in capitals or in the answer ("Sam" drops); yes/no only for a
  yes/no question, true/false only for a true-or-false one; a lone "turn" never. Only a short answer is free: any
  other window line keeps today's rule and uses one of the two no-name replies, and once both are used the mic sends
  `answerOnly` and the gate skips the lesson-line judge. One answer, then the window closes; any line of his closes
  it too. Tests: `tests/listenL3.test.ts`, `tests/listenL3b.test.ts`. **Real check:** `"ears", "answer_window"`
  (`open`, then `used` with its ms: never words).
- **Real check:** `"ears","local_command"` (the control label only) then `"route_instant"` with `how: "on_mac"`.

- **Real check (a Mac):** in the session log, the `"lat"` marks for each request (heard_final, route_start,
  route_done, capture_done, locate_done, box_shown, first_step_ready, first_audio, progress_line, done),
  `"route_local"` lines for the instant routes, and `"progress_line"` at most once per request (and
  `"progress_line_skipped"` when a wake or the student's own line held it back).

### The box follows the page, and words show fast (Dec 7)
- The box is found again ON the Mac after a scroll or a dragged window (`src/main/pageFollow.ts`: the problem's
  picture is matched in a fresh screenshot; no AI, nothing sent). Free tests: `tests/pageFollow.test.ts` (drawn
  pages at many scroll positions, half off screen, gone, a different page, a blank patch: the exact pixel or "not
  found", never a wrong spot), `tests/boxFollow.test.ts` (what the screen shows, the hint, the wiring).
- Not on screen: no box, "Scroll back to problem N", and it comes back by itself. A new layout (zoom, resize):
  "Look again" (a tap on it, or a click / arrow key on Next or Back) makes ONE small call, at most once per 10 s,
  logged as `cost extra_call why=box_relocate`. A picture is never sent just because the page changed, and never
  from a spoken "next" (that can be anyone in the room).
- Log marks: `name_heard`, `name_confirmed`, `stream_open`, `first_word` (ears), `scroll_stop`, `box_redrawn`,
  `box_offscreen`, `box_missing`, `box_watch` (app), `box_moved`, `box_hidden`, `box_relocate` (lesson). Labels
  and milliseconds only.
- **On Jake's Mac, after a real run: `npm run presence`.** It prints PASS / FAIL / NOT MEASURED for: name confirmed
  <= 600 ms, first word <= 1200 ms, a follow-up's first word <= 1000 ms, box back <= 300 ms after a scroll stops,
  no `box_missing`, nothing sent before the name is confirmed, page watching under 3% of one core. It exits 1 on FAIL.
- Every change and every night (free): `tests/speedMarks.test.ts` fails if the marks come out of order, if a
  stream starts or audio goes before `name_confirmed`, or if the checker would pass a slow name (> 0.6 s), a
  missing box, or early audio. Real speed can only be measured on a Mac with a mic: that is the `npm run presence` line.
- Privacy rule since Dec 7 (Jake's decision): the live-words connection may be OPENED when his name is probably
  heard (`stream_early`); NOTHING is sent on it until whisper on this Mac confirms the name; not confirmed, it is
  closed (at once on a "no", after 5 s at the latest, at most 6 a minute). Seven Dec 4 tests in
  `tests/wakeEngineEars.test.ts` were changed from "no connection opened" to "no audio, no forced end, and closed"
  (`silentConnectionOnly`). `npm run presence` fails on `audio_out` before `name_confirmed`.

### The lesson gate, the real-screen replay, and the live feed (Dec 7, afternoon)
- **Lesson gate.** Every printed part gets lines; a lesson move never ends in silence (a stale run, an error, or
  2.5 s without a word and the lesson is picked up again from that part, logged as `lesson_recover`); the notebook
  line stands on its own. `tests/lessonGate.test.ts`. `npm run presence` also prints `next_spoke`, `lesson_rescue`,
  `parts_lines`, `notebook`, `first_step` and fails on any of them.
- **Replay from a real screen.** `npm run dev:record` saves the problem's own column of the screen (gray, this Mac
  only, `~/Milo Logs/replay`). A recording goes in `tests/fixtures/replay/<name>` with an `expect.json` made by
  `node tools/replay-truth.cjs <folder> <screen width px>` (exhaustive, independent of the follower) and looked at
  by a person. `tests/replayReal.test.ts` runs the real follower over every recording. With no recording it shows
  as a to-do, never a pass. A change to `src/main/pageFollow.ts` is not done until it passes on the recordings.
- **Live screen feed** (Jake's decision): the box follows from live frames (`src/renderer/feedFollow.ts`,
  `screenFeed.ts`), screenshots are the fallback. Frames are read, compared and dropped on this Mac. macOS shows
  its recording indicator while a lesson's box is up. `tests/feedFollow.test.ts`. The log says `box_feed on / off`.
- **Done means:** `npm run presence` prints RESULT: PASS from one real run on Jake's Mac. Not before.

### Stop-and-explain: the lesson door and the fake student (Dec 8)
- **One door.** Anything said, typed or clicked while a lesson is open is decided in `src/main/lessonDecider.ts`
  (pure): the words, the lesson's state and the AI router's answer (or none) go in, ONE action comes out. Code
  holds the rules: a question is never a move, a move is never a question, nothing said about the lesson leaves
  or restarts it, "stop" keeps the place for "keep going", do mode only from a line that is surely the student's.
- **The fake student:** `npx vitest run tests/fakeStudentTalk.test.ts tests/fakeStudent.test.ts` ($0, no network,
  about 270,000 moves). It prints one line: `FAKE STUDENT SCORE: N of M scenario families pass`. Families: a
  question mid-sentence and after a part, stop, keep going, explain again, do it for me, the same problem again,
  every order of moves, misheard moves and stops, room talk, the AI down, the AI wrong, the "Ready for part B?"
  window, the go-ahead window, loose wording, another problem, everything mixed, and Jake's own script.
- **Done means:** every family passes, and a new failure from a real log becomes a new family the same day.
- **Real check (a Mac):** `"app","lesson_decide"` lines (the action, the router's pick), `"barge_dropped"` when he
  was talked over by a line with no name, and the stop-and-explain script in claude/milo-master-prompt.md.

### The real app on a Mac (smoke test)
- **Test:** `npm run smoke:mac` (`tests-e2e/macSmoke.ts`) launches the built `Milo.app` and walks it: launch,
  Milo's art loads, the math checker's sandbox (real math, nothing reachable, a long run cut off while the app keeps ticking), first run (name, school, done), chat with a reply on screen, the paper review panel beside the chat (a pasted paper; the review, the chat and Milo never overlap, and the review's header, middle and buttons each keep their own space), Home base, a minute idle,
  settings, the new look (no switch for students while off; turned on, his canvas draws; its switch turns it off), Quit with exit code 0, then a second launch: hands-free on (Chromium's fake mic), the mic-on pill shows,
  nothing goes to the cloud, and Cmd+Q quits within 3s. Runs on PRs that touch `src/` (`.github/workflows/mac-smoke.yml`) and nightly.
- **How:** smoke mode (`MILO_SMOKE=1`, `src/main/smoke.ts`): its own data folder, no prompts, no telemetry or
  updates, and a local stand-in server (`tests-e2e/stubServer.ts`) instead of Milo's. No accounts, keys or network.
- **Done means:** every `SMOKE PASS` line in the job log, no crash report, no renderer or main-process error.
  Screenshots and logs are in the `mac-smoke` artifact.

### The Chrome extension with the real app
- **Test:** `npm run smoke:extension` (`tests-e2e/extensionReal.ts`) loads `extension/` in a real Chromium and connects it to the
  built app: both sides say connected, a command opens a page and reads it, quit, a fake app, a second start, a hard kill, the
  0.1.0 extension, and an older app's connection file. Then with no debugger at the extension's worker: left alone for over a
  minute it stays connected, and a worker that was stopped comes back by itself, on a tab, and after the app starts again (the
  lines say how long each took). `MILO_SMOKE_BROWSER=chrome` runs it all in the installed Google Chrome. Runs on pushes that touch `extension/` or `src/main/bridge.ts`, on a Mac
  and on Linux (`.github/workflows/extension.yml`), and by hand.
- **Done means:** the last line says `EXTENSION GREEN` with 0 SKIP (on GitHub a SKIP is a FAIL). A NOTE doesn't turn the run red and is read, not ignored: a quit that was unclean or took over 3 s (with its times; in step 3, with the extension connected, an unclean one is a FAIL), and a wait of over 10 s for a browser to connect or to show where it stands (the SEEN line above it has each step).
- **Not in it:** the Chrome Web Store way of finding Milo (native messaging), and a Mac that itself was asleep.

## Reading a real run

- Logs are on Jake's Mac in `~/Milo Logs/session-*.jsonl` (times are UTC). Newest file = latest run.
- Assignment runs: grep `"src":"assignment"` (opened, sorted, spec, sources, source_fit, part, citations,
  written) and `"src":"research"` (which database answered, any failures).
- Anything that took over a minute with no new event is a stall: find the last event and why it waited.

## Traps we've already hit

- CI machines get a fresh research allowance every run, so a rate limit only shows up on a real Mac. Research
  goes through Milo's server (`backend/milo-research`, secret `OPENALEX_API_KEY`); check its logs in Supabase.
- A word in a syllabus (a publisher's name, "achieve") once sent a paper to "can't do this one". Sorting rules
  must look at the assignment's name first.
- The model sometimes talks to the student instead of writing; `notAssignmentText` drops that.
- Secrets never go in the app or the repo. Only Supabase function secrets.

## Dec 8: a line said over him during a lesson (privacy rule change, approved by Jake)

Rule before: in hands-free, no audio or text leaves the Mac until "Milo" is confirmed on the Mac.
Change (Jake, Dec 8, "option A with the guards"): while a homework lesson is open and the student talks OVER
Milo, the line is read on this Mac (the same on-device check that listens for "Milo") and its TEXT may go on
without the name, only when all of these hold:
1. `lessonLine` (src/main/lessonLine.ts) judges it a lesson control or a question about the work. Anything else
   is dropped on the Mac.
2. It is handled by `lessonLineIn` (App.tsx): not sure (`trusted: false`), and it can only act inside the lesson.
   "Not about the lesson" from the door does nothing. No new picture of the screen, no task, no leaving.
3. The voice is at the student's usual level (not `tooFar`), longer than a cough, and at most 9 s.
4. Audio is never sent for this. Only the text, and only to answer or route the lesson line.
Widened the same evening (Jake: "go"): the same holds for a line that BEGINS within 20 s of him finishing a
line while a lesson is open, with one part or several ("Ready for part B?" ... "do part b for me"). Limits, from the independent
review: two such lines in a row at most, then the name is needed again; nothing is read this way until this Mac
knows the student's usual loudness; his own words coming back are dropped (`isEchoOfAny`) and raise the bar to
interrupt him; the line is never sure, even if a "Milo, ..." turn arrives while the router is answering.
Second independent review (Dec 8, late): the 20 s is measured from THIS line's own start (a line the wake engine
opens later never inherits an older line's start time); an echo is only possible while he talks or in the 1.5 s
after he stops, so a later reply that repeats his words ("I'm ready for part B") is the student's; an off-topic
question with one math word and a person or outside thing in it ("how do I add you on snapchat") is dropped; and
"do part B" always runs the calculator (a shortcut that let a part stand on its lesson's earlier check was removed:
three reviews each found wrong answers it would have passed as checked).
Third pass (Dec 9): "stop" is the whole line (`isStop`), never a line that begins with "wait"; and a line he
began to speak during, or that starts or ends while he is speaking, is echo-checked like one said over him.
Also: "Milo" said alone, then the request begun before the on-Mac name check answered: the line in progress when
the EXACT name is confirmed is the request (`promoteLine`), only if it is under 3 s old and the app's window is open.
Unchanged: no lesson open, and not right after he spoke or over him, means a line with no "Milo" goes nowhere. The real-app
smoke test (nobody says Milo, nothing about listening goes to the cloud) is unchanged and must stay green.
Check: `npx vitest run tests/lessonLine.test.ts`. On the Mac: interrupt him with "why do we divide?" (answered,
log shows `barge_line` then `lesson_line`), and with "what do you want for dinner?" (he says how to reach him,
log shows `barge_dropped`, no `lesson_line`).

### Tool registry (Dec 17, slice A)
- **Tests:** `tests/toolRegistry.test.ts` (the 6 tools, their lookups both ways, frozen, no digits or links in the text Milo reads) and
  `tests/toolRegistryDrift.test.ts` (the list is checked against the real source: every Intent kind classified, every claimed
  IPC channel listed, every function, button and preload call is real). No AI, no network.
- **Done means:** both files pass; nothing imports the registry until slice B (the drift test checks this too).

### Tool registry, slice B0 (Dec 19, no behavior change)
- **Tests:** the two registry files above plus `tests/sliceBPrivacy.test.ts`: the no-name gate lines, the harmless table for all 28
  router kinds (real `changesSomething`), the card-skip list, `runTool.ts` purity (when the file exists) and the list of every IPC
  channel. The drift test also holds the import fence: only an allow-list may mention the registry, never `preload.ts` or a listening module.
- **Done means:** all three pass on main before and after every slice B step. A new router kind, IPC channel or registry user fails
  one of them on purpose: classify it, or ask Jake. No AI, no network.

### The heart, Write Like Me, study room rules (Dec 26, new Home base only)
- **Tests:** `tests/classMemory.test.ts`, `tests/ownVoice.test.ts`, `tests/rooms.test.ts`, `tests/roomCode.test.ts`, `tests/studyRoomsSql.test.ts`
  (a throwaway Postgres on this machine; the migration is NOT applied to any Supabase project, that is Jake's call).
- `tests/sliceBPrivacy.test.ts` P7: Jake said yes to `milo:class-about`, `milo:own-voice` and `milo:own-voice-hear` on Dec 26. It must pass.
- **On the Mac:** Write, Write Like Me, Talk to Milo. The orange mic dot shows only between Record and Stop, and goes away when the
  page is left, the window is covered or hidden, or Milo is paused. With hands-free on, say "OK Milo" inside an answer: he must not react, and the log
  has no `milo:stt` or `flux` line for it. The words appear with wifi off. `voice.json` is the only file it leaves.
- Then add 3 real papers, learn, rewrite a real draft: read every change against the original.

### Milo's work on the screen and research (Dec 26, after Jake's two failed research runs)
- **Tests:** `tests/taskLoop.test.ts` (his two runs, step by step), `tests/findings.test.ts` (which requests are research), `tests/report.test.ts`
  (reading pages, made-up sources, quotes, addresses inside the house, pages made to be slow). No AI, no network.
- **Rules:** scrolling on is never "repeating"; the third try at the end of a page is. His Chrome helper is looked for again after Chrome opens
  and between looks. A request to find something out goes to research even when it names Chrome. Every request typed in Home ends with one
  answer and closes its steps: done, needs you, stopped or couldn't finish. "Stop" always answers.
- **On the Mac:** 1) ask for research on a debate for a class, with "use chrome": steps show in Home, a report with numbered sources lands in the
  same chat and in Library, up to 3 sources open in Chrome. Open 2 sources and check a claim in each. 2) "open a chrome tab and look up ...":
  Google opens and the answer is in the chat. 3) Stop one halfway. 4) A long page: "go to <site> and tell me ...": the log shows `helper_wait` ok,
  then `web_mode`. 5) A screen-only app that needs scrolling: no "I got stuck repeating myself".

### The mic, Snap and Solve, and apps (Dec 26, after Jake's 11:25 pm session)
- **Tests:** `tests/dec26Session.test.ts`: each thing that went wrong, from the log. No AI, no network.
- **Rules:** Milo never opens the mic by himself after a typed or clicked request, after they stopped it, or 3 minutes after their last press
  (a lesson excepted). Cancel, Esc and every Stop close a mic opened for one request. One press lasts 60 s at most; the line being said is
  finished. His "want me to send it?" is open for 2 minutes and dies when they ask something else. Turning in graded work never changes.
- **On the Mac:** 1) press talk, then Stop in the top bar of Home: the orange dot goes away. 2) Press talk, ask something, press Cancel: dot
  gone. 3) Type "open chatgpt and have it make me an image of a pizza": one ChatGPT, no "send it?", no dot. 4) Snap and Solve on a problem:
  Home steps aside, drag a box, he solves it; Cancel brings Home back. 5) Talk with a friend after pressing talk: he stops listening.

### Snap and Solve's speed (Dec 27: 17 s from the box to the first line)
- **Tests:** `tests/snap.test.ts` (each cause), `tests/lookFast.test.ts`. No AI, no network.
- **Rules:** every streamed tool is sent with `eager_input_streaming` (without it the API holds a whole field back until it is finished).
  `pace: "quick"` (gateway.ts) is for a student who is watching and waiting: it asks for brief thinking. A picked box needs no call to find
  the problem and sends only what is in it. The calculator check never holds a line back. Snap and Solve runs in "Do it for me".
- **On the Mac:** box a problem. The log's `lat` lines give the times: `look_go` to `first_step_ready` should be under 6 s. Also box two
  problems (he asks how to go through them), and one with parts a, b, c.

### Talk into the box, chats by class, Library search (Dec 27, new Home base only)
- `tests/chats.test.ts` (which class a chat belongs to, the search). By hand: the mic puts your words in the box and sends nothing;
  "Talk to Milo" is the other button; a chat can be moved, renamed, deleted; Library finds past chats by their words.

### Friends (Dec 27, new Home base only; the server is NOT switched on)
- **The open screen (Dec 27, night):** one screen both students draw on, a short toolbar and one searchable Tools menu top left, the
  chat top right (opens and closes), one bar to Milo at the bottom. Why: project doc `claude/aevos-open-screen-dec27.md`.
  `tests/openScreen.test.ts` (sync, offline, Milo one step at a time, tips), `tests/roomBoard.test.ts` (shapes, layout, the SQL rules, a
  full screen), `tests/roomLogic.test.ts`. In a browser, two students at 1320 and 820 px: draw, move, undo, chat, both Milos teach, a quiz
  both answer, a past chat and a Library note put up, wifi off and on, words and drawings kept on the way out and back. The Mac check
  `friends-room` does it in the real app with Sam. `backend/milo/roomBoard.ts` is a copy of `src/main/roomBoard.ts` (a test keeps them the same).
- **Files and my own screens (Dec 28):** `tests/filesAndScreens.test.ts` (Excel, CSV, odd and huge files, what goes in a question about a file,
  screens there after a restart and a quit mid-save, quiz marks, a test is only ever taught). In a browser WITH the page's own content rules
  (a test that bypasses them hides broken pictures): a PDF as pages, Word, Excel as a table, drop, paste, a scan, a quiz to the study plan,
  Wrap up, bring a friend. The Mac check `own-screen` does the PDF in the real app.
- **Not proven:** the real server, Milo's real drawings (tests use a stand-in), two people on two Macs.
- **Tests:** `tests/friendsTwo.test.ts` (two pretend students on the real rules, a throwaway Postgres; a third who tries to get in),
  `tests/roomServer.test.ts` (the server's own Milo code, run on those rules with a fake AI),
  `tests/friends.test.ts` (no server: addresses, errors, what Milo is told, the practice room), `tests/studyRoomsSql.test.ts` (the rules).
- **Rules:** one channel, `milo:friends`. A room gets the class name, the topic and the name they typed, what they write, and what they put on
  the table with their own click: nothing else, ever. The other one's words are shown as plain text. `backend/milo/roomMilo.ts` is a copy of
  `src/main/roomMilo.ts` (a test keeps them the same). Only the server writes as Milo.
- **Switching it on (Jake's call, together):** the migrations `20261226000000_study_rooms.sql` and `20261228000000_study_room_board.sql`, then the `milo` function with the `room` route,
  on the test copy first. Until then the page offers a practice room with Sam, who is pretend.

### Aevos on iPhone, the Mac's half (docs/phone.md)
- **Tests:** `tests/phoneSeal.test.ts` (the signature, the code, the rules of one job), `tests/phonePg.test.ts` (dates, notes and Write Like Me on
  two devices, the letter box, over the real tables), `tests/phoneLink.test.ts` (the Mac: only signed orders, once, one at a time),
  `tests/phoneRun.test.ts` (what the phone is told), `tests/dueList.test.ts` (typed dates and ticks), `tests/accountDelete.test.ts`. Mac smoke
  flow "phone" (`MILO_SMOKE_ONLY=phone` runs it alone).
- **Try it on the test server:** `npm run dev:test` (its own sign-in and folder; quit the real one first: both listen to the same Chrome helper).
- **By hand on a Mac (not done yet):** a real homework sent from the phone, start to end; move the mouse while he fills it in: he stops and
  the phone asks; lock the Mac: it says so; close Aevos in the middle: the phone says it stopped; restart the Mac: still connected.
