# Jobs and budgets: what the app and the server say to each other

For whoever builds the app side. The rules are in `supabase/migrations/20270103000000_plans_jobs.sql`, the numbers of each kind of
job in one table, `JOBS` in `backend/milo/spendCore.ts` (the usual cost of homework, `paper`,
`study_set`, `practice_exam`, `study_guide`, `deck` and `research` was measured with real AI on Jan 1 2027, all the rest are estimates). The app never sees dollars.

## Plans, a month
| | Go | Pro, test accounts (`beta`) | Max |
|---|---|---|---|
| Big jobs | $3.00 | $9.00 | $17.00 |
| Everyday questions, a month / a day | $0.75 / $0.15 | $1.00 / $0.20 | $1.50 / $0.30 |

## A big job, in three steps
**1. Before it starts:** `POST job { "op": "open", "id": "<new uuid>", "kind": "homework", "size": 15, "pages": 20 }`

| kind | `size` counts | without a size |
|---|---|---|
| `homework` | problems he will answer, from one reading of all its pages | 15, and 5 `pages` |
| `fill` (new) | problems he fills in on screen, screen by screen | 15, and 5 `pages` |
| `paper` | pages | 5 |
| `long_paper` | pages | 20 |
| `study_set` | items | 12 |
| `practice_exam` | questions | 20 |
| `reading` | pages | 40 |
| `book` | pages | 300 |
| `deck` | slides | 10 |
| `mac_job` | actions (leave it out: nobody knows them before) | 30 |
| `study_guide`, `research`, `other` | nothing | |

**`pages` (new, optional):** how many pages, screens and pictures go along whole with the calls. For `homework`, `fill`, `practice_exam`, `study_set` and `study_guide`;
ignored elsewhere. **Send it whenever it is known**, it can cost more than the answers:
- homework: every screenshot, PDF page or picture in a Word file, also when only one problem of it is asked for.
- `fill`: how many screens there will be, about. Use this kind, not `homework`, whenever each screen goes to the AI once, in a call of its own (also when
  the answers are only shown and not typed in). When `fits` comes back, open again with that `size` and `pages` made smaller by the same part, rounded up.
- quiz prep and exams from PDFs: the pages of all PDFs together. Open the job once the files are there. Words sent as text are no pages.
- 0 is an answer too: words only. Left out, the server guesses (5 for homework and fill, else 0). A wrong guess stops nothing while the month has room, but near
  its end such a job can start and then run out. Send the real numbers, also very large ones: nothing is cut.

Always status 200 when the server could decide:
- `{ ok: true, id, month }`: its room is kept until it ends. Asking again with the same id while it is open is safe: the same yes, one job. (If it was quiet for
  20 minutes and its room went to another job meanwhile, it can hear `room` or `busy`.)
- `{ ok: false, why, text, fits?, unit?, resets, month }`: show `text`, it is ready for the student. `fits`: this many of `unit` would
  start right now ("the first 5 problems"): offer that, and open it with a NEW id and that `size`.

A call that was just answered holds its room a moment longer. When only that is in the way, the server looks again for up to 0.7 s before it says `busy`.

| `why` | means | |
|---|---|---|
| `room` | not enough left this month | offer `fits`, or wait for `resets` |
| `busy` | it would fit, but a job that runs now has that room | later, or `fits` |
| `paused` | this kind failed, and we can't give another one back | everything else goes on; again on `resets` |
| `guest` | a guest's month | sign in with an email |
| `day` | too many jobs opened today | tomorrow |
| `used` | this id has ended already | a new id |
| `closing` | the account is being deleted | nothing |

**2. While it runs:** the header `x-milo-job: <uuid>` on every `claude` call of the job, side calls too. The answer has
`x-milo-job: in` when the call counted in the job. No such header: it was an ordinary call (an unknown or ended job, or an older server).
- A call of a job is always run by the model it asks for, never quietly by a smaller one, also past 90% of the month. It is paid by the
  job, never by the everyday lane.
- `429 { error: "job_limit", text }`: it cost about three times what a dear one of its size does, so it can only be a loop. Don't ask again: end it as `failed`.
- `429 { error: "busy" }` with `retry-after`: as always, wait and ask again.
- `429 { error: "month_limit" }` in a job: it needs more than its room, and the month is really empty. That is a job much dearer than its size and pages
  said, or a plan made smaller meanwhile. End it as `failed`.
- `403 { error: "closing", text }`, on any call: the account is being deleted. It goes away by itself after 2 minutes when that failed.

**3. When it is over:** `POST job { "op": "end", "id": "<uuid>", "how": "done" | "stopped" | "failed" }`
- `failed`: it stopped by itself, was stopped as a loop, or gave nothing the student can use. `stopped`: the student pressed Stop. Not liking it is `done`.
- Answer: `{ ok: true, how, given: "all" | "part" | "none", text?, month }`. `text` is there when something was given back. Calls that still run
  are given back when they finish: `all` is only said when there is cover for the most they can cost, else `part`. Asking again gives nothing twice, and
  says how it stands by then. `{ ok: false, why: "unknown" }`: no such job of this student.
