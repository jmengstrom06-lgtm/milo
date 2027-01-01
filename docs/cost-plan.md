# Cheap to run, nothing lost

How Milo is kept cheap. The idea is the one every large AI product uses: the right size of model for each job, never pay twice for
the same thing, do on the student's own Mac what it can do, and let the server hold the money. All dollar numbers here are estimates until
the paid test day. (What a usual big job costs is measured since Jan 1 2027 for most kinds: `docs/jobs-and-budgets.md`.)

## The bar
1. No ability gets worse. A saving that makes an answer worse is switched off (`src/main/costPlan.ts`, one switch for each,
   and one place for the defaults).
2. The heaviest student: what their plan has, held by the server (Go, Pro, Max: `docs/jobs-and-budgets.md`; the $6 + $2.50 below is from before the plans). (Listening to him talk goes straight from the
   Mac to the speech service: only counted in passes, $0.0065 a minute.)
   A medium student: about $4.50 a month before, about $4 after. (The first estimate, $6, said two thirds of the questions went to
   the big model. Counted by the reviewer on 113 everyday lines, the old rules sent 12 to 24% there; the new ones send 30%, for math,
   doubt and safety. So chat costs about the same and answers better.) Lectures beside it: up to $0.46 each when the cloud heard
   them, about $0.02 now.
3. At 100% of the month Milo still answers everyday questions.
4. What each feature costs can be read (`what` on every call, view `spend_by_month`).

## Parts

### 1. Server (`backend/milo`, a new migration)
- **Everyday lane.** Small questions run on the small model outside the $6, from an allowance of their own: $2.50 a month, $0.30 a
  day, 400 a day, 3 at once, 20 a minute. The server decides from the request alone; nothing the app claims counts.
  - Goes there first: small model, no picture or file anywhere, no web search, no 1 hour cache, `max_tokens` up to 1500, up to
    40,000 tokens in.
  - Falls back there when the month (or day) has no room: a chat for the big model with no picture or file, at most 6000
    `max_tokens`, no forced tool, up to 40,000 in. It becomes a small model call: web search taken out, 1500 `max_tokens`, one line
    added that he can't look things up right now. Big jobs stop, as before: never done badly in silence.
    A chat is streamed. A label other than `chat` keeps a call out; no label lets one in. A longer talk loses its oldest questions.
  - Guests have none (accounts are free to make). `every_micros = 0` switches it off.
  - Told in a header of its own, `x-milo-everyday: on | day | out | none`. `x-milo-month` stays as it is (older apps read it).
  - A deleted account that comes back the same month keeps what it used.
- **Label.** `what` on a call, sent in the header `x-milo-what`: kept with the call's cost, never sent to the AI. Views `spend_by_month` and `spend_by_student`, for Jake
  only.
- **`POST lecture-stt`.** The way a lecture is heard when this Mac can't: a 16 kHz mono WAV in, `{ ok, text }` out. Counts in the
  student's month (feature `lecture`, 80 micro-dollars a second) and at most 300 minutes a month. No room: 429
  `{ error: "lecture_limit" | "month_limit", text }`.
- **`deepgram-token`:** none when the month is used up. 60 a day.

### 2. Everyday chat, Mac and phone (`brain.ts` chat, `toolStream.ts`, `mobile/src/core/milo.ts`, `chatFiles.ts`)
- **ROUTE.** Math, code, files, homework, writing to hand in, look-ups, "that's wrong", and "why?" after a big model's answer: always the
  big model. How to use Aevos, what's due, small talk, short and simple asks: the small one. (Today "what's 15% of 240" gets the small
  one and "how do I use Write Like Me" the big one.)
- **HANDOFF.** Ideas and definitions in between: the small model starts, with one tool, `ask_the_strong_model`, to call before it
  writes a word if it isn't sure. Nothing is ever shown and then taken back.
