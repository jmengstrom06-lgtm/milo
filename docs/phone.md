# Aevos on iPhone: what it is, how it ties to the Mac, how it is built

Jake, Dec 29 and 30 2026: like the ChatGPT and Claude phone apps next to their computer apps. Same account, same chats, same files. Every
use that belongs on a phone is there, nothing overcomplicated. No Milo roaming the iPhone, no study rooms. Milo can be told from the phone to
do homework and tasks on the student's own Mac. Test server only until Jake says otherwise (`vtzzoadknvgwgqbnwxkm`; live is never touched).

## 1. The app
Bottom bar: **Home, Classes, Study, Week**. Chats (list, search, rename, move, delete) open from the top left of Home. Library, Settings from there too.

| Place | What is there |
| --- | --- |
| First open | hello and a name; three promises; "what you ask goes to an AI service" with a clear yes (Apple 5.1.2); sign in with email (same account as the Mac: chats appear) or look around first; classes if there are none |
| Home | Milo resting, message box (words, camera, photos, files, dictate), next 3 due, Solve / Write / Study / Research. Opens here every time |
| Chat | streams, stop, retry, copy, share, speak aloud, report a wrong answer; math, tables, code; cards for what he made; files travel to the Mac and back |
| Snap | camera, crop, then Teach me / Help me / Do it |
| Talk | tap to talk, he answers out loud. Never listens unasked. Speech becomes words on the phone itself; the sound is never kept |
| Class | due, chats, everything made, files, notes, ask box; add, rename, remove a class |
| Study | what to review today over all classes; cards, practice, tests, lessons; same place in a set and same weak spots as the Mac |
| Week | by day, past due shown, when the Mac last read it, dates typed by hand, tick off, reminders (off until turned on) |
| Library | everything made. Papers, slides, sheets, sets, drawings, homework: read, ask for a change, share as Word, PDF, PowerPoint, Excel |
| Share sheet | a photo, file or text from another app into a new chat |
| Work on my Mac | "Do my stats homework 4" from the phone; steps, his question, Stop; the finished work is in the chat on both |
| Settings | account, this month's AI, my Mac, reminders, what Milo remembers, write like me, privacy, sign out, delete my account |

Not on the phone, and said so plainly where someone would look: heavy editing, study rooms, reading the phone's screen, "Hey Milo", D2L sign-in.

**Honesty rules.** Never "all caught up" on old dates: say when they were read. Never "working on it" when the Mac hasn't picked it up. Offline:
saved chats, cards, notes, dates work; asking says it needs internet. Real quiz or test: `testWord.ts` / `theirTest.ts`, word for word the same as the Mac. Never submits
school work. Never invents anything personal.

## 2. One Milo, not two
`mobile/metro.config.js` lets the phone run the Mac app's own files from `src/main` (brain, maker, kit, chatShape, chatSync, chatFileSync, classMerge, workSync, library, studyStore,
memory, monthLimit, docx/pptx/xlsx builders). `mobile/src/mac/*` answers what those files ask of a Mac (`fs`, `electron`, `crypto`, `account`, ...). Never copy a rule: import it. A change to a shared file must keep the Mac's tests green.

## 3. New rows on the account
Same table, rules and joining as `docs/sync-shapes.md`. New kinds, email accounts only (guests get 403): `due`, `voice`, `note`.

**`due` / `school`**: what the Mac last read from the school. Only a Mac writes it. The later `read` wins.
```json
{ "v": 1, "read": 1798600000000, "from": "Jake's MacBook Air", "items": [{ "key": "<radar keyOf>", "title": "Problem Set 4", "course": "Statistics", "classId": "k1", "due": "2027-01-20T05:59:00.000Z", "kind": "assignment", "done": false, "url": "https://d2l.tcu.edu/..." }] }
```
200 items at most, due from 30 days ago to 200 days ahead. `url` only on the school's own https address.

**`due` / `my-<uuid>`**: a date the student typed, on any device. Newest `at` wins, written over `rev`. `{ "v": 1, "title": "Essay", "classId": "k1", "due": "<iso>", "allDay": true, "kind": "assignment", "done": false, "at": 1798600000000 }`

**`due` / `marks`**: ticked off on any device, joined per key, later `at` wins. `{ "v": 1, "marks": { "<key>": { "done": true, "at": 1798600000000 } } }`. Marks older than 60 days go.

**`voice` / `mine`**: Write Like Me (`VoiceState` of `ownVoice.ts` plus `at`). Samples are joined by id minus `cut`; the rest from the later `at`.

**`note` / its id**: `{ "v": 1, "title": "", "classId": "k1", "course": "Biology", "body": "...", "at": 1798600000000, "created": 1798600000000 }`, and for a study guide `"kind": "guide"`, `"doc"` (its Google Doc). Newest `at` wins, written over `rev`; deleted stays deleted.

The rules are files both apps run: `src/main/rowSync.ts` (reading and writing), `dueSync.ts` (also the one list the student sees, `dueItems`), `voiceSync.ts`, `noteSync.ts`.

