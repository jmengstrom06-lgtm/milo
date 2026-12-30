# Milo backend functions (Supabase Edge Functions, project ptfvptkhzxnpvdhgnfcp)

Copies of what's deployed, so changes are reviewed like the app.

- `milo-google/` – Google sign-in on the server. The Google client SECRET lives only in Supabase secrets
  (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`); the app gets the public client ID from `/config` and trades
  codes / refreshes tokens through `/token` and `/refresh`. Signed-in Milo users only.
- `milo/` – the AI door (Claude, voice, transcription, usage limits). Copied from live on Nov 30 2026.
  Plus `report`, `reports`, `report-delete` ("Milo got this wrong", table `wrong_reports`, NOT deployed yet: needs
  the migration first). Deploy the whole folder: `reportCore.ts` is a copy of `src/main/reportCore.ts` (a test checks).
  **Monthly limit** (`spendCore.ts`, migration `20261230000000_spend_limits.sql`): run the migration FIRST, then deploy the
  whole folder. Without the migration every AI call is refused. To undo: deploy the old folder first, then the drop
  statements at the top of the migration. More room for one account (Jake, heavy testing): a row in `spend_overrides`.
  Guests: $0.50 a month each, and $50 a month for all of them together (`spend_pools`; raise `limit_micros` there).
  Voice prices in `spendCore.ts` (`VOICE`) are estimates: check them against the first bill.
  Still open: what goes to Deepgram straight from the Mac (`deepgram-token`) has only the daily count of passes; an email account
  that is deleted, or a second email, starts a new month.
- `milo-auth/` – email sign-in hand-off. Copied from live on Nov 30 2026.
- `milo-account/` – "Delete my account" (JWT on). Migration `20270101000000_phone.sql` first, then deploy the folder (two files). The
  steps and their order are in `accountCore.ts` (tests/accountDelete.test.ts).

The test copy ("milo-test", ref vtzzoadknvgwgqbnwxkm) runs these same functions. See `docs/supabase-test-copy.md`.
