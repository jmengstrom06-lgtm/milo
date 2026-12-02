-- Row-level security and limits of public.wrong_reports (migration 20261202000000_wrong_reports.sql).
-- Runs on a throwaway Postgres after supabase-shim.sql and the migration (tests/wrongReportsSql.test.ts).
-- Every check raises on failure; the last line prints the pass marker the unit test looks for.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create schema t;
grant usage on schema t to anon, authenticated, service_role;

-- t.fails(sql, pattern): the statement must raise an error whose message matches pattern.
create function t.fails(q text, pattern text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlerrm !~* pattern then
      raise exception 'expected error like "%" from [%], got "%"', pattern, q, sqlerrm;
    end if;
    return;
  end;
  raise exception 'expected an error like "%" but this worked: %', pattern, q;
end $$;
-- t.rows(sql): how many rows a statement touched (as the current role, RLS applies).
create function t.rows(q text) returns integer language plpgsql as $$
declare n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;
create function t.eq(got bigint, want bigint, what text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception '%: got %, wanted %', what, got, want; end if;
end $$;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- three fake students
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.invalid');

-- helper: act as a signed-in student (what PostgREST does with a student's token)
create function t.as_student(id text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, false);
end $$;
grant execute on function t.as_student(text) to anon, authenticated, service_role;

-- ---- RLS on, policies present ------------------------------------------------------------------------------------
select t.eq((select count(*) from pg_class where relname = 'wrong_reports' and relrowsecurity), 1, 'row-level security is on');
select t.eq((select count(*) from pg_policies where tablename = 'wrong_reports' and cmd = 'UPDATE'), 0, 'no update policy');

-- ---- student A adds and reads their own -------------------------------------------------------------------------
set role authenticated;
select t.as_student('00000000-0000-0000-0000-00000000000a');
insert into public.wrong_reports (student_text, milo_text, correction, app_version, feature, fingerprint)
  values ('whats my grade in stats', 'You have a 72%.', 'It is 86.4%', '0.2.140', 'classes', '0123456789abcdef');
select t.eq((select count(*) from public.wrong_reports), 1, 'A sees their report');
select t.eq((select count(*) from public.wrong_reports where user_id = '00000000-0000-0000-0000-00000000000a' and status = 'new'), 1, 'user_id comes from the token, status new');

-- A can't write someone else's id, a status, or update anything
select t.fails($q$insert into public.wrong_reports (user_id, student_text, milo_text) values ('00000000-0000-0000-0000-00000000000b', 'x', 'y')$q$, 'permission denied');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text, status) values ('x', 'y', 'fixed')$q$, 'permission denied');
select t.fails($q$update public.wrong_reports set correction = 'changed'$q$, 'permission denied');

-- size limits hold in the table too
select t.fails(format('insert into public.wrong_reports (student_text, milo_text) values (%L, %L)', repeat('a', 2001), 'y'), 'check constraint');
select t.fails(format('insert into public.wrong_reports (student_text, milo_text) values (%L, %L)', 'x', repeat('b', 4001)), 'check constraint');
select t.fails(format('insert into public.wrong_reports (student_text, milo_text, correction) values (%L, %L, %L)', 'x', 'y', repeat('c', 301)), 'check constraint');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('', 'y')$q$, 'check constraint');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text, fingerprint) values ('x', 'y', 'not-hex')$q$, 'check constraint');

-- ---- student B: can't see, change or delete A's ----------------------------------------------------------------
select t.as_student('00000000-0000-0000-0000-00000000000b');
select t.eq((select count(*) from public.wrong_reports), 0, 'B sees none of A''s reports');
insert into public.wrong_reports (student_text, milo_text, feature) values ('due tomorrow?', 'Nothing is due.', 'classes');
select t.eq((select count(*) from public.wrong_reports), 1, 'B sees only their own');
select t.eq(t.rows($q$delete from public.wrong_reports where user_id = '00000000-0000-0000-0000-00000000000a'$q$), 0, 'B deletes none of A''s');

-- ---- A deletes their own ----------------------------------------------------------------------------------------
select t.as_student('00000000-0000-0000-0000-00000000000a');
select t.eq(t.rows($q$delete from public.wrong_reports$q$), 1, 'A deletes their own (only)');
select t.eq((select count(*) from public.wrong_reports), 0, 'A has none left');
insert into public.wrong_reports (student_text, milo_text) values ('again', 'reply');

