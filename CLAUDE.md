# Milo: working rules

- Milo is a Mac Electron app (main process in `src/main`, React UI in `src/renderer`), with Supabase functions
  in `backend/`. Pilot school: TCU (D2L Brightspace).
- **Prove it before calling it done:** follow `VERIFY.md` for every change. Merge only when CI is green.
- Never put a secret (API keys, the Google client secret) in the app or the repo. Secrets live only in
  Supabase function secrets, entered by Jake.
- Milo never submits graded work or posts to D2L without the student's own click.
- Never invent anything personal about the student; leave a highlighted spot for them instead.
- Keep messages to Jake short, simple, no em dashes.
