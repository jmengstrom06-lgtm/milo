# Milo capability matrix

Living inventory. Every row says what is actually verified, not what code exists. Update it when a test, bench or
fix changes a row. Source: independent read-only audits of main @ 4e6ea62 (Dec 1 2026) plus the baseline nightly.

**Verification levels:** `real-AI bench` (runs nightly with the real model) > `e2e` (built app on GitHub's Mac) >
`unit` (pure logic, Electron stubbed) > `manual` (Jake's Mac, `npm run test:milo`) > `untested`.

**Baseline nightly (run 46696287708, Dec 1 2026, main @ 4e6ea62):** 9 of 11 suites passed.
router 124/124, sweep 100/100, doc 105/105, classes 40/40, guide 11/11, area 4/4, preflight 100% of 16,
writing 33/34, unit 1196. FAIL: assignments end-to-end 6/7 (flaky, JAK-12), fake student 3/12 ($0.71).
Mac build: no runner assigned (GitHub capacity), cancelled.

## Brain

| Capability | Where | Verified by | Known failures | Biggest gap | Sev |
|---|---|---|---|---|---|
| Intent routing | App.tsx gate chain 3457-3886, brain.ts `classify`, commands.ts, decide.ts | real-AI router 124 cases; unit | Nov 30 keyword guess typed into ChatGPT (fixed) | 0 router cases for classes/lockin/quiz; only 3 multi-turn; no stop/cancel route kind | High |
| Multi-turn conversation | convoState.ts (one state: turns, focus, last list, open question, actions), resolved in App.tsx `routeRef` before routing | unit (tests/convoState.test.ts, fakeD2L "RC1"); router RC1 cases; student RC1 scenarios (real AI, nightly) | student: "nothing was done" after a sweep; counts shift between turns (fix in PR) | memory learns only from chat; some screen-local questions (radar card, buttons) still keep their own state | High |
| Class/assignment resolution | d2l.ts `matchCourse`, classData.ts `readClasses` | unit; fake D2L | class named mid-sentence not found; follow-ups lose the class | whole-sentence substring scoring; "final" can match FINA (RC2). Repair in progress: PR brain-class-ref | Critical |
| Class data answers (grades, due, syllabus) | classesAsk.ts, classData.ts, radar.ts, syllabus.ts | real-AI classes 40/40, but it feeds a hand-built snapshot (skips retrieval) | calc grade ignores scored items; syllabus Q not answered; "due tomorrow" leads with today | 4 caches with different lifetimes; no deterministic running grade; no syllabus Q&A path (RC3) | Critical |
| Planning / tool choice | jobs.ts `plan`, main.ts `doTask`, assignmentWork.ts | real-AI assignments sorting 14/14; unit `isJob` | | `plan()`/`runJob` have no tests | Med |
| Job engine | jobs.ts `runJob` | manual only (`test:jobs`); unit (fail-closed checks) | | a final check that errors or times out leaves the job "stuck" with a plain line, never "done" (PR brain-fail-closed); `plan()` still untested | High |
| Verifying work got done | jobs check, docWork check, sweepCore verify, citeCheck | real-AI sweep "dishonest" check, doc bench | writer cites papers not in its list (JAK-11) | no shared outcome record (RC1); checks fail closed with a test each that forces error/timeout/unknown (PR brain-fail-closed, tests/failClosed.test.ts) | Critical |
| Memory / context | memory.ts, studentContext.ts, App.tsx refs | unit (2) | | facts never expire; no session state object | High |
| Stop / back / continue / corrections | App.tsx `hush`, `resume`, studyNav.ts | unit; student `correction-mid-task` | Nov 30 "continue" loop (fixed) | sweep-redo regex steals "go back" and "number 4 again" within 15 min; stop doesn't abort research/classes/chat | High |
| Screen understanding + sweep | brain.ts `sweepPlan`, sweepCore.ts, main.ts sweep-fill | real-AI sweep 100/100, area 4/4, guide 11/11 | | no editable-doc worksheet in bench: cmd+a then type could wipe a Google Doc (inferred) | High |
| Writing / citations | assignmentWriter.ts, citeCheck.ts, docWork.ts | real-AI assignments, doc 105/105, writing 33/34 | JAK-11 ghost citations, JAK-12 flaky | ghost citations repaired or highlighted before the doc is made (citeRepair.ts, PR brain-fail-closed); loose "cited" surname match | High |
| Study / teach | brain.ts teach*, studySection.ts | real-AI guide 11/11; unit | | 45-min soft anchor survives doc switch | Med |
| Errors / timeouts | brain.ts `callClaude`, gateway.ts | mostly untested | | no timeout or abort on any Claude call | High |
| Cost guardrails | usage.ts, server plan_limits | unit (gateway 6) | | streaming calls never metered; paper parts silently downgraded to Haiku over $0.60 | Med |

## Platform

| Capability | Verified by | Biggest gap | Sev |
|---|---|---|---|
| App launch, windows, first run, chat, settings, quit | e2e Mac smoke 11/11 (nightly + PRs touching src/) | no renderer crash recovery (no ErrorBoundary); primary display only | High |
| Native hands (click, type, keys) | manual only | US-only key codes; Secure Input not detected; no CI possible (Accessibility TCC) | High |
| Computer use, screen mode | manual only | no automated test of the never-submit rule in screen mode | High |
| Screen capture | static-screenshot benches | second monitor invisible; whole screen goes to the AI | Med |
| Chrome extension + bridge | fake student (fakeBridge), unit | real WebSocket/native host never tested; two-profile reconnect loop (inferred) | High |
| D2L session | fake D2L, unit | real SSO/MFA untestable in CI | Med |
| Canvas / Blackboard / Moodle (preview) | fake Canvas, Blackboard, Moodle; unit (tests/lms*.test.ts) | no real school account read yet; not wired to radar, Home or answers (docs/engineering/LMS_SUPPORT.md) | High |
| Voice in / out | manual only | no audio fixtures or voice-to-action tests | Med |
| Supabase auth / AI door / quotas | unit (target guard); test copy live-verified | no function or RLS tests in CI | High |
| Google Docs / Calendar | fake docs benches | real OAuth untestable in CI | Med |
| App updates | unit (version compare) | update download/swap never tested end to end; released build never smoke-tested before publish | High |
| Telemetry | unit | privacy review open (private tracker) | Med |
| Dependencies | npm audit (PR #106) | Electron 33 is end-of-life (~45 advisories) | High |

## Cannot be tested on GitHub's hosted Mac (open coverage gaps)

TCC prompts (Screen Recording, Accessibility, Mic, Automation, Notifications); mic/audio injection; multiple
monitors; sleep/wake and lid close; real Okta/Duo, Google consent, real Chrome profiles; Intel Macs and macOS
older than the runner; non-US keyboard layouts and Secure Input. These need a dedicated Mac (Jake's or a
hosted Mac with GUI access). Until then they are gaps, not "working".
