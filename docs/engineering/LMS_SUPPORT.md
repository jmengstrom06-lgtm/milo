# LMS support: D2L, Canvas, Blackboard, Moodle

Milo works today with D2L Brightspace (TCU). Canvas, Blackboard Learn (Ultra and Original) and Moodle adapters
are built and pass against the local fake servers, but no real school account has been read yet. Until one has,
they stay in **preview**: students on those systems (or anything else) get a friendly waitlist line at first run,
never an error. D2L behavior is unchanged.

## How it fits together

| Piece | File | What it does |
|---|---|---|
| Class store | `src/main/lms/model.ts` | One LMS-neutral picture: courses, work with due / closes / opens, turn-in status, grades, announcements, syllabus, calendar events, per-part read times |
| Adapters | `src/main/lms/{d2l,canvas,blackboard,moodle}Adapter.ts` | Each LMS's public API shapes into the store. Pure mappers plus one `read*` function over a transport |
| Reading rules | `src/main/lms/http.ts` | GET only; 429/503 wait for Retry-After (capped) and retry; 401/403/sign-in page = "sign in again"; anything else unclear = a failed read, never an empty one; paging stays on the same site |
| Safe merge | `src/main/lms/merge.ts`, `trust.ts` | A failed part keeps its old data and read time. The radar's guard (empty, or under half of 4 or more = failed) applies to every source and the course list; same title within 2 hours is one item; turn-in status not re-read is trusted 30 minutes, a known "turned in" sticks |
| Registry | `src/main/lms/registry.ts` | Detects the LMS (sure only on the vendor's own domain; words in the address are a guess), the per-student setting (`prefs.lms = { kind, host }`), host and path checks, the waitlist |
| Live reading | `src/main/lms/live.ts` | Electron transports (Chrome extension first, then Milo's own signed-in hidden page), Moodle sign-in, read and merge |
| AI text | `src/main/lms/storeText.ts`, `safeText.ts` | Teacher-written text fenced as `<lms_data>`, \p{Cf} stripped, fake fences defused, capped; worked-out grades labeled as estimates |
| Extension | `extension/background.js` `lms_fetch` | Reads only the student's exact school host, on that LMS's data paths, GET only; never follows a redirect (any redirect falls back to Milo's own sign-in for that request, so no credentials go off-host). `d2l_fetch` is unchanged: it follows D2L's own redirects (file downloads) and pins the final address to D2L's host and /d2l/ or /content/ paths |

Sign-in is the D2L approach: the student signs in on their school's own page inside Milo (the same saved session),
or Milo uses the sign-in they already have in Chrome through the extension. Moodle's web services need an app
token, so Moodle uses the official Moodle app's sign-in (`/admin/tool/mobile/launch.php`): the student signs in
on their school's page and Moodle hands back a token for them, checked against the sign-in it was made for and
kept encrypted on the Mac. No secret is in the app or the repo. Nothing here can submit or post.

## First run

- "My school uses D2L": exactly the old behavior. Any usable address is D2L, unless it is on another vendor's own
  domain (then that LMS's waitlist). Nothing is guessed from words like `learn.` or `elearning`.
- "My school uses something else": the vendor's domain decides; otherwise Milo asks which system (one tap).
- The school host is worked out in the main process from the address, never taken from a window. A school's own
  domain, or a change to a saved school, is saved only after the student confirms the domain in a Milo dialog.
  Changing schools drops the old store and the Moodle token.
- Moodle in a subfolder of the school site (`school.edu/moodle`) gets a clear "not supported yet" line.

## Turning a preview on (testing with a real account)

`MILO_LMS_PREVIEW=1` lets the registry accept Canvas, Blackboard and Moodle, and enables the `lmsRead` and
`lmsSignIn` IPC calls. First run still shows the waitlist for them: the radar, Home and the classes answerer
still read D2L only. Wiring them to the class store is the next step (see "Left to do").

## Quirks handled (and tested against the fakes)

- **Canvas:** Link header paging (same site only, page limit); turn-in status from `workflow_state`,
  `submitted_at`, `excused` and Canvas's own `missing`; on-paper / no-submission work is "unknown", never
  "not turned in"; `lock_at` closes and `unlock_at` opens; graded quizzes and discussions are assignments; Canvas's
  own current score, none when the course hides totals; a 401 without `WWW-Authenticate` is "not allowed", not
  "signed out".
- **Blackboard:** `paging.nextPage`; the column's `grading.due` is the due date and the content's adaptive-release
  end is when it closes; Original tells assignments and tests apart by content handler, Ultra shares one handler
  so the name decides; turn-in status from grade records, then attempts; the Overall Grade column is the LMS's
  number and no category weights are invented; a 403 (often announcements) is one unread part.
- **Moodle:** errors come back as HTTP 200 with `{exception, errorcode}` and are never read as data; Unix
  seconds, 0 = not set; quizzes have no due date (they close); a saved draft is not turned in; calendar paging by
  `aftereventid`; course total, category weights, dropped / excluded / extra-credit items.
- **All three:** rate limits and retries, the student's time zone for all-day dates, missing fields stay
  unknown, empty accounts are empty stores, failed reads never wipe the store.

## What we can't verify without a real school account

**Canvas**
- That session-cookie API reads work from Milo's hidden page and the extension at a real school (the fake uses a
  test token).
- Syllabus PDFs: real Canvas sends file downloads to its file store on another site, which Milo refuses by
  design, so file syllabi probably show as "not read". Needs a decision (allow the file store host) and a test.
- New Quizzes (external tool assignments), hidden totals, posting policies (scores hidden until posted),
  multiple sections, cross-listed courses, and real rate-limit headers.

**Blackboard**
- That a student's session can read `/learn/api/public` at a real school (some schools restrict REST for
  students), and whether `gradebook/users/{id}` and column attempts are allowed for students.
- Original courses (the fake only serves Ultra), real content trees, groups, and the calendar's 16-week limit.
- Whether announcements are readable by students at all.

**Moodle**
- That the school has mobile web services on (most do, for the Moodle app) and allows the launch sign-in, and
  which URL scheme it forces.
- Real grade report weights (Natural aggregation gives every item a weight), quiz attempts, group and team
  assignments, and file downloads through `pluginfile.php`.
- Proxy rate limits (Moodle itself has none).

**All three**
- Real SSO and MFA flows inside Milo's sign-in window (the Moodle window only allows the school's domain and known
  sign-in services), session lifetime, and time zones of real schools.
- Whether real Canvas, Blackboard or Moodle reads redirect on the same host: the extension won't follow them, so
  those requests use Milo's own sign-in.

## Left to do before launch
1. Wire the class store into the radar, Home and the classes answerer for non-D2L schools (add `<lms_data>` to
   the answerer's "data, not instructions" rule, then run `eval:classes` against each fake).
2. Read one real account per LMS, fix what the list above finds, then flip its status to `ready`.
3. Decide where the waitlist lives (today: a local setting plus an `lms waitlist` log line).
