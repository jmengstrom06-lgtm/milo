# Milo known failures and root causes

Every verified failure, its root cause, and its status. Fix root causes before symptoms: one root cause below
explains several failures. Linear: team JAK, project Milo. Source: audits + nightly + fake student, Dec 1 2026.

## Root causes (fix these, not the symptoms)

| ID | Root cause | Evidence | Failures it explains | Status |
|---|---|---|---|---|
| RC1 | No shared conversation/session state. Each feature re-derives context from the raw sentence; actions (sweep, jobs, papers) never enter the conversation, and the chat prompt forbids claiming unseen actions | brain.ts:45, 309, 679-686; App.tsx:161, 2781-2903 | "nothing was done" after a sweep; counts shift; corrections and "what about calc?" fail; memory only learns from chat | FIX IN PR (branch brain-conversation-state): one conversation state (src/main/convoState.ts) with turns, focus, last list, Milo's open question and his actions; a list, item or class binds only 5 min after it was shown or used (older: Milo asks), 20 min idle reset; only read-only questions are re-run for "what about X"; an unposted draft is never replaced without asking; references resolved before any AI call (tests/convoState.test.ts). Left: memory still learns only from chat; App.tsx's lastForecastCourse and the radar card's own yes/no still local |
| RC2 | No entity resolution. Class/assignment re-matched from strings at every hop, never carried forward | App.tsx:3663; classData.ts:251; main.ts:946, 1412; d2l.ts:339-361 | class named mid-sentence; wrong class from "final"/FINA; follow-ups lose the class | IN PROGRESS (branch brain-class-ref) |
| RC3 | D2L data split across 4 caches with different parsers; nothing computes what students ask (running grade, exact date windows, syllabus answers) | radar.ts:186; d2l.ts:436; classesAsk.ts RULES; main.ts:2181 | calc grade "no scores"; due-tomorrow leads with today; syllabus not answered; counts disagree | FIX IN PR (branch brain-class-data): one LMS-neutral class store (src/main/lms) with code-computed grades, windows, counts and syllabus lookup. Left: Home's grade list still uses D2L's own number only |
| RC4 | Verification per feature and fails open; replies not grounded in a recorded outcome | jobs.ts:466; docWork.ts:286; doTask round limit returns ok; sweep-fill no readback; citations flagged not repaired | ghost citations (JAK-11); false "done"; part of JAK-12 | FIX IN PR (branch brain-fail-closed): every check fails closed (src/main/verify.ts); an error, timeout or "can't tell" is said to the student, never a pass. Paper self-check, citation check, math check, job step/final check, doc edit check, sweep read-back, class-answer numbers, rules check, post read-back (tests/failClosed.test.ts). Left: no shared outcome record yet (RC1) |
| RC5 | The real control flow (5,881-line App.tsx of ordered regex gates with time windows) is the least tested; benches test leaf functions with idealized inputs | App.tsx:3457-3886; run-classes.ts:161 bypasses retrieval | sweep-redo stealing "go back"; integration bugs pass CI | TODO (student agent + router multi-turn cases) |

## Verified failures

