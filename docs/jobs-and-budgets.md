# Jobs and budgets: what the app and the server say to each other

For whoever builds the app side. The rules are in `supabase/migrations/20270103000000_plans_jobs.sql`, the numbers of each kind of
job in one table, `JOBS` in `backend/milo/spendCore.ts` (estimates until the paid test day). The app never sees dollars.

## Plans, a month
| | Go | Pro, test accounts (`beta`) | Max |
|---|---|---|---|
| Big jobs | $3.00 | $9.00 | $17.00 |
| Everyday questions, a month / a day | $0.75 / $0.15 | $1.00 / $0.20 | $1.50 / $0.30 |

## A big job, in three steps
**1. Before it starts:** `POST job { "op": "open", "id": "<new uuid>", "kind": "homework", "size": 15 }`

| kind | `size` counts | without a size |
|---|---|---|
| `homework` | problems | 15 |
| `paper` | pages | 5 |
| `long_paper` | pages | 20 |
| `study_set` | items | 12 |
| `practice_exam` | questions | 20 |
| `reading` | pages | 40 |
| `book` | pages | 300 |
| `deck` | slides | 10 |
| `mac_job` | actions | 20 |
| `study_guide`, `research`, `other` | nothing | |

Always status 200 when the server could decide:
- `{ ok: true, id, month }`: its room is kept until it ends. Asking again with the same id while it is open says the same (safe to retry).
- `{ ok: false, why, text, fits?, unit?, resets, month }`: show `text`, it is ready for the student. `fits`: this many of `unit` would
  start right now ("the first 5 problems"): offer that, and open it with a NEW id and that `size`.

| `why` | means | |
|---|---|---|
| `room` | not enough left this month | offer `fits`, or wait for `resets` |
| `busy` | it would fit, but a job that runs now has that room | later, or `fits` |
| `paused` | this kind failed, and we can't give another one back | everything else goes on; again on `resets` |
| `guest` | a guest's month | sign in with an email |
| `day` | too many jobs opened today | tomorrow |
| `used` | this id has ended already | a new id |

**2. While it runs:** the header `x-milo-job: <uuid>` on every `claude` call of the job, side calls too. The answer has
`x-milo-job: in` when the call counted in the job. No such header: it was an ordinary call (an unknown or ended job, or an older server).
- A call of a job is always run by the model it asks for, never quietly by a smaller one, also past 90% of the month. It is paid by the
  job, never by the everyday lane.
- `429 { error: "job_limit", text }`: the job cost as much as it may. Don't ask again: end it as `failed`.
- `429 { error: "busy" }` with `retry-after`: as always, wait and ask again.
- `429 { error: "month_limit" }` in a job (rare: the plan was made smaller meanwhile): it can't finish. End it as `failed`.

**3. When it is over:** `POST job { "op": "end", "id": "<uuid>", "how": "done" | "stopped" | "failed" }`
- `failed`: it stopped by itself, hit its ceiling, or gave nothing the student can use. `stopped`: the student pressed Stop. Not liking it is `done`.
- Answer: `{ ok: true, how, given: "all" | "part" | "none", text?, month }`. `text` is there when something was given back. Calls that still run
  are given back when they finish. Asking again says the same again and gives nothing twice. `{ ok: false, why: "unknown" }`: no such job of this student.
- Always say it, also after a crash: keep the ids of open jobs on disk and end them at the next start, within 24 hours. A job nobody
  ends lets go of its room 20 minutes after its last call. If it goes on later, it takes its room again when that is still there.

**The door for jobs doesn't work** (404 from an older server, 500, no connection): do the job as before, without the header. The month's limit
holds all the same. Small things need no job.

## `POST usage`
As before, and `left: { homework: 12, paper: 3, ... }`: about how many of each kind, of the usual size, could still be done one after the other. Never dollars.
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
  opened, within 24 hours, once, 5 a day (then that kind waits until tomorrow). Guests get none.
- **What a job keeps.** Its ceiling, less what it cost so far. What a call *holds* is the most it could ever cost, several times what it does, so a job
  may hold more than it keeps when nobody else needs that room, twice its ceiling at most. It ends once its calls have cost the ceiling.
  So a runaway job costs its ceiling and the calls that ran at that moment, never more than twice the ceiling.
- **The everyday lane is never used by a job.** So a failed one is given back whole, and its small calls don't take the student's questions. Beside a job
  that keeps the last room, a chat goes to the everyday lane at once instead of waiting.
- **Over midnight on the 1st** each call stays in its own month's books, and is given back from that month's cover.
- **Deleted and made again** with the same email: used, everyday and cover go on where they were. Jobs that were open are gone.
- **Calls a day** outside the everyday lane: Go 800, Pro 1,500, Max 2,500. A project day of $1.50 is 300 to 1,500 calls. Calls in a job are
  counted, never stopped by it. A loop outside a job is stopped by this, or by the month.
- **For Jake,** in the Table Editor: `spend_by_student` (billed, used, given back), `spend_by_job` (what we thought a job costs, and what it did),
  `spend_by_fund`, `spend_by_month`.
