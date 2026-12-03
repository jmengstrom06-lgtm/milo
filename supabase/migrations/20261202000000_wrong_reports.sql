-- "Milo got this wrong": one row per report a student chose to send (after a one-time consent in the app).
-- Holds only the flagged exchange: the student's message, Milo's reply, an optional one-line correction, the app
-- version, which feature answered, and two times. The app masks emails, phone numbers and IDs before sending;
-- the milo function masks again. Never screenshots, files, D2L data, grades, emails or names.
--
-- Students: add, read and delete ONLY their own rows (no update). The service role (Milo's team, the nightly
-- report-to-test converter run on the TEST copy) reads all rows; it bypasses row-level security.
--
-- NEW migration (not on live yet). Apply to the TEST copy first ("milo-test", vtzzoadknvgwgqbnwxkm). Applying it to
-- live (ptfvptkhzxnpvdhgnfcp) is Jake's call (schema change = high risk, docs/engineering/MILO_AUTOMATION_RUNBOOK.md).
-- Tested by supabase/tests/wrong_reports.test.sql (tests/wrongReportsSql.test.ts runs it on a throwaway Postgres).

create table public.wrong_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  student_text text not null check (char_length(student_text) between 1 and 2000),
  milo_text text not null check (char_length(milo_text) between 1 and 4000),
  correction text check (correction is null or char_length(correction) between 1 and 300),
  app_version text not null default 'unknown' check (char_length(app_version) between 1 and 40),
  feature text not null default 'unknown' check (char_length(feature) between 1 and 40),
  asked_at timestamptz,
  answered_at timestamptz,
  fingerprint text check (fingerprint is null or fingerprint ~ '^[0-9a-f]{16}$'),
  redactions integer not null default 0 check (redactions between 0 and 1000),
  -- review state, set by Milo's team only (students have no update rights at all)
  status text not null default 'new' check (status in ('new', 'drafted', 'fixed', 'dismissed'))
);
comment on table public.wrong_reports is 'Milo got this wrong: student-flagged exchanges (masked). Own rows only; service role reads all.';

create index wrong_reports_user_idx on public.wrong_reports using btree (user_id, created_at desc);
create index wrong_reports_new_idx on public.wrong_reports using btree (status, created_at) where status = 'new';

alter table public.wrong_reports enable row level security;

create policy "wrong reports: read own" on public.wrong_reports for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "wrong reports: add own" on public.wrong_reports for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'new');
create policy "wrong reports: delete own" on public.wrong_reports for delete to authenticated
  using ((select auth.uid()) = user_id);
-- No update policy: a student can't edit a report (delete and send again instead).

-- Grants: nothing for anon. Students may only write the report's own fields (never user_id, status, id, times
-- of the row); user_id comes from their token by default and the policy checks it.
revoke all on public.wrong_reports from anon, authenticated;
grant select, delete on public.wrong_reports to authenticated;
grant insert (student_text, milo_text, correction, app_version, feature, asked_at, answered_at, fingerprint, redactions)
  on public.wrong_reports to authenticated;
grant all on public.wrong_reports to service_role;

-- Rate limit in the database too (the milo function checks first; this stops direct API calls):
-- at most 5 reports in 10 minutes and 30 in 24 hours per student. Same numbers as REPORT_RATE in
-- src/main/reportCore.ts. The service role is not limited.
-- Counted in an append-only log, not in wrong_reports, so deleting reports does not reset the limit. Students have
-- no access to the log at all (RLS on, no policies, no grants); only this trigger (security definer) writes it,
-- and it keeps just the last 24 hours per student.
create table public.wrong_report_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index wrong_report_log_user_idx on public.wrong_report_log using btree (user_id, created_at desc);
alter table public.wrong_report_log enable row level security;
revoke all on public.wrong_report_log from anon, authenticated;
grant all on public.wrong_report_log to service_role;

create or replace function public.wrong_reports_rate_limit()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  n_burst integer;
  n_day integer;
begin
  -- (current_user is this function's owner here, so ask the request's role instead)
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('wrong_reports:' || new.user_id::text));
  delete from public.wrong_report_log l where l.user_id = new.user_id and l.created_at <= now() - interval '24 hours';
  select count(*) filter (where l.created_at > now() - interval '10 minutes'), count(*)
    into n_burst, n_day
    from public.wrong_report_log l
    where l.user_id = new.user_id;
  if n_burst >= 5 or n_day >= 30 then
    raise exception 'rate_limited: too many reports, try again later' using errcode = 'P0001';
  end if;
  insert into public.wrong_report_log (user_id) values (new.user_id);
  return new;
end $function$;

revoke all on function public.wrong_reports_rate_limit() from public, anon, authenticated;

create trigger wrong_reports_rate_limit before insert on public.wrong_reports
  for each row execute function public.wrong_reports_rate_limit();

-- The signed-in student's own report times in the last 24 hours (deleted reports included), so the milo function
-- can say how long to wait. Nobody else's.
create or replace function public.wrong_report_times()
 returns setof timestamptz
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select l.created_at from public.wrong_report_log l
  where l.user_id = auth.uid() and l.created_at > now() - interval '24 hours'
  order by l.created_at desc
$function$;

revoke all on function public.wrong_report_times() from public, anon;
grant execute on function public.wrong_report_times() to authenticated, service_role;
