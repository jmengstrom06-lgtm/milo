# Supabase test copy ("milo-test")

Tests and nightly runs use a separate free Supabase project, never live.

- Live: `milo`, ref `ptfvptkhzxnpvdhgnfcp`. Students only.
- Test: `milo-test`, ref `vtzzoadknvgwgqbnwxkm`, `https://vtzzoadknvgwgqbnwxkm.supabase.co` (same org, us-east-2, free).

## How the guard works

`src/main/supabaseTarget.ts` (re-exported by `tools/supabaseTarget.ts`) decides the URL.

- No test flags (a student's Mac): `MILO_SUPABASE_URL` or live. Same as before.
- Test run (`MILO_TEST`, `MILO_SMOKE`, `MILO_EVAL`, `MILO_TEST_JOBS`, `MILO_TEST_COMPUTER`, vitest, `NODE_ENV=test`):
  the URL comes from `MILO_SUPABASE_URL`, else `MILO_SUPABASE_TEST_URL`, else `MILO_SUPABASE_TEST_REF`.
  - None set: an address that never resolves (`*.invalid`). Nothing connects, tests run as before.
  - Anything pointing at live (URL, ref or anon key): Milo throws at startup.
  - The live anon key is never sent. A test run keeps its own sign-in file (`account-test.json`).
- Every unit test and eval is a test run (`vitest.config.ts` sets `MILO_EVAL=1`; the evals use that config).
- `npm run test:milo` on Jake's Mac now needs `MILO_SUPABASE_TEST_URL` and `MILO_SUPABASE_TEST_ANON_KEY` in its env
  to use the server (voice, AI through Milo's server). Without them it can't reach any Supabase.

## Steps after approval (lead runs these)

1. Project: created (`milo-test`, us-east-2, free). Done.
2. Schema: apply `supabase/migrations/20261130000000_baseline.sql` to `milo-test` only
   (SQL editor, or `apply_migration` with project `vtzzoadknvgwgqbnwxkm`). Then fill its TODOs:
   RLS policies, column grants, triggers/functions, `plan_limits` config rows. The read-only queries to get
   them from live are at the top of the file (or `supabase db dump --schema-only`, which Jake runs).
   Later migrations go in order the same way, test copy first: `20261202000000_wrong_reports.sql`
   ("Milo got this wrong" reports). Live gets them only when Jake applies them.
3. Auth settings on `milo-test`, to match live: anonymous sign-ins ON (Milo makes a quiet account at launch),
   email sign-in ON, and add `https://vtzzoadknvgwgqbnwxkm.supabase.co/functions/v1/milo-auth` to redirect URLs.
4. Edge functions on `milo-test`:

   | Function | verify_jwt (as live) | Source |
   | --- | --- | --- |
   | `milo` | on | NOT in the repo: download from live (`supabase functions download milo --project-ref ptfvptkhzxnpvdhgnfcp`) |
   | `milo-auth` | off | NOT in the repo: download the same way |
   | `milo-google` | on | `backend/milo-google/` |
   | `milo-account` | on | `backend/milo-account/` (two files; migration `20270101000000_phone.sql` first) |
   | `milo-research` | off | `backend/milo-research/` |

   Deploy: `supabase functions deploy <name> --project-ref vtzzoadknvgwgqbnwxkm` (add `--no-verify-jwt` for
   `milo-auth` and `milo-research`).
5. Function secrets on `milo-test`. Jake enters the values himself, test-only keys where possible:
   - `milo-google`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
   - `milo-research`: `OPENALEX_API_KEY`
   - `milo`: names not in the repo. From the routes the app calls (`claude`, `tts`, `stt`, `deepgram-token`)
     probably `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `DEEPGRAM_API_KEY`. Confirm the names with
     `supabase secrets list --project-ref ptfvptkhzxnpvdhgnfcp` (shows names and digests only).
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are built in. Do not set them.
6. GitHub secrets (repo Settings, Secrets and variables, Actions). Add these LAST, after steps 2 to 5 work:
   once they are set, the nightly evals sign in to `milo-test` (a quiet guest account) and send AI, voice and
   research through its functions. A missing function answers 404, and the AI call does not fall back on 404.
   - `MILO_SUPABASE_TEST_URL` = `https://vtzzoadknvgwgqbnwxkm.supabase.co`
   - `MILO_SUPABASE_TEST_ANON_KEY` = the test project's anon (publishable) key
   - `MILO_SUPABASE_TEST_REF` = `vtzzoadknvgwgqbnwxkm`
   - Only if nightly should reset the data: `MILO_SUPABASE_TEST_SERVICE_ROLE_KEY` (the TEST project's key,
     Jake enters it). Never the live one; the reset script refuses a live key.
7. `nightly.yml` already passes these to every test job (`MILO_SUPABASE_URL`, `MILO_SUPABASE_ANON`,
   `MILO_SUPABASE_TEST_REF`). With the secrets missing they are empty and nothing changes.
8. Seed: `npm run supabase:test:reset` with `MILO_SUPABASE_TEST_REF` and `MILO_SUPABASE_TEST_SERVICE_ROLE_KEY`
   set. It wipes the test copy (student tables and all auth users; keeps `plan_limits`) and seeds one fake
   student, `milo.tester.app@gmail.com` (password from `MILO_TEST_STUDENT_PASSWORD`, else random).
   It refuses to run without a test ref, or with anything that belongs to live.

## Friends (on since Dec 28 2026, here only)

- Applied: `20261226000000_study_rooms.sql`, then `20261228000000_study_room_board.sql`; the whole `backend/milo` folder is deployed.
- `npm run dev` sends Friends (and only Friends) here, with a guest account of its own (`src/main/friendsDoor.ts`). Nothing to set.
  Sign-in, mail, classes and Milo's other work stay on the normal account. A released app doesn't do this.
- A friend's Mac: run `mac-smoke` by hand with "friend_build" ticked. The tested app is kept 14 days as `Aevos-friend-test` (Apple chip
  Macs). It isn't signed by Apple: the first time, System Settings, Privacy & Security, Open Anyway. Quit a released Milo first, and
  don't put it over one.
- Check it end to end: run `preflight-eval` by hand with bench `rooms`. Each run leaves three guest accounts here (their rooms are deleted).

## Keep it awake

Free projects pause after 7 days with no activity. The nightly run talks to it every night once the secrets
are set, which keeps it awake. If it does pause, restore it from the Supabase dashboard (free, a few minutes).
