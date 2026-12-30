# What a student's account holds, row by row

For any app that reads or writes the same things as Aevos on the Mac (the iPhone app). The rules live in
`supabase/migrations/20261231000000_chats_everywhere.sql`; the Mac's side is `src/main/chatShape.ts` (what a chat is, how two
copies are joined) and `src/main/chatSync.ts` (reading and writing). Use those rules word for word: two apps that join
differently would write over each other for ever.

## `sync_items`

One row per thing, only ever the student's own (`user_id = auth.uid()`). Key: `user_id, kind, item_id`.

| column | what it is |
| --- | --- |
| `kind` | `library`, `gameplan` (newest edit wins), `classes`, `chat`, `work` (joined) |
| `item_id` | the thing's id |
| `updated` | milliseconds, set by the app. For a chat: when something was last said in it |
| `deleted` | true: deleted. `data` is null then |
| `data` | the thing itself, 600,000 bytes at most (`library`: 3,000,000) |
| `rev` | how many times the row was written. Set by the server |
| `synced_at` | the server's clock at the last write. Set by the server |

A guest account (no email) can't write `chat` or `work` rows (403), and keeps its other rows under 600,000 bytes.

**Room.** Per student and kind: 20,000 rows and 200 MB (`sync_most()`; less for `classes`, `gameplan` and guests). Over it the server says 413
"full": keep everything on the device, say one plain line, try again after something was deleted. Deleting always works.

**Time.** A device's clock can be wrong. Take the server's from the `Date` of its answers, and use that for `t`, `titleAt`, `classAt` and
"forget everything".

## The class list: `kind = 'classes'`

`item_id = 'list'` is the truth. `item_id = 'all'` (`{ "classes": [...] }`) says the same for Aevos from before Dec 30 2026, which writes its whole list there.

```json
{ "v": 1, "seq": 7, "all": 1798600000000,
  "classes": [{ "id": "k1", "name": "Biology", "code": "BIOL 101", "subject": "science", "color": "#a78bfa", "at": 1798600000000, "seq": 3, "was": ["..."] }],
  "gone": { "k0": 1798600000000 }, "aka": { "y1": "k1" } }
```

Join, never replace (`src/main/classMerge.ts`, word for word): the later `at` has the name; one in `gone` never comes back, and what is filed under exactly that id is unfiled (never under an id that is only unknown); a class with a new
id and the same name (and no other code) is the same class, so its id goes in `aka` and everything filed under it is read as, and moved to,
the id it points to. Write each row only over the `updated` that was read, with a higher one; `all` in `list` is the `updated` of the `all` row
written with it. When they differ, an older Aevos wrote: read its list in, and keep a class it doesn't have unless it surely knew it.

## A chat: `kind = 'chat'`, `item_id` = the chat's id

The id: letters, digits, `-` and `_`, 60 at most, with a random part (two devices can start a chat in the same millisecond).

```json
{ "v": 1, "title": "What is inertia?", "titleAt": 1798600000000, "classId": "k1", "set": true, "classAt": 1798600000000,
  "at": 1798600000000, "filesAt": 1798600000000, "files": [{ "id": "<uuid>", "title": "Lab 3", "at": 1798600000000 }],
  "cut": ["m1x..."],
  "messages": [{ "id": "m1x...", "role": "user", "at": 1798600000000, "t": 1798600000001, "text": "...",
                 "made": { "id": "d1", "app": "doc", "title": "Essay", "classId": null } }] }
```

- `role`: `user`, `milo`, or `work` (a line about something he did).
- `id`: never changes. Give a new message any id nobody else can make (a uuid is fine). Ids that start with `m` were made from the words.
- **Order:** by `t`, or `at` when there is no `t`, then by `id`. `at` is the time on the device it was written on. Set `t` when the
  server's clock says something else (by 5 seconds or more), and to one more than the last one's place when it would come before it. Two
  copies with a different place: the earlier one.
- `titleAt`, `classAt`: when the student chose the title, the class. No value counts as 0. `set`: they chose the class themselves.
- `cut`: ids of messages and files that were taken out. They stay out.
- `made`: a thing in the student's library (`kind = 'library'`, same id). `note` things are not in the account yet: say "This note is
  on the computer it was made on."
- A text that ends in "(This was longer. All of it is on the computer it was written on.)" is a shortened copy. Never write it over a longer one.

**A very long chat** has more rows, `c1/1`, `c1/2`, ...: `{ "v": 1, "of": "c1", "messages": [...] }`. The chat is all of them
together, minus `cut`, each id once. Pieces are only added, never changed. Write a piece before the chat's own row.
The chat's own row goes up again with every line, so keep it under 60,000 bytes: when it is more, the oldest messages go into a piece.
Before writing over a row, make sure this device has every message that row had when it was read; if not, read the whole chat again.

### Joining two copies

Messages: all of them, once per id (the longer text), minus `cut` of either. Title: from the one with the later `titleAt`. Class
and `set`: from the one with the later `classAt`. Files: all, once per id, minus `cut`, by `at`. `at` and `filesAt`: the later.