- Always say it, also after a crash: keep the ids of open jobs on disk and end them at the next start, within 24 hours. A job nobody
  ends lets go of its room 20 minutes after its last call. If it goes on later, it takes its room again when that is still there.

**The door for jobs doesn't work** (404 from an older server, 500, no connection): do the job as before, without the header. The month's limit
holds all the same. Small things need no job.

## A day outside big jobs
Calls without a job may cost a third of the plan's month in one day: Go $1, Pro $3, Max $5.67 (`loose_day_micros` in `spend_limits`, 0 or empty = off; guests and dev: off).
It is measured by what the day really cost so far, not by what the next call could cost. So the last call can go over it, by its own cost.
Reached: `429 { error: "limit", why: "day_money", text }`. Show `text`, and don't ask again today: big jobs and quick questions still work. A chat that may
go to the everyday lane is answered there, as always. What jobs cost isn't counted in it, so **send `x-milo-job` on every call of a big job.**

## `POST usage`
As before, and `left: { homework: 12, paper: 3, ... }`: about how many of each kind, of the usual size, could still be done one after the other, beside
what runs now (so it is lower while a job runs, and goes up again after it). Never dollars.
An older server has no `left`: show the percent only.

## The rules behind it, and why
- **Two books.** Used is what the student's percent shows, and goes down when a failed job is given back. Billed never does. The most one student can
  cost in a month is the plan + its everyday lane + $0.50 + $2: Go $6.25, Pro $12.50, Max $21.00, above the largest plan they had that month when they
  changed it. Two ways over that were there before: a call that costs more than the most we thought it could, and one that ends more than 15
  minutes after it began (the server's functions live 7). Listening to him talk isn't in it (`docs/cost-plan.md`).
- **Cover.** Each student's own $0.50 first, then the company fund: $2 a student, and all together $25 a month or $0.25 for each one who pays. With
  only a part left, that part is given back: better for the student than nothing, and inside the caps. After a failure of a kind,
  that kind starts again only while the cover still has a usual one's cost in it; else it pauses until the 1st. Only for that student.
- **The server can't know if a job really failed.** So the word only opens the cover, never more, and only for a job of this student's own that it saw
  opened, within 24 hours, once, 5 a day (then that kind waits until tomorrow). Guests get none, and
  start with less free: twice the usual cost as it was thought to be before Jan 1 2027 (they have $0.50 in all). Twice the measured cost would be
  too little for some: a job could start and its first call be refused.
- **Two numbers for each job, `room` and `stop`.** `room` is what a dear but normal one of this size costs, and one more large call: it must be free to start,
  and is kept for the job, less what it cost so far. Past it the job goes on with what nobody else keeps. `stop` is three times the room, never more than
  $2.50 above it (all that can be given back in a month): only a loop gets there. One call alone may always run while the job is under its stop and
  the month has room; several at once hold no more than the stop together. So a job ends early only as a loop, or when the month is really empty,
  and a runaway costs its stop and one call at the very most.
- **Tried on whole jobs:** `tests/jobRuns.test.ts` plays about 50 normal ones, small to large, cache there and gone, on Go and Pro, with the whole month and a fifth of it left, and
  with exactly their room left. Each one that starts ends. What they write is an estimate until the paid test day: then compare `spend_by_job`
  (`over_room`, `hit_stop`).
- **What doesn't fit on Go:** a book of 300 pages needs room for $3.43 (dense pages), so Go is offered the first 260 or so. With a fifth of Go left ($0.60), papers, exams
  of 20 and Mac jobs don't start any more; a usual homework, study set, reading or deck still does. A homework of 15 problems starts with 60% of Go used, also
  on 20 screens; 30 problems on 40 screens in a new month; one problem of 40 screens with 70% used.
- **Homework counts on the app:** its list of questions is made before the job is opened, and from 5 pages on, when the pages are no longer in the AI's
  cache, the first group of answers goes alone. So the pages are paid once.
- **The everyday lane is never used by a job.** So a failed one is given back whole, and its small calls don't take the student's questions. Beside a job
  that keeps the last room, a chat goes to the everyday lane at once instead of waiting.
- **Over midnight on the 1st** each call stays in its own month's books, and is given back from that month's cover.
- **Deleted and made again** with the same email: used, everyday and cover go on where they were. Jobs that were open are gone. From the moment that is
  written down the account starts no new call, for 2 minutes at most. When it can't be written down after three tries, nothing is deleted but the files, and
  the student is told so and can press again.
- **Calls a day** outside the everyday lane: Go 800, Pro 1,500, Max 2,500. A project day of $1.50 is 300 to 1,500 calls. Calls in a job are
  counted, never stopped by it. A loop outside a job is stopped by this, or by the third of the month a day above.
- **For Jake,** in the Table Editor: `spend_by_student` (billed, used, given back), `spend_by_job` (what we thought a job costs, and what it did),
  `spend_by_fund`, `spend_by_month`.
