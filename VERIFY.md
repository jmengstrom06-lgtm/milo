# How to prove Milo works

Every change is checked before it merges. "It compiled" and "the unit tests pass" are not proof that a student
gets the right result. For each area below: run its check, and only call it done when the bar is met.

## The loop (every change)

1. `npm run typecheck` and `npx vitest run` (pure logic, about 1,000 tests).
2. Push the branch. CI runs the real-AI benches in parallel (`.github/workflows/writing-eval.yml`):
   `eval:writing`, `eval:doc`, `eval:classes`, `eval:assignments`, `eval:area`, `eval:guide`. Each push runs the
   fixed PR slice (`EVAL_SLICE=pr`, every category; docs/engineering/EVAL_SLICES.md). When the PR is ready, add the
   `full-evals` label: merge only when every check is green, including `full evals passed` (a full pass on the
   exact commit). Locally, `EVAL_SLICE=pr npm run eval:classes` runs the slice; no variable = the full bench.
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
- **Several problems in a picked area:** `eval:area` (real AI on real screenshots: a 13-question test with #2
  marked wrong, part of a page, lettered parts, one named problem) and `tests/problemQueue.test.ts`. Done means
  he starts at the first problem in the area, lists every one in it (none outside), asks "all nonstop or one at
  a time", then goes in number order. "Solve all the problems in my area" never turns into a whole-page sweep.
- **Real study guide:** `eval:guide` runs the exact asks that failed on Nov 30 against Jake's Geology Lab Final
  study guide in a document viewer (`evals/fixtures/geology-study-guide.html`): picked area, "first ten, stop
  after each", "do one through thirteen" (read-only page: answers on the card, never "couldn't fill", never a
  jump to the top of the doc, answers checked against the guide's own key), and a picked area with the fast
  answers (no scrolling).

### Study guides for a book or topic ("make me a detailed study guide for Citizen, chapter by chapter")
- **Tests:** `tests/studyGuide.test.ts` (what counts as a request to make one, router steering with the research box
  open), `tests/studyGuideBuild.test.ts` (the research box hands it off, the builder's output); router cases in
  `evals/router.cases.ts`; fake student `book-study-guide`.
- **Done means:** a request to MAKE a study guide, notes, flashcards or a practice test never goes to the research
  box (questions still do); only a study guide for a book goes to the book builder (class material, topics,
  flashcards, notes and practice tests go to Milo's Notes / Study apps); the guide follows the book's own sections
  (long books in batches, never cut off), says it's built from public summaries and
  not the full text, marks what it couldn't find, and quotes only short attributed lines found in its sources (15 words at most). Never "doesn't fit this
  format".
- **Real check:** `"src":"guide"` `built` in the log (sections, gaps, chars, sources) and the note in Milo's Notes.

### Deadlines and grades
- **Bench:** `eval:classes` (40 questions about grades, quizzes, discussions, turn-ins).
- **Done means:** every number comes from D2L data, never guessed; sign-in problems say so plainly.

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

### The real app on a Mac (smoke test)
- **Test:** `npm run smoke:mac` (`tests-e2e/macSmoke.ts`) launches the built `Milo.app` and walks it: launch,
  Milo's art loads, the math checker's sandbox (real math, nothing reachable, a long run cut off while the app keeps ticking), first run (name, school, done), chat with a reply on screen, Home base, a minute idle,
  settings, Quit with exit code 0. Runs on PRs that touch `src/` (`.github/workflows/mac-smoke.yml`) and nightly.
- **How:** smoke mode (`MILO_SMOKE=1`, `src/main/smoke.ts`): its own data folder, no prompts, no telemetry or
  updates, and a local stand-in server (`tests-e2e/stubServer.ts`) instead of Milo's. No accounts, keys or network.
- **Done means:** every `SMOKE PASS` line in the job log, no crash report, no renderer or main-process error.
  Screenshots and logs are in the `mac-smoke` artifact.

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
