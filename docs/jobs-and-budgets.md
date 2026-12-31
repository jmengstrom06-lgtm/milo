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