### Writing

1. Read the row (`rev` with it). Join it with what this device has.
2. New: `POST ...on_conflict=user_id,kind,item_id` with `Prefer: resolution=ignore-duplicates,return=representation`.
   There already: `PATCH ...&rev=eq.<the rev read>` with `return=representation`.
3. No row back: another device was first, or the chat was deleted. Start again at 1.

### Deleting

`PATCH ...&deleted=eq.false` with `{ "deleted": true, "data": null, "updated": <now> }`. No row back: `POST` a deleted one (pieces of a chat can be there before
its own row is; a deleted row clears them and keeps late ones out). A delete always wins, also over messages
another device added meanwhile without internet, and the server never lets a deleted chat come back. The pieces go with it.
A chat an app only stops showing (its own list is full) is not deleted here.

### Asking for what is new

`select=item_id,rev,updated,deleted,synced_at&kind=eq.chat&synced_at=gte.<last seen, minus 10 minutes>&order=synced_at,item_id`,
then `data` only for the rows whose `rev` is new. A 400 means the server isn't up to date: keep chats on the device, ask again much later.

## Saved homework: `kind = 'work'`, `item_id` = its id

```json
{ "v": 1, "id": "w1x...", "title": "Problem set 4", "course": "Physics", "classId": null,
  "said": "what the student asked for", "at": 1798600000000, "updated": 1798600000000, "solved": true,
  "lines": [{ "label": "Problem 1", "answer": "4 N", "filled": true, "check": true, "at": 1798600000000 }] }
```

Same reading, writing (`rev`) and deleting as a chat. A line's `at`: when it was answered (0 or none: older than any that has one; two of those, the one in the copy changed last).
Joining two copies: title and the rest from the one with the later `updated`; for each question the line with the later `at`. A line only
one copy has stays, unless both had it at the last sync, the other copy was changed since, and the line wasn't: then it was taken out there.
Shared lines keep the newer copy's order; what only one has goes between them, by question number. 200 lines at most. `at`: the earlier. `check`: the student should look at this one.

## "Forget everything": `kind = 'chat'`, `item_id = '~forgot'`

`updated` is the moment, by the server's clock (a later one than now is made now). Milo never looks back, in any chat, at what was said before it (the chats themselves stay). Only ever move it forward.

## Files in a chat: the private bucket `chat-files`

`<user id>/<file id>/original` is the file itself (its Content-Type says what it is). `<user id>/<file id>/kept.json` is what Milo reads:

```json
{ "v": 1, "id": "<uuid>", "title": "Lab 3", "kind": "pdf", "ext": "pdf", "at": 1798600000000, "original": true,
  "parts": [{ "label": "Page 1", "text": "..." }], "pics": ["data:image/jpeg;base64,..."] }
```

- `kind`: `pdf`, `slides`, `word`, `sheet`, `text`, `picture`. `original` false (or no `original` in the bucket): only the words
  were kept (over 20 MB, or added before Dec 30 2026). Say: "The file itself is on the computer you added it on."
- `kept.json` goes up last: a file is in the account when that one is. No `kept.json` yet: it is still on its way.
- 20 MB each, 500 MB a student (`chat_files_most()`), the kinds listed on the bucket. Nothing is ever written over.

**Adding.** First write the chat's row with the file in `files`. Then `rpc/chat_file_start { p_id, p_bytes }`: `ok` (one hour to put it
up), `have` (it is there), `full`, `no_chat`, `guest`. Put up `original`, then `kept.json`
(`POST /storage/v1/object/chat-files/<path>`; "Duplicate" means it is there). Then `rpc/chat_file_done { p_id }`: false means the
chat was deleted meanwhile, so delete what went up.

**Reading.** `GET /storage/v1/object/authenticated/chat-files/<path>`, only when the student opens it or asks about it.

**Deleting.** After a chat is deleted or a file is taken out of one, once at every start, and once a day: `rpc/chat_files_spare` gives the
files no chat uses. Delete both names of each through the Storage API (`DELETE /storage/v1/object/chat-files { "prefixes": [...] }`),
then `rpc/chat_file_gone { p_ids }`. Never delete one the list doesn't name: another chat may use it.

## Deleting an account

Deleting the row in `auth.users` takes `sync_items` and `chat_files` along. **The files in the bucket stay**, and then nobody can
reach them. `backend/milo-account` does it ("Delete my account" in Settings), in
this order: end the student's other sign-ins, list everything under `<user id>/` in `chat-files`, delete it through the Storage API until
the list is empty, and only then delete the user.

## What is due, notes, Write Like Me

Kinds `due`, `note`, `voice`: shapes in `docs/phone.md`, section 3; the rules are `src/main/rowSync.ts` and the three files beside it. Needs migration
`20270101000000_phone.sql`; without it the server answers 400 and they stay on the device.

## What doesn't travel yet

The student's own Word file behind a paper that was changed from it.
