# What a student's account holds, row by row

For any app that reads or writes the same things as Aevos on the Mac (the iPhone app). The rules live in
`supabase/migrations/20261231000000_chats_everywhere.sql`; the Mac's side is `src/main/chatShape.ts` (what a chat is, how two
copies are joined) and `src/main/chatSync.ts` (reading and writing). Use those rules word for word: two apps that join
differently would write over each other for ever.

## `sync_items`

One row per thing, only ever the student's own (`user_id = auth.uid()`). Key: `user_id, kind, item_id`.

| column | what it is |
| --- | --- |
| `kind` | `library`, `classes`, `gameplan` (newest edit wins), `chat`, `work` |
| `item_id` | the thing's id |
| `updated` | milliseconds, set by the app. For a chat: when something was last said in it |
| `deleted` | true: deleted. `data` is null then |
| `data` | the thing itself, 600,000 bytes at most (`library`: 3,000,000) |
| `rev` | how many times the row was written. Set by the server |
| `synced_at` | the server's clock at the last write. Set by the server |

A guest account (no email) can't write `chat` or `work` rows (403).

## A chat: `kind = 'chat'`, `item_id` = the chat's id

The id: letters, digits, `-` and `_`, 60 at most. The Mac makes `c` and the time in base 36.

```json
{ "v": 1, "title": "What is inertia?", "titleAt": 1798600000000, "classId": "k1", "set": true, "classAt": 1798600000000,
  "at": 1798600000000, "filesAt": 1798600000000, "files": [{ "id": "<uuid>", "title": "Lab 3", "at": 1798600000000 }],
  "cut": ["m1x..."],
  "messages": [{ "id": "m1x...", "role": "user", "at": 1798600000000, "t": 1798600000001, "text": "...",
                 "made": { "id": "d1", "app": "doc", "title": "Essay", "classId": null } }] }
```

- `role`: `user`, `milo`, or `work` (a line about something he did).
- `id`: never changes. Give a new message any id nobody else can make (a uuid is fine). Ids that start with `m` were made from the words.
- **Order:** by `t`, or `at` when there is no `t`, then by `id`. A new message must stand after the last one: when this device's
  clock says earlier, set `t` to one more than the last one's place. `at` always stays the real time.
- `titleAt`, `classAt`: when the student chose the title, the class. No value counts as 0. `set`: they chose the class themselves.
- `cut`: ids of messages and files that were taken out. They stay out.
- `made`: a thing in the student's library (`kind = 'library'`, same id). `note` things are not in the account yet: say "This note is
  on the computer it was made on."
- A text that ends in "(This was longer. All of it is on the computer it was written on.)" is a shortened copy. Never write it over a longer one.

**A very long chat** has more rows, `c1/1`, `c1/2`, ...: `{ "v": 1, "of": "c1", "messages": [...] }`. The chat is all of them
together, minus `cut`, each id once. Pieces are only added, never changed. Write a piece before the chat's own row.

### Joining two copies

Messages: all of them, once per id (the longer text), minus `cut` of either. Title: from the one with the later `titleAt`. Class
and `set`: from the one with the later `classAt`. Files: all, once per id, minus `cut`, by `at`. `at` and `filesAt`: the later.

### Writing

1. Read the row (`rev` with it). Join it with what this device has.
2. New: `POST ...on_conflict=user_id,kind,item_id` with `Prefer: resolution=ignore-duplicates,return=representation`.
   There already: `PATCH ...&rev=eq.<the rev read>` with `return=representation`.
3. No row back: another device was first, or the chat was deleted. Start again at 1.

### Deleting

`PATCH ...&deleted=eq.false` with `{ "deleted": true, "data": null, "updated": <now> }`. A delete always wins, also over messages
another device added meanwhile without internet, and the server never lets a deleted chat come back. The pieces go with it.
A chat an app only stops showing (its own list is full) is not deleted here.

### Asking for what is new

`select=item_id,rev,updated,deleted,synced_at&kind=eq.chat&synced_at=gte.<last seen, minus 10 minutes>&order=synced_at,item_id`,
then `data` only for the rows whose `rev` is new. A 400 means the server isn't up to date: keep chats on the device, ask again much later.

## "Forget everything": `kind = 'chat'`, `item_id = '~forgot'`

`updated` is the moment. Milo never looks back, in any chat, at what was said before it (the chats themselves stay). Only ever move it forward.
