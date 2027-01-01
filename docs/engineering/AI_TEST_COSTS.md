# What the AI tests cost, and how they stay cheap

Baseline (nightly run 46706301037, Milo's own non-streaming calls): assignments $1.62, sweep $0.78, student $0.75
(plus its harness models), doc $0.53, guide $0.38, classes $0.27, preflight $0.10, writing $0.11, area $0.05,
router $0.02. About $4.60 a night, plus streamed calls that were not measured. One full PR round of
`writing-eval` (six benches) is about $2.96, plus $0.78 for `sweep-eval` and $0.75 for `student-eval`, and it used
to run on every push.

The rule for every saving below: same cases, same checks, same bars, same model for Milo's own calls. A slice or
a sample only changes WHICH cases run on a given push or night, never what a case checks.

## 1. PR pushes run a slice; merging needs a full run

- `EVAL_SLICE=pr` (evals/slice.ts) runs a fixed subset of each bench: every category, `ceil(n / 3)` of each.
  The exact cases are in [EVAL_SLICES.md](EVAL_SLICES.md) (`npm run eval:slices`; a unit test keeps it current).
- `writing-eval`, `sweep-eval` and `student-eval` run the slice on a push to a PR only for the benches whose
  inputs THAT push changed (a docs fix or a merge of main runs no AI), and cancel a run that a newer push made
  pointless. A push never runs the full suites, and it takes the `full-evals` label off.
- Add the **`full-evals`** label when the PR is final: the full suites run ONCE on that commit, and only the
  benches whose inputs the PR changes (tools/pr-evals.cjs; untouched benches count as passed). After another push,
  add the label again. A run by hand with a PR number (on the PR's branch) also counts. The nightly is always full
  or a planned sample.
- The checks **`full evals passed`** (writing-eval) and **`sweep passed in full`** (sweep-eval) are green only
  when every bench the PR touches passed in FULL on the PR's CURRENT head commit. A slice run leaves them red.
- Every real-AI job has a hard dollar cap (`MILO_EVAL_MAX_USD`, src/main/evalSpendCap.ts and tools/cost-cap.cjs):
  over it, the job stops and fails. Caps are in tools/pr-evals.cjs (`CAPS`).

Why (Dec 2 2026): the $200/month test workspace hit its cap two days into the month. Since Nov 30, writing-eval
ran 115 full bench jobs and 192 slice jobs, sweep-eval 16 full and 15 slice, student-eval 14 full and 38 slice,
because every push to a labelled PR (fix rounds, merges of main, reruns) re-ran the full suites.

Slice cost per push, weighting each bench by its baseline cost: writing about 55%, doc 37%, classes 38%,
assignments about 70% (its stop-and-finish, research-down, self-check and problem-set tests are each their own
category, so they always run), guide about 50%, area 100%. About $1.70 instead of $2.96 per push. A PR with four
pushes went from 4 full rounds ($11.80) to 3 slices + 1 full ($8.10, 31% less), or 4 slices + 1 full if the label
goes on after the last push. The more a PR is pushed, the more it saves (six pushes: 46%).

The fake student crowd (`crowd`, evals/student/crowd.ts) prints its estimate before it runs: about $0.08 a
student and $0.05 to $0.08 a trickster (scripted, no student model, no judge). The default night (6 students + 8
tricksters) is about $1.00, the same as the fixed student suite. `STUDENT_CROWD` / `STUDENT_TRICKS` change it.

## 2. Prompt caching where it was meant to apply

`withCache` (src/main/gateway.ts) already marked the system prompt. Gaps it now closes:

- **Tools cached on their own.** When the system prompt changes per call (the sweep's skip list, teach modes,
  study sections) the whole prefix used to be re-written to the cache (1.25x) on every call and never read.
  The tool definitions now have their own breakpoint, so they are read (0.05x on Sonnet 5.5) even then.
- **`CACHE_BREAK`** splits a system prompt into a cached stable front and a per-call tail, with the exact same
  text sent. Used by the worksheet sweep (skip list, the student's ask) and chat (the clock line, which changed
  every minute and broke chat's cache for every student).
- **The classes answerer is NOT cached** (removed after review): its D2L data starts with "Today: <date, time>",
  so for a real student the prefix changes every minute and a cache write (1.25x) would almost never be read.
  Its tools and system prompt are still cached by the shared gateway rule.
- **Conversations** of 3+ messages cache their history for the next turn (chat, research follow-ups).
- **Streamed calls** (the doc agent's plan, research, the builder) are now metered for the test cost log
  (`stream: true` lines). They do not count toward a student's daily budget yet: that would change when the
  guardrails swap models, which is Jake's call.

Expected: about $0.10 to $0.20 a night across sweep, guide, area and classes (cache writes that were never read
become reads), and the same per-call saving for real students on sweeps and chat. Outputs (most of the
assignments bench) can't be cached. Proof: the report's "Cache share of input" column per suite.

## 3. The nightly: samples Mon/Wed/Fri, off Tue/Thu/Sat, a rotating full run on Sunday

Budget schedule (Dec 2 2026, Jake: $90 left for December; `tools/suite-plan.cjs`, `tools/daily-spend.cjs`), by the
Chicago day the nightly runs on: Mon/Wed/Fri a date-seeded 20% sample (every category), Tue/Thu/Sat nothing paid
(the real-AI suites report "off night"), Sunday full runs for as many suites as fit under today's $5 and the
month's $90 (oldest green full run first; about 9 of 11), samples for the rest, so every suite gets a full run at
least every two weeks. After a failure or a missing result, the suite's next paid night asks for a full run first
in line. A run by hand with "full", or a run off main, asks for every suite in full on any day; what doesn't fit
runs as a sample and is named DOWNGRADED. A change to a suite's inputs never forces a full
night by itself: every merged change already passed, on its PR, the full suites it touches. The failure rules only
read scorecard lines written under this schedule (`policy: "nightly-v2"`), so the first night follows the plain
schedule. The scorecard line (branch `reliability-data`) stores each suite's `mode`, `hash` and `cases`.

Cost (expected, measured unit costs): a full night about $5.64 (router $0.02, preflight $0.10, sweep $0.78,
writing $0.11, doc $0.55, classes $0.27, assignments $1.62, area $0.06, guide $0.38, student $0.75, crowd $1.00);
a sample night about $1.97 (about 35% of full: 20% of each category, at least one case per category).
A Sunday under the $5 cap: about $4.65 (9 suites full, 2 sampled). A month: 4.3 Sundays x $4.65 + 13 sample
nights x $1.97 = $20.00 + $25.60 = about $46. Failure-triggered full runs add about $0.05 to $1.05 each.

## 3b. The budget guards ($5 a day, $90 a month, every real-AI run)

`tools/daily-spend.cjs`. Every real-AI job (PR benches, nightly suites, the router eval in `checks`, preflight)
uploads its cost log as a small artifact whose NAME holds its measured cost
(`ai-cost-<micro-dollars>u-<run>-<attempt>-<job>`, kept 40 days). Before any real-AI run starts, the guard lists
the repo's artifacts back to the start of the month (no downloads), adds up today's and this month's (Chicago
calendar), and blocks the run if either is at or over its cap (`MILO_DAILY_MAX_USD` $5, `MILO_MONTH_MAX_USD` $90),
or if the run's expected cost would pass either. The message says which. If a total can't be read (API error, the
listing stopped short) it fails closed: a PR slice, a nightly sample or the router eval may still run, a full run
may not. The nightly asks once for the whole night: full plan if it fits, else samples only, else no real AI (each
suite then reports "BLOCKED"). The check runs in the plan job (for the whole run) and again in a bench job that is
re-run (re-running a failed job skips the plan job). The month counts only runs recorded this way, from this
change on: $90 is what was left of December's $300 workspace cap.

Runs still going: a job's record is uploaded when it ends, so the guard also lists the real-AI runs still queued
or running (not the one asking; every page) and reserves what they can still spend:
- a job from its name and the price table (a nightly suite's job counts as full: its name doesn't say); a job on
  the free list (plan, gate, report, unit, Mac build, on-device, label) costs $0; any other name at least $1;
- a run whose paid jobs don't exist yet (queued, planning, or planned but not started): its workflow's worst case.
  A PR bench workflow: the full price if its PR has the `full-evals` label now or it was run by hand (labels
  unknown: full), else the slice price. The nightly: every suite in full, except a scheduled off night ($0).
If that listing fails, the totals count as unreadable (no full run). This closed the gap that let Dec 2 reach
$5.84 against the $5 cap. Each job also keeps its own dollar cap.

A full run can finish over two days: when the label is added (or a run by hand), suites that already have a green
full check run by GitHub Actions on the exact head commit aren't run again. The gate still needs every needed
suite green on that commit. Re-add the label the next day to run only what's missing.

## 3c. What each job costs (`npm run eval:measure`, by hand)

Actions, preflight-eval, bench `measure`, on the branch to be measured. About $9, hard stop $12 (counted as $12.50 by the guards),
about an hour. The switches of round 2 (docs/cost-plan.md), on and off, are in it. The tables are on the run's page and at the end of
its log. `MEASURE_DRY=1 npm run eval:measure` walks through it for $0 with a stand-in AI. Cost log lines count web searches ($0.01
each) from Dec 31 on, so suites that search look dearer than before.

## 3d. The small check (`npm run eval:small`, by hand)

Actions, preflight-eval, bench `small`. `only` picks the part: `discussion` (or empty) drafts posts whose prompts tempt Milo to make up
the student's life, about $0.20; `watch` holds Watch Me Work's cheap first look against the full one on messy handwriting, about $0.30.
Both are estimates until the first run. Hard stop $1: a job whose most doesn't fit isn't started, and no single call goes out that could
pass it. Every draft is in the log under READ, because code can't tell a made-up memory from a given one.
`MEASURE_DRY=1 npm run eval:small` walks through it for $0.

## 4. Harness models (the fake student and its judge; never Milo)

- `HARNESS_MODEL` sets the fake student and the judge; `HARNESS_JUDGE_MODEL` the judge alone. Unset = exactly as
  before (`STUDENT_MODEL`, else Milo's fast tier, today `claude-haiku-5-5`).
- Before switching the judge: `npm run eval:calibrate-judge -- <candidate model> [student-*.json ...]`. Both judges
  grade the same saved chats (the nightly "student" artifact's `evals/results/student-*.json`), twice each by
  default. It passes only when they reach the same pass/fail verdict on **90%+** of at least 10 chats. Flip the
  env var in nightly.yml only after a passing calibration, and say so in the commit.
- A new fake-student model: run the nightly student suite by hand with `HARNESS_MODEL=<model>` twice and compare the
  per-scenario results with the last two nights; switch only if the scores match.
- Finding: the harness already runs on the cheapest tier, so there is nothing cheaper to switch to today. The flag
  and the calibration are ready for when a cheaper model ships.

## 5. Message Batches API (50% off): not used, on purpose

Checked for the suites that don't measure latency: classes (40 independent questions), preflight (20),
the doc bench's checker calls, and the router's accuracy part.

- **Fits poorly.** Batches finish "most within an hour", up to 24 hours. The nightly job has 35 minutes, and the
  report runs right after. A late batch would mean a missing suite, which the report counts as a failure.
- **Small money.** Classes and preflight are about $0.37 a night before caching (about $0.32 after): batching saves
  about $0.16 a night. The doc checker and the router calls are inside Milo's own flow (each step waits for the
  last), so they can't be batched without a second code path that tests something other than what students run.
- **Latency.** The router bench reports median and slowest latency; a batched run can't. Classes prints seconds
  per question.
- **If wanted later:** an opt-in separate job (not the nightly matrix) that sends classes + preflight as one
  batch with 1-hour cache on the shared D2L data, posts its result to the next morning's report, and never blocks
  the nightly. Expected saving about $5 a month. Not worth its complexity now.

## Before and after, once there are credits again

Nothing to run by hand: the first nightly after this merges shows, per suite, "Cost" next to "Last full" (the old
nightly lines count as full) and the cache share of input. Sampled suites list what sampling saved. For PRs, the
`full evals passed` gate and the job names (`bench (doc, PR slice)` / `bench (doc, full)`) show what each push ran.

## The judge model (Dec 2 2026)

The only AI grader in the benches is the fake student's judge (evals/student/judge.ts). It already runs on the
cheapest tier: `judgeModel()` is `HARNESS_JUDGE_MODEL`, else `HARNESS_MODEL` / `STUDENT_MODEL`, else Milo's fast
model (Haiku), and no workflow sets those. Every other bench is graded by code. So there is no stronger judge to
swap out. If a judge is ever moved to a stronger model, any switch back down still needs
`npm run eval:calibrate-judge -- <model>` with lenient = 0 (it was not run on Dec 2: the API workspace was paused
at its spend cap).
