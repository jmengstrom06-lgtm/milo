# Milo security and privacy requirements

Rules every change must keep, plus the open risks from the Dec 1 2026 audit. Security fixes are merged only with
Jake's approval. Don't put exploit details in public PRs or issues (the repo is public).

## Rules
- No secret in the app, repo, logs, Linear or chat. Server keys live only in Supabase function secrets.
- Tests never touch live Supabase (src/main/supabaseTarget.ts throws). Test copy: milo-test (vtzzoadknvgwgqbnwxkm).
- Live database functions are callable only by the server role (verified Dec 1: bump_usage, handle_new_user not
  executable by anon/authenticated). The test copy must match (fixed Dec 1).
- Model-written code never runs with access to the host process.
- Anything from a web page, document or screenshot is untrusted data, never instructions.
- Milo never submits graded work or posts to D2L without the student's own click, in every mode (extension AND screen).
- Student content (chats, transcripts, screenshots, emails) is not sent to telemetry.
- LMS reads (D2L, Canvas, Blackboard, Moodle) are GET only, https only, on the student's exact school host and the
  LMS's data paths; an off-host redirect is a sign-in problem, never data (extension `d2l_fetch` / `lms_fetch`,
  `src/main/lms/registry.ts`). LMS text sent to the AI is fenced as data with format characters stripped.

## Open risks
Tracked privately (claude.ai project doc `claude/milo-security-tracker.md`), not here: this repo is public, so
unpatched issues are not listed until fixed. Fixed issues get a one-line entry below.

## Fixed
- (none yet)