| Failure | Found by | Root cause | Linear | Status |
|---|---|---|---|---|
| Class named mid-sentence not matched; discussion loops on "Which class?" | fake student | RC2 | | fix in progress |
| "What's my grade in calc" says no scores when D2L has scored items | fake student | RC3 | | FIX IN PR (running grade from scored items + weights; tests/fakeD2L.test.ts "RC3 ... calc") |
| Syllabus questions answered by asking the student to open it | fake student | RC3 | | FIX IN PR (routed to classes, syllabus read from D2L and attached; "RC3 syllabus") |
| "Due tomorrow" list leads with today's items | fake student | RC3 | | FIX IN PR (exact tomorrow window in the student's time zone; "RC3 ... tomorrow") |
| Worksheet filled, then a reply says nothing was done | fake student | RC1 | | FIX IN PR (the sweep and every activity entry are recorded in the conversation; chat and router see them; tests/convoState.test.ts "what Milo did", router case, student "worksheet-did-you-do-it") |
| Counts shift between turns ("8 things" then "13") | fake student | RC1, RC3 | | RC3 part FIXED (PR #126: count no longer capped at the 8 shown; radar and classes count the same store; "RC3 counts"). RC1 part FIX IN PR ("how many is that", "list them all" re-ask the same window as the list shown; tests/fakeD2L.test.ts "RC1 counts", student "due-count-follow-up") |
| Writer cites papers not in its reference list (again Dec 2: "Soma (2022)", the only assignments fail) | assignments bench | RC4 | JAK-11 | FIX IN PR (brain-fail-closed: src/main/citeRepair.ts. A ghost is cited "as cited in" the listed source whose abstract names it, or re-pointed at a listed source a checker says supports the sentence, or highlighted [CHECK]; checker down = highlight. Writer told never to cite from memory. Tests "JAK-11" in tests/failClosed.test.ts). Confirm on the full bench |
| Assignments end-to-end fails about half the runs, different case each time | assignments bench | RC4 + single-sample wall-clock gates | JAK-12 | PARTLY FIXED IN PR (brain-fail-closed): 2 of the 4 causes in the Dec 1-2 logs were ghost citations (JAK-11, repaired now); 1 was a "References (APA)" part planned as a part to write (now dropped like "References"). Left: the reviewer's leftover "check these" (a real finding) and single-sample time gates. Checks not loosened. Pass rate: not measured locally (no key here); read it from the full-evals run |
| "What about calc?" / "wait no i meant english" after a grade answer re-asks nothing or the wrong class | audit (RC1 row) | RC1 | | FIX IN PR (the last question re-run for the new class; "RC1 follow-ups", student "grade-what-about") |
| "The second one" / "it" / "the other one" after a list lose track | audit (RC1 row) | RC1 | | FIX IN PR (ordinals bind to the list shown, "it" to the item in focus, asks which when two fit; student "start-the-second-one") |
| Journal spec read from a syllabus came back with 0 sources, not peer-reviewed, though it says "at least 12 distinct qualifying sources" (flaky, 1 run Dec 5) | assignments bench (PR #151 full run) | RC4 (a stated rule not checked in code) | JAK-12 | FIX IN PR (src/main/assignmentSpec.ts floorSources: the spec never asks for fewer sources than the instructions state, keeps peer-reviewed; only raises; tests/assignmentSpec.test.ts "never lost") |
| Accented author names flagged as made up | assignments bench | checker regex | | FIXED (PR #102) |
| Quiz due time may show close time (calendar feed) | fake D2L | parseIcs keeps the later entry | JAK-9 | TODO (confirm real feed) |
| Rubric level matched by a field Brightspace may not send | fake D2L | | JAK-10 | TODO |
| GitHub skipped the scheduled nightly; fixer suspended (Mac absent) | Dec 1 morning check | best-effort cron; device-bound task | | backup cron + gate + watchdog (PR #105); cloud supervisor needs Jake's OK |
| Math check timed out on a cold start: the 900 ms limit counted engine start-up (Mac smoke, Dec 2 and once before) | nightly mac-smoke | sandbox timing | JAK-18 | FIXED (PR #127) |
| "List everything due tomorrow" answered with today's list; past-due item called "due today" | fake student | RC3 | JAK-16 | FIXED (PR #126: "tomorrow" is exactly the next local day; past-due kept separate) |
| Router asked "write it or help?" for a plain essay request (1 of 124, flaky) | router bench | RC5? | JAK-19 | watch |
| Nightly report on an off night said "all green, 15 of 15 passed" and "Every suite ran in full tonight" when 11 suites did not run; an off night after a failure would read "better (now passing)" | Dec 4 supervisor | report wording | | FIXED (PR #154: off-night suites listed as not run, headline counts only suites that ran; tests/nightlyReport.test.ts "off nights") |
| GitHub skipped the 08:13 UTC nightly again (Dec 4); started by hand at 09:08 UTC | Dec 4 supervisor | best-effort cron | | watch (backup 09:47 cron + gate) |
| Report table still said "pass" for 11 off-night suites; the scores dashboard counted off nights as passes, so the writing bench (assignments) and the fake student, failing on their last real runs (Dec 1-2), showed green, and a failure then an off night read "Fixed" | Dec 5 supervisor | report wording | JAK-25 | FIXED (PR #155: table says "not run"; dashboard shows "Not run", keeps a failure from the last real run red, compares and counts streaks over real runs only; tests/nightlyReport.test.ts, tests/dashboard.test.ts "off nights") |
| Both scheduled nightly starts skipped again (Dec 5, 08:13 and 09:47 UTC); started by hand at 09:51 UTC | Dec 5 supervisor | best-effort cron | JAK-24 | watch |
| The "skipped" crons were really ~9 hours late (08:13 UTC fired at ~17:00, 09:47 at ~18:25, Dec 3-5). The gate looked back only 5 hours, so the late start ran a SECOND nightly at ~11am Chicago each day after the one started by hand: double paid samples on a paid night, BLOCKED failures on a full night, and duplicate scorecard lines ("vs last night" compared a night with itself) | Dec 6 supervisor | gate window | JAK-24 | FIX ON BRANCH (supervisor/nightly-gate-same-day: look back to the earlier of 5 hours and midnight today in Chicago, tools/nightly-gate.cjs; tests/nightlyGate.test.ts) |
| Mac nightly job got no runner, cancelled after 15 min | baseline nightly | GitHub macOS capacity | | watch for recurrence |

## Inferred risks (not yet reproduced: reproduce before fixing)

- Sweep on an editable Google Doc/Word worksheet: cmd+a then type could replace the whole document (main.ts:1874).
- No timeout or abort on Claude calls: a hung request hangs the feature and "stop" can't end it.
- Assistant-only inserts may make the chat history start on an assistant turn (possible API error).
- Two Chrome profiles with the extension may fight over the bridge in a reconnect loop.