-- ---- signed out (anon): nothing at all --------------------------------------------------------------------------
reset role;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select t.fails($q$select count(*) from public.wrong_reports$q$, 'permission denied');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('x', 'y')$q$, 'permission denied');
select t.fails($q$delete from public.wrong_reports$q$, 'permission denied');

-- ---- a signed-in role with no user id can't add a row ------------------------------------------------------------
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', false);
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('x', 'y')$q$, 'null value|row-level security');

-- ---- rate limit: student C gets 5 in 10 minutes, the 6th is refused ------------------------------------------------
select t.as_student('00000000-0000-0000-0000-00000000000c');
insert into public.wrong_reports (student_text, milo_text) select 'q' || g, 'r' || g from generate_series(1, 5) g;
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('six', 'six')$q$, 'rate_limited');
select t.eq((select count(*) from public.wrong_reports), 5, 'C kept exactly 5');

-- deleting reports does not reset the limit (it counts an append-only log the student can't touch)
select t.eq(t.rows($q$delete from public.wrong_reports$q$), 5, 'C deletes their 5');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('after delete', 'still limited')$q$, 'rate_limited');
select t.eq((select count(*) from public.wrong_report_times()), 5, 'C''s own times still count the deleted ones');

-- the log is off limits to students (and the times function shows only your own)
select t.fails($q$select count(*) from public.wrong_report_log$q$, 'permission denied');
select t.fails($q$insert into public.wrong_report_log (user_id) values ('00000000-0000-0000-0000-00000000000c')$q$, 'permission denied');
select t.fails($q$delete from public.wrong_report_log$q$, 'permission denied');
select t.fails($q$update public.wrong_report_log set created_at = now() - interval '2 days'$q$, 'permission denied');
select t.as_student('00000000-0000-0000-0000-00000000000b');
select t.eq((select count(*) from public.wrong_report_times()), 1, 'B sees only their own times');

-- older entries count toward the day (30) but not the burst (5 in 10 minutes)
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
update public.wrong_report_log set created_at = now() - interval '1 hour' where user_id = '00000000-0000-0000-0000-00000000000c';
insert into public.wrong_report_log (user_id, created_at)
  select '00000000-0000-0000-0000-00000000000c', now() - interval '2 hours' from generate_series(1, 24) g;
set role authenticated;
select t.as_student('00000000-0000-0000-0000-00000000000c');
insert into public.wrong_reports (student_text, milo_text) values ('thirtieth', 'ok');
select t.fails($q$insert into public.wrong_reports (student_text, milo_text) values ('thirty-first', 'no')$q$, 'rate_limited');
select t.eq((select count(*) from public.wrong_reports), 1, 'C has 1 report (5 deleted, 1 refused after them, the 30th kept)');

-- entries older than a day stop counting and are cleared from the log
reset role;
insert into public.wrong_report_log (user_id, created_at) values ('00000000-0000-0000-0000-00000000000b', now() - interval '25 hours');
set role authenticated;
select t.as_student('00000000-0000-0000-0000-00000000000b');
insert into public.wrong_reports (student_text, milo_text) values ('b again', 'ok');
reset role;
select t.eq((select count(*) from public.wrong_report_log where user_id = '00000000-0000-0000-0000-00000000000b' and created_at < now() - interval '24 hours'), 0, 'old log entries cleared');

-- signed out: no times either
set role anon;
select t.fails($q$select * from public.wrong_report_times()$q$, 'permission denied');

-- ---- service role (Milo's team, the converter on the test copy) reads everyone's -----------------------------------
reset role;
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select t.eq((select count(*) from public.wrong_reports), 4, 'service role sees all reports (A 1, B 2, C 1)');
select t.eq(t.rows($q$update public.wrong_reports set status = 'drafted' where student_text = 'again'$q$), 1, 'service role can mark a report drafted');

-- ---- a deleted account takes its reports with it -----------------------------------------------------------------
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
select t.eq((select count(*) from public.wrong_reports where user_id = '00000000-0000-0000-0000-00000000000b'), 0, 'reports deleted with the account');
select t.eq((select count(*) from public.wrong_report_log where user_id = '00000000-0000-0000-0000-00000000000b'), 0, 'log entries deleted with the account');

select 'ALL WRONG_REPORTS SQL TESTS PASSED' as result;