## 4. Work on my Mac
**Linking, once.** In Aevos on the Mac: Settings, "Your iPhone", Connect. The Mac makes a random 32-byte secret and shows it as a square code and as letters (56, base32 without I, L, O and U, in groups of four; the last ones catch a typo; the link's id is made from the secret, so it comes along). The phone reads it with the camera or
the student types it. The secret is in the Mac's safe storage and the phone's Keychain, and **never goes to a server**. The code is good for 5 minutes and one phone. Connecting ends the one before.

Tables (migration `20270101000000_phone.sql`), own rows only by row-level security, email accounts only:
- `mac_links`: `user_id, link_id (uuid), mac_name, phone_name, claim, created_at, linked_at, seen_at, ended_at`. The phone connects by writing `phone_name` and `claim` (its name, signed: `signLink`) once; the server sets `linked_at`. The Mac connects only when that signature is right, and only then ends the phone before (a claim by itself ends nobody). The Mac sets `seen_at` about once a minute (`rpc/mac_look`, its one look for everything) while it is awake and Milo isn't paused. The phone sets `phone_at` now and then while it is open, and the Mac looks every 5 seconds for 10 minutes instead of every 25. "On" = seen in the last 2.5 minutes.
- `mac_jobs` (rules for both sides: `src/main/phoneJobs.ts`, the signature: `phoneSeal.ts`): `user_id, id (uuid), link_id, chat_id, created_at, expires_at, ask jsonb, says jsonb, state, rev, updated_at`.

**Every order is signed.** `ask` is a list of envelopes, only ever added to: `{ "v": 1, "k": "start" | "answer" | "stop", "n": 0, "at": <ms, server clock>, "body": { ... }, "sig": "<hex>" }`.
`sig = HMAC-SHA256(secret, canonical)` where canonical is the UTF-8 of `JSON.stringify(["aevos-phone", 1, link_id, job_id, k, n, at, body])` and body's keys are sorted. `n` counts up from 0. Bodies: start `{ chatId, text, classId, files: [ids], until }`, answer `{ to: "<question id>", text }`, stop `{}`.
What the Mac says is signed the same way with `"aevos-mac"` first and `k` = `"says"`: `says` = `{ "v": 1, "k": "says", "n": 4, "at": ..., "body": { "state": "...", "steps": [{ "text": "...", "state": "doing|done|failed" }], "question": { "id": "...", "text": "...", "choices": ["Yes", "No"] } | null, "end": "..." }, "sig": "..." }`. A bad signature is never shown and never obeyed.

The Mac refuses: a wrong signature, another link, an id it has done before (kept 60 days, on disk, before starting), past `until` (12 hours at most), more than 1 at a time (the rest wait) or 20 a day. A job is only ever words typed in Home: it goes the same road (`milo:home-route`) in that chat, with the same rules,
limits, quiz question and "never hands in" guard. What needs a yes on the Mac asks on the phone. While it runs the Mac shows "From your iPhone" with Stop, and touching the mouse or keyboard pauses it.

States: `waiting` (the Mac hasn't got it) → `got` → `working` ⇄ `asks` → `done` | `stopped` | `failed` | `refused` | `late`.

**A job only starts from the student's own tap** on a card that shows the exact words. Milo can offer it; no file, web page, friend or message can start one. Turned off on either device: at once, both ways. Signing out ends it.

**In the chat.** The student's words are one message there with the id `job-<job id>` on both devices; the phone puts the chat (and its files) on the account first, then the job. Their answers are put in the chat by the Mac. `got` can carry an `end`: why it waits (locked, paused, busy). Touched, or locked, while he works on its screen: he stops and asks "Keep going" or "Stop". No answer in 15 minutes: the job ends and says so. The Mac signs only lines its own Milo wrote during the job, never what came into the chat by sync. A Stop that no longer fits in `ask`: the phone sets `state` to `stopped`; the Mac stops and signs its last word. A sign-in that runs out or changes on the Mac stops the job.

## 5. Delete my account
Function `milo-account` (JWT on), `POST {"do":"delete","confirm":"delete my account"}`: ends the other sign-ins (this one stays until the end, so asking again works), deletes everything under `<user id>/` in `chat-files` through the Storage API until the list is empty, then deletes the user (rows cascade). Until the month ends one thing stays (`spend_left`): how much AI was used, under a mark of the email (HMAC with the service key), so signing up again is not a new month. Any step fails: says so, nothing half told as done, safe to ask again. In the phone's and the Mac's Settings.

## 6. How it is proven
1. `npm run typecheck`, unit tests of every new rule, `cd mobile && npm run typecheck`.
2. `mobile` as a web page in Chrome against the stand-in server (`mobile/test/`): every place in the table above, with pictures.
3. The real iPhone app in the simulator on GitHub's Mac (`.github/workflows/phone.yml`), same flows, same stand-in server.
4. On the TEST server with real accounts: phone code and Mac code on one account, a second student who can see nothing.
5. An independent reviewer attacks it; the builder never reviews his own work.
No paid AI in any of it.