- **EFFORT.** Small: low, medium for ideas. Big, in chat: medium. Room for the thinking in `max_tokens`.
- **CACHE.** What changes on every call (the time, this week's due list, notes from other chats) goes with the newest message, so
  the history before it is read from the cache. A file goes first, in a block of its own.

### 3. Big jobs
- **REUSE.** The same syllabus or notes file, not changed, is read once.
- **SORT.** Picking which problems to do is sorting: the small model.
- **EFFORT.** Study sets, guides, notes, plans, practice exams: medium. Slides, documents and sheets: medium only when plainly not
  handed in (a checklist, my week, my budget), so nearly all of them save nothing. Solving, grading, papers, photos: as they are.
- **WATCH.** Watch Me Work looks again only when the screen changed and stood still, at least 30 seconds apart. One that
  never stands still (a video beside the work): about once a minute.
- `what` on every call.

### 4. Lectures
- **LECTURE_LOCAL.** The Mac hears the class. If it can't right now, the audio waits and he tries again after class and at the next
  launch. Only a Mac that failed about three times for a piece uses `lecture-stt`. The audio is never deleted before the notes are saved.
- **LECTURE_NOTES.** The small model writes the notes, code checks them against the transcript, and the big one does it again if they
  are thin.
- A restart in the middle of a class goes on with the next piece, never over the first ones.

### 5. Round 2 (Dec 31): built, all OFF until the paid test day
Each has its own switch (`MILO_SAVE_<NAME>=1` turns it on), and MATH, SEARCH and WATCH fall back to how it was when there is doubt.
- **MATH_SMALL.** The math check, first by the small model, from the problem and its picture, 8 seconds at most. It never sees the lesson or
  the answer. Its match counts only for one plain question with one number, in the answer's very unit, where nothing turns on a sign. Else
  the check is made as always. (Both models making the same mistake can't be seen in code: on the test day the big check runs beside every small match, and how often they differ decides.)
- **SEARCH_SMALL.** The small model looks for sources, 30 seconds at most. Only addresses the search itself returned count, each once; too
  few and the big one looks. Its notes become the paper's facts: compare them with the pages on the test day.
- **BOX_SMALL.** The second look that only tightens the box around a problem, by the model that found the problem.
- **WATCH_SMALL.** Watch Me Work: the small model looks first, the big one decides when the small one suspects something. A mistake the small
  one misses is not seen: count those on the test day. A look the student asks for is always the big one's.
- **THINK_HOMEWORK, _SCREEN, _PAPER, _STUDY, _MAKE, _LOOKUP, _CLASSES.** Medium thinking where a call says nothing (Sonnet's own is
  high), one kind of work at a time. Likely the largest saving, and the one that can cost quality: never on without its test.
- Watch Me Work was in no cost table: about $0.60 to $1.80 an hour on the big model (60 to 120 looks), an estimate. Look at this one first.
- Found, not done (small, or they change a prompt): a scanned syllabus goes along whole with every question about the class
  (`classesAsk.ts`), an assignment's instructions are read twice (`assignmentSpec.ts`), `readAiPolicy` has 400 tokens for thinking and answer
  together (is it cut off?).
- Built, attacked twice, thrown away: sending a PDF's plain pages as words. Tables, raised numbers, bold words and marks kept getting lost, and
  the rule strict enough to be safe sent nearly every page of three of the five documents tried whole.
- Looked at and left out: the question list of a homework on the small model. The answers read the same pages from the cache the list
  made, and each model has its own cache: it would save about nothing and could lose a question.

## Not done, on purpose
- Anthropic's advisor tool: billed outside the counts our limit settles by, and it pauses the voice.
- A second call that grades each chat answer: the words are on the screen already.
- Half-price batches: a student is waiting for nearly everything.
- Smaller pictures, a 1 hour cache: a risk to quality or no gain. Look at them again with real numbers.
- Listening (Flux) through our own server, to count its seconds: later. Until then only the passes are counted.

## Before a student gets it
The paid test day: the same real questions with each switch on and off. Worse means off.
