-- The three plans, whole jobs, and a failed job that costs the student nothing (docs/jobs-and-budgets.md; approved by Jake, Dec 31 2026).
-- Money is whole micro-dollars (1,000,000 = $1), months are Chicago months, only the milo function (service role) runs any of this.
--
-- TWO BOOKS, per student and month (spend_months). USED is spent_micros: what counts toward their 100%. It goes down when a failed job
-- is given back. GIVEN BACK is back_own + back_fund. What we were really BILLED is spent_micros + every_spent + back_own + back_fund: giving
-- back only moves money between the two, so it never makes that smaller.
-- So one student can never cost more in a month than their plan + its everyday lane + cover_micros ($0.50) + fund_micros ($2), except
-- for what a call can cost above the most it could (spend_settle counts that in full; the hold is made on the high side).
--
-- ORDER: 20270102000000_everyday.sql first (this one stops at once without it), then this one, then deploy milo. The milo function from
-- before works on with this: it opens no jobs. Run the file in one piece.
--
-- To give no job back, nothing else changes:   update public.spend_limits set cover_micros = 0, fund_micros = 0;
-- No brake on a day outside jobs:              update public.spend_limits set loose_day_micros = 0;
-- More in the company fund, one month only:    update public.spend_fund set floor_micros = 50000000 where month = '2027-02-01';
--
-- To undo: first deploy the milo function from before, then (what failed jobs gave back stays given back):
--   drop view public.spend_by_month, public.spend_by_student, public.spend_by_job, public.spend_by_fund;
--   drop function public.spend_job_open(uuid, uuid, text, integer, bigint, bigint, bigint); drop function public.spend_job_end(uuid, uuid, text);
--   drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text, uuid);
--   drop function public.spend_give(uuid, uuid, date[]); drop function public.spend_job_gives(uuid); drop function public.spend_merge(uuid, date, text);
--   drop function public.spend_fund_lock(date[]); drop function public.spend_fund_left(date);
--   drop index public.spend_calls_job, public.spend_calls_loose;
--   alter table public.spend_calls drop column job, drop column back_own, drop column back_fund;
--   alter table public.spend_months drop column back_own, drop column back_fund, drop column closing_until;
--   alter table public.spend_left drop column back_own, drop column back_fund;
--   alter table public.spend_limits drop column cover_micros, drop column fund_micros, drop column loose_day_micros;
--   drop table public.spend_jobs, public.spend_fund;
--   update public.spend_limits set monthly_micros = 6000000, every_micros = 2500000, every_day_micros = 300000 where plan in ('beta', 'pro');
--   delete from public.plan_limits where kind = 'job';
--   update public.plan_limits set daily_limit = 1000 where plan = 'pro' and kind = 'deepgram_token';
--   update public.plan_limits set daily_limit = case kind when 'claude' then 400 when 'stt' then 600 when 'tts_chars' then 40000 else daily_limit end where plan = 'beta';
--   (then run spend_look, spend_sweep, spend_hold, spend_settle, spend_keep, spend_take, the last "revoke all on function" and "grant execute",
--   and everything under "For Jake" from 20270102000000_everyday.sql again, the functions as "create or replace function")
--   (Leave the go and max rows while a student has one of those plans: without them every one of their calls is refused.)

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'spend_months' and column_name = 'every_spent') then raise exception 'run 20270102000000_everyday.sql first'; end if;
end $$;

-- ================= A. The plans =================
-- everyday, a day: a fifth of its month. About 150 to 300 small questions, more than a heavy study day asks, and one odd day leaves four
-- fifths of the month. cover, fund: what failed jobs may give back a month: ours first, then the company fund.
alter table public.spend_limits add column cover_micros bigint not null default 500000 check (cover_micros >= 0),
  add column fund_micros bigint not null default 2000000 check (fund_micros >= 0),
  add column loose_day_micros bigint check (loose_day_micros >= 0); -- (empty or 0: off)
insert into public.spend_limits (plan, monthly_micros, every_micros, every_day_micros) values
  ('go', 3000000, 750000, 150000), ('pro', 9000000, 1000000, 200000), ('beta', 9000000, 1000000, 200000), ('max', 17000000, 1500000, 300000)
  on conflict (plan) do update set monthly_micros = excluded.monthly_micros, every_micros = excluded.every_micros, every_day_micros = excluded.every_day_micros;
update public.spend_limits set cover_micros = 0, fund_micros = 0 where plan = 'guest'; -- (a guest account is free to make)
-- loose_day: what the big model's calls outside a job may cost in one day (a day as everywhere: current_date). A job has its own stop; a loop
-- outside one would have the whole month in a few hours. A third of the month: a hard day of work goes through, and two thirds are safe.
-- Someone with a limit of their own (spend_overrides): a third of that, never under $0.50.
update public.spend_limits set loose_day_micros = greatest(500000, monthly_micros / 3) where plan in ('go', 'pro', 'beta', 'max');

-- The daily counts. A kind without a row for a plan means "none, ever" (bump_usage), so each plan needs every kind.
-- claude: calls outside the everyday lane. The money of the month is the real limit; this one only stops a loop of tiny calls that the
--   money would let run for days. A call of a real job costs about half a cent, a very small one a tenth of a cent: a $1.50 day is 300 to
--   1,500 of them. Calls inside a job are counted and never stopped by it: a job has a stop of its own.
-- job: big jobs opened in a day.   deepgram_token: 10 hours of talking to him, the same for every plan.
insert into public.plan_limits (plan, kind, daily_limit)
  select y.p, x.k, y.n from (values ('claude', 800, 1500, 2500), ('everyday', 400, 400, 400), ('job', 60, 100, 200), ('lecture', 200, 200, 200),
    ('deepgram_token', 60, 60, 60), ('stt', 600, 2000, 2000), ('tts_chars', 40000, 150000, 150000)) as x (k, go, pro, max)
  cross join lateral (values ('go', x.go), ('pro', x.pro), ('beta', x.pro), ('max', x.max)) as y (p, n)
  on conflict (plan, kind) do update set daily_limit = excluded.daily_limit;
insert into public.plan_limits (plan, kind, daily_limit) values ('guest', 'job', 20), ('dev', 'job', 2000) on conflict (plan, kind) do update set daily_limit = excluded.daily_limit;

-- ================= B. Jobs =================
-- One row per big job. Never what it was about. What it cost is not kept here: it is the sum of its calls, so the two can't drift apart.
-- The app makes the id, so it is only unique for one student: nobody can take, find or touch another one's.
create table public.spend_jobs (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  kind text not null check (char_length(kind) between 1 and 40),
  size integer,
  usual_micros bigint not null check (usual_micros >= 0), -- what we thought it would cost
  room_micros bigint not null check (room_micros > 0), -- what must be free for it to start, and is kept for it: enough for nearly every one of its size
  stop_micros bigint not null check (stop_micros >= room_micros), -- far above any normal one: what costs this much is a loop
  opened_at timestamptz not null default now(),
  last_at timestamptz not null default now(), -- its last call. 20 minutes later it keeps no room any more
  ended_at timestamptz,
  status text not null default 'open' check (status in ('open', 'done', 'stopped', 'failed')),
  cover boolean not null default false, -- failed, and what it cost is given back, also for calls that end after it
  primary key (user_id, id)
);
create index spend_jobs_open on public.spend_jobs (user_id, last_at) where status = 'open';
create index spend_jobs_failed on public.spend_jobs (user_id, ended_at) where status = 'failed';
-- (no foreign key: both go with the account, and the order of that is the database's)
alter table public.spend_calls add column job uuid,
  add column back_own bigint not null default 0 check (back_own >= 0), add column back_fund bigint not null default 0 check (back_fund >= 0);
create index spend_calls_loose on public.spend_calls (user_id, at) where bucket = 'month' and feature = 'claude' and job is null;
create index spend_calls_job on public.spend_calls (user_id, job) where job is not null;
alter table public.spend_months add column back_own bigint not null default 0 check (back_own >= 0), add column back_fund bigint not null default 0 check (back_fund >= 0),
  add column closing_until timestamptz; -- (the account is being deleted: see spend_keep)
alter table public.spend_left add column back_own bigint not null default 0 check (back_own >= 0), add column back_fund bigint not null default 0 check (back_fund >= 0);
-- The company's part, all students together: $25 a month, or $0.25 for each one who pays, once that is more.
create table public.spend_fund (
  month date primary key,
  spent_micros bigint not null default 0 check (spent_micros >= 0),
  floor_micros bigint not null default 25000000 check (floor_micros >= 0),
  each_micros bigint not null default 250000 check (each_micros >= 0)
);
alter table public.spend_jobs enable row level security;
alter table public.spend_fund enable row level security;
revoke all on public.spend_jobs, public.spend_fund from public, anon, authenticated;
grant all on public.spend_jobs, public.spend_fund to service_role;

-- LOCKS, in one order everywhere, so nothing ever waits in a circle: the student's months (oldest first), the guests' pool, the fund, jobs, calls.

create function public.spend_fund_lock(p_months date[]) returns void
language plpgsql security definer set search_path to '' as $$
begin
  insert into public.spend_fund (month) select m from unnest(p_months) m order by m on conflict do nothing;
  perform 1 from public.spend_fund where month = any (p_months) order by month for update;
end $$;
create function public.spend_fund_left(p_month date) returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce((select greatest(0, greatest(f.floor_micros, f.each_micros * (select count(*) from public.profiles p where p.plan in ('go', 'pro', 'max'))) - f.spent_micros) from public.spend_fund f where f.month = p_month), 0)
$$;

-- As before, and: reserved, the room that open jobs still keep (their room less what their calls cost and hold; only in the month that
-- runs now), and the student's cover. A job keeps it for 20 minutes after its last call, and for a day at most.
create or replace function public.spend_look(p_user uuid, p_month date) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when l.lim is null then null else jsonb_build_object(
    'percent', case when l.lim = 0 then 100 else least(100, coalesce(m.spent_micros, 0) * 100 / l.lim) end,
    'resets', to_char(p_month + interval '1 month', 'YYYY-MM-DD'), 'guest', l.guest,
    'limit', l.lim, 'spent', coalesce(m.spent_micros, 0), 'held', coalesce(m.held_micros, 0), 'reserved', r.micros,
    'every', case when l.every < 6000 or l.every_day < 6000 then 'none' when coalesce(m.every_spent, 0) + 6000 > l.every then 'out'
      when d.spent + 6000 > l.every_day or l.used >= l.most then 'day' else 'on' end,
    'every_limit', l.every, 'every_spent', coalesce(m.every_spent, 0), 'every_held', coalesce(m.every_held, 0),
    'day_limit', l.every_day, 'day_spent', d.spent, 'day_held', d.held,
    'cover_left', greatest(0, l.cover - coalesce(m.back_own, 0)), 'fund_left', greatest(0, l.fund - coalesce(m.back_fund, 0))) end
  from (select g.guest, coalesce(o.monthly_micros, s.monthly_micros) as lim,
      case when g.guest then 0 else coalesce(o.every_micros, s.every_micros, 0) end as every, coalesce(s.every_day_micros, 0) as every_day,
      case when g.guest then 0 else coalesce(s.cover_micros, 0) end as cover, case when g.guest then 0 else coalesce(s.fund_micros, 0) end as fund,
      coalesce((select x.daily_limit from public.plan_limits x where x.plan = p.plan and x.kind = 'everyday'), 0) as most,
      coalesce((select u.amount from public.usage u where u.user_id = p_user and u.day = current_date and u.kind = 'everyday'), 0) as used
    from (select public.is_guest(p_user) as guest) g
    left join public.profiles p on p.id = p_user
    left join public.spend_limits s on s.plan = case when g.guest then 'guest' else p.plan end
    left join public.spend_overrides o on o.user_id = p_user) l
  cross join (select coalesce(sum(c.cost_micros) filter (where c.status <> 'held'), 0)::bigint as spent, coalesce(sum(c.held_micros) filter (where c.status = 'held'), 0)::bigint as held
    from public.spend_calls c where c.user_id = p_user and c.bucket = 'every' and c.at >= current_date) d
  cross join (select coalesce(sum(greatest(0, j.room_micros - (select coalesce(sum(coalesce(c.cost_micros, c.held_micros)), 0) from public.spend_calls c where c.user_id = p_user and c.job = j.id))), 0)::bigint as micros
    from public.spend_jobs j where j.user_id = p_user and j.status = 'open' and j.last_at > now() - interval '20 minutes' and j.opened_at > now() - interval '1 day'
      and p_month = date_trunc('month', now() at time zone 'America/Chicago')::date) r
  left join public.spend_months m on m.user_id = p_user and m.month = p_month
$$;

-- Gives back what the calls of a failed job cost, as far as the cover goes: the student's own first, then the fund. With too little left
-- it gives that much (a part is better for the student than nothing, and the caps hold all the same). Each call stays in its own month's
-- books. Can be run any number of times: a call never gets more back than it cost. The caller holds the student's p_months, and only
-- those are touched. A call made as a guest was paid by the guests' pool: never.
create function public.spend_give(p_user uuid, p_job uuid, p_months date[]) returns void
language plpgsql security definer set search_path to '' as $$
declare c record; look jsonb; a bigint; b bigint;
begin
  perform public.spend_fund_lock(p_months);
  if not exists (select 1 from public.spend_jobs where user_id = p_user and id = p_job and cover) then return; end if;
  for c in select id, month, cost_micros - back_own - back_fund as need from public.spend_calls
    where user_id = p_user and job = p_job and month = any (p_months) and status in ('done', 'cut', 'expired') and own and not pool and bucket = 'month' and cost_micros > back_own + back_fund
    order by month, at, id for update
  loop
    look := public.spend_look(p_user, c.month);
    a := least(c.need, (look ->> 'cover_left')::bigint);
    b := least(c.need - a, (look ->> 'fund_left')::bigint, public.spend_fund_left(c.month));
    continue when a + b <= 0;
    update public.spend_months set spent_micros = greatest(0, spent_micros - a - b), back_own = back_own + a, back_fund = back_fund + b where user_id = p_user and month = c.month;
    if b > 0 then update public.spend_fund set spent_micros = spent_micros + b where month = c.month; end if;
    update public.spend_calls set back_own = back_own + a, back_fund = back_fund + b where id = c.id;
  end loop;
end $$;

-- As before, and a call of a failed job that nobody came back for is given back too.
create or replace function public.spend_sweep(p_user uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare mons date[]; jobs uuid[]; j uuid;
begin
  if not exists (select 1 from public.spend_calls where user_id = p_user and status = 'held' and at < now() - interval '15 minutes') then return; end if;
  perform 1 from public.spend_months where user_id = p_user order by month for update;
  perform 1 from public.spend_pools where month in (select month from public.spend_calls where user_id = p_user and status = 'held' and pool) order by month for update;
  select array_agg(distinct c.month), array_agg(distinct c.job) into mons, jobs from public.spend_calls c join public.spend_jobs x on x.user_id = c.user_id and x.id = c.job and x.cover
    where c.user_id = p_user and c.status = 'held' and c.at < now() - interval '15 minutes';
  if jobs is not null then perform public.spend_fund_lock(mons); end if;
  with old as (
    update public.spend_calls set status = 'expired', cost_micros = least(held_micros, coalesce(running_micros, held_micros))
    where user_id = p_user and status = 'held' and at < now() - interval '15 minutes'
    returning month, held_micros, cost_micros, pool, own and bucket = 'month' as own, bucket = 'every' as every
  ), sums as (select month, coalesce(sum(held_micros) filter (where own), 0)::bigint as h, coalesce(sum(cost_micros) filter (where own), 0)::bigint as c, coalesce(sum(cost_micros) filter (where pool), 0)::bigint as p,
      coalesce(sum(held_micros) filter (where every), 0)::bigint as eh, coalesce(sum(cost_micros) filter (where every), 0)::bigint as ec from old group by month),
  pools as (update public.spend_pools g set spent_micros = g.spent_micros + s.p from sums s where g.month = s.month and s.p > 0)
  update public.spend_months m set held_micros = greatest(0, m.held_micros - s.h), spent_micros = m.spent_micros + s.c,
    every_held = greatest(0, m.every_held - s.eh), every_spent = m.every_spent + s.ec
  from sums s where m.user_id = p_user and m.month = s.month;
  foreach j in array coalesce(jobs, '{}') loop perform public.spend_give(p_user, j, mons); end loop;
end $$;

-- Holds the most one call can cost, and counts it for today. state: as before (20270102000000_everyday.sql), and
--   job_limit      its job cost so much that it can only be a loop
--   closing        the account is being deleted
--   day_limit, why loose   the calls outside jobs cost as much today as they may (loose_day_micros). Everyday questions and jobs go on
--   busy, why job  it fits, but an open job keeps that room until it ends
-- p_job: the call belongs to that job when it is this student's, open, and not older than a day. Else it is a call like any other.
-- The answer says job: true when it does. Such a call
--   is run by the model it asks for: never a smaller one, never the everyday lane, and the daily count doesn't stop it halfway
--   uses the room its job keeps, and past that whatever nobody else keeps. A call alone always runs while its job has cost less than its
--   stop and the month has room; several at once hold no more than the stop together. So a job costs its stop and one call more at the very
--   most, and it only ever ends early in a loop, or when the month is really empty.
drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text);
create function public.spend_hold(p_user uuid, p_feature text, p_model text, p_held bigint, p_small_model text, p_small_held bigint, p_most_open integer, p_kind text, p_amount bigint,
  p_every_held bigint default null, p_every_first boolean default false, p_what text default null, p_job uuid default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
  look jsonb; lim bigint; spent bigint; held bigint; reserved bigint; new_id uuid; guest boolean; own boolean;
  pool_left bigint; pool_held bigint := 0;
  use_model text := p_model; use_held bigint := p_held;
  lane text := 'no'; answer text; pays text := 'month'; kept boolean := false; loose bigint; today bigint; today_held bigint; braked boolean := false;
  j public.spend_jobs; j_spent bigint; j_held bigint; rest bigint; warm boolean;
begin
  if p_held is null or p_held < 0 or p_amount is null or p_amount < 0 or (p_small_model is not null and (p_small_held is null or p_small_held < 0)) or p_every_held < 0 then raise exception 'bad_hold'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user and month = mon for update;
  if exists (select 1 from public.spend_months where user_id = p_user and closing_until > now()) then return public.spend_look(p_user, mon) || jsonb_build_object('state', 'closing'); end if;
  if p_job is not null and p_feature = 'claude' then
    select * into j from public.spend_jobs where user_id = p_user and id = p_job and status = 'open' and opened_at > now() - interval '1 day';
  end if;
  look := public.spend_look(p_user, mon);
  if look is null then raise exception 'no_limit_for_user'; end if;
  lim := (look ->> 'limit')::bigint; spent := (look ->> 'spent')::bigint; held := (look ->> 'held')::bigint; reserved := (look ->> 'reserved')::bigint; guest := (look ->> 'guest')::boolean;
  if guest then
    insert into public.spend_pools (month) values (mon) on conflict do nothing;
    select g.limit_micros - g.spent_micros into pool_left from public.spend_pools g where g.month = mon for update;
    select coalesce(sum(case when c.at < now() - interval '15 minutes' then least(c.held_micros, coalesce(c.running_micros, c.held_micros)) else c.held_micros end), 0)
      into pool_held from public.spend_calls c where c.pool and c.status = 'held' and c.month = mon;
  end if;
  if j.id is not null then -- (looked at again now that it is locked: over midnight on the 1st it can have ended while we waited)
    select * into j from public.spend_jobs where user_id = p_user and id = p_job and status = 'open' for update;
  end if;

  if j.id is not null then
    own := true;
    select coalesce(sum(c.cost_micros), 0), coalesce(sum(c.held_micros) filter (where c.status = 'held'), 0) into j_spent, j_held from public.spend_calls c where c.user_id = p_user and c.job = p_job;
    warm := j.last_at > now() - interval '20 minutes';
    rest := case when warm then greatest(0, j.room_micros - j_spent - j_held) else 0 end; -- (what it keeps, a part of reserved)
    if j_spent >= j.stop_micros then
      answer := 'job_limit';
    elsif spent + p_held > lim or p_held > pool_left then
      answer := 'month_limit';
    elsif (j_held > 0 and j_spent + j_held + p_held > j.stop_micros) or spent + held + p_held > lim or pool_held + p_held > pool_left or (p_held > rest and spent + held + greatest(0, reserved - rest) + p_held > lim)
      or (select count(*) from public.spend_calls c where c.user_id = p_user and c.status = 'held' and c.bucket = 'month') >= p_most_open then
      answer := 'busy';
    end if;
    if answer is not null then
      return look || jsonb_build_object('state', answer, 'job', true) || case when answer = 'month_limit' then jsonb_build_object('why', case when guest then 'guest' else 'month' end) else '{}'::jsonb end;
    end if;
    perform public.bump_usage(p_user, p_kind, p_amount);
    -- one that was quiet for long keeps its room again when that is still there
    if warm or spent + held + reserved + greatest(p_held, j.room_micros - j_spent - j_held) <= lim then
      update public.spend_jobs set last_at = now() where user_id = p_user and id = p_job;
    end if;
  else
    if p_every_held <= 6000 and look ->> 'every' = 'on' then
      lane := case when (look ->> 'every_spent')::bigint + (look ->> 'every_held')::bigint + p_every_held > (look ->> 'every_limit')::bigint
          or (look ->> 'day_spent')::bigint + (look ->> 'day_held')::bigint + p_every_held > (look ->> 'day_limit')::bigint
          or (select count(*) from public.spend_calls c where c.user_id = p_user and c.bucket = 'every' and c.status = 'held') >= 3
          or (select count(*) from public.spend_calls c where c.user_id = p_user and c.bucket = 'every' and c.at > now() - interval '1 minute') >= 20
        then 'busy' else 'ok' end;
    end if;
    if lane = 'ok' and p_every_first then
      pays := 'every';
    else
      own := not (guest and p_feature in ('tts', 'stt'));
      if not own then lim := 9000000000000; spent := 0; held := 0; reserved := 0; end if; -- (only the pool and the day stop it)
      if p_small_model is not null and (spent * 10 >= lim * 9 or spent + p_held > lim or p_held > pool_left) then
        use_model := p_small_model; use_held := p_small_held;
      end if;
      if spent >= lim or spent + use_held > lim or pool_left <= 0 or use_held > pool_left then
        answer := 'month_limit';
      -- 300 minutes at 80 micro-dollars a second (VOICE.lecture in spendCore.ts, a test holds them together)
      elsif p_feature = 'lecture' and use_held + (select coalesce(sum(coalesce(c.cost_micros, c.held_micros)), 0) from public.spend_calls c where c.user_id = p_user and c.month = mon and c.feature = 'lecture') > 1440000 then
        answer := 'lecture_limit';
      elsif spent + held + use_held > lim or pool_held + use_held > pool_left
        or (select count(*) from public.spend_calls c where c.user_id = p_user and c.status = 'held' and c.bucket = 'month') >= p_most_open then
        answer := 'busy';
      elsif spent + held + reserved + use_held > lim then
        answer := 'busy'; kept := true; -- (a job can go on for long: a question that may go to the everyday lane doesn't wait for it)
      elsif p_feature = 'claude' and not guest then
        select case when s.loose_day_micros > 0 then case when o.monthly_micros is null then s.loose_day_micros else greatest(500000, o.monthly_micros / 3) end end into loose
          from public.profiles p join public.spend_limits s on s.plan = p.plan left join public.spend_overrides o on o.user_id = p.id where p.id = p_user;
        if loose is not null then
          select coalesce(sum(c.cost_micros), 0), coalesce(sum(c.held_micros) filter (where c.status = 'held'), 0) into today, today_held
            from public.spend_calls c where c.user_id = p_user and c.at >= current_date and c.bucket = 'month' and c.feature = 'claude' and c.job is null;
          -- (by what the day really cost: a hold is many times that. So a call alone may go over, by what it costs; several at once don't)
          if today >= loose then answer := 'day_limit'; braked := true;
          elsif today_held > 0 and today + today_held + use_held > loose then answer := 'busy'; end if;
        end if;
      end if;
      if answer is null and not public.bump_usage(p_user, p_kind, p_amount) then answer := 'day_limit'; end if;
      if (answer in ('month_limit', 'day_limit') or kept) and lane = 'ok' then
        pays := 'every';
      elsif answer is not null then
        if answer in ('month_limit', 'day_limit') and lane = 'busy' then answer := 'busy'; end if;
        return look || jsonb_build_object('state', answer) || case when kept then jsonb_build_object('why', 'job') when braked and answer = 'day_limit' then jsonb_build_object('why', 'loose') when answer = 'month_limit' then jsonb_build_object('why', case when guest then 'guest' else 'month' end) else '{}'::jsonb end;
      end if;
    end if;
  end if;

  if pays = 'every' then
    if not public.bump_usage(p_user, 'everyday', 1) then return look || jsonb_build_object('state', 'busy'); end if; -- (looked at above: it has room)
    use_model := coalesce(p_small_model, p_model); use_held := p_every_held; own := true; guest := false;
    update public.spend_months set every_held = every_held + use_held where user_id = p_user and month = mon;
  elsif own then
    update public.spend_months set held_micros = held_micros + use_held where user_id = p_user and month = mon;
  end if;
  insert into public.spend_calls (user_id, month, feature, model, pool, own, held_micros, bucket, what, job) values (p_user, mon, p_feature, use_model, guest, own, use_held, pays, p_what, j.id) returning id into new_id;
  return look || jsonb_build_object('state', 'ok', 'id', new_id, 'model', use_model, 'bucket', pays, 'job', j.id is not null);
end $$;

-- As before. A call of a job that failed meanwhile is given back as it ends. One that was given up on (expired), given back, and then
-- turns out to have cost less: the cover gets the difference again, the fund first.
create or replace function public.spend_settle(p_id uuid, p_status text, p_cost bigint, p_in bigint, p_out bigint, p_read bigint, p_write bigint, p_searches bigint) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.spend_calls; who uuid; mon date; add bigint; back bigint; its uuid; covered boolean; a bigint; b bigint;
begin
  if p_cost is null or p_cost < 0 or p_status not in ('done', 'cut', 'released') then raise exception 'bad_settle'; end if;
  select user_id, month, job into who, mon, its from public.spend_calls where id = p_id;
  if who is null then return false; end if;
  perform 1 from public.spend_months where user_id = who and month = mon for update;
  perform 1 from public.spend_pools g where g.month = mon and exists (select 1 from public.spend_calls x where x.id = p_id and x.pool) for update;
  covered := its is not null and exists (select 1 from public.spend_jobs x where x.user_id = who and x.id = its and x.cover); -- (ending a job waits for the month we hold)
  if covered then perform public.spend_fund_lock(array[mon]); end if;
  select * into c from public.spend_calls where id = p_id for update;
  if c.id is null or c.status not in ('held', 'expired') then return false; end if;
  a := greatest(0, c.back_own - p_cost); -- (what was given back too much: the student's part, and the fund's)
  b := c.back_fund - least(c.back_fund, greatest(0, p_cost - c.back_own));
  add := p_cost - case when c.status = 'expired' then c.cost_micros else 0 end + a + b;
  back := case when c.status = 'held' then c.held_micros else 0 end;
  if c.bucket = 'every' then
    update public.spend_months set every_held = greatest(0, every_held - back), every_spent = greatest(0, every_spent + add) where user_id = who and month = mon;
  elsif c.own then
    update public.spend_months set held_micros = greatest(0, held_micros - back), spent_micros = greatest(0, spent_micros + add), back_own = greatest(0, back_own - a), back_fund = greatest(0, back_fund - b) where user_id = who and month = mon;
  end if;
  if b > 0 then update public.spend_fund set spent_micros = greatest(0, spent_micros - b) where month = mon; end if;
  if c.pool then update public.spend_pools set spent_micros = greatest(0, spent_micros + add) where month = mon; end if;
  update public.spend_calls set status = p_status, cost_micros = p_cost, back_own = c.back_own - a, back_fund = c.back_fund - b, in_tokens = p_in, out_tokens = p_out, read_tokens = p_read, write_tokens = p_write, searches = p_searches where id = p_id;
  if covered then perform public.spend_give(who, its, array[mon]); end if;
  return true;
end $$;

-- How many jobs were given back today (or will be: their calls still run).
create function public.spend_job_gives(p_user uuid) returns bigint
language sql stable security definer set search_path to '' as $$
  select count(*) from public.spend_jobs x where x.user_id = p_user and x.status = 'failed' and x.cover and x.ended_at >= current_date
    and exists (select 1 from public.spend_calls c where c.user_id = p_user and c.job = x.id and (c.status = 'held' or c.back_own + c.back_fund > 0))
$$;

-- May this job start? Its whole room must fit in what is left beside everything that runs, and is kept for it from then on: two jobs
-- can't both start on the same last room. state:
--   ok      also when this very id is open already; one that was quiet too long takes its room again, or hears why not
--   room    more than what is left of the month; guest: the same, for a guest       busy   it fits once what runs now is over
--   paused  this kind failed, and another one couldn't be given back: until again   day    too many today
--   used    the id has ended                                                       closing  the account is being deleted
-- free: how much would fit right now.
create function public.spend_job_open(p_user uuid, p_id uuid, p_kind text, p_size integer, p_usual bigint, p_room bigint, p_stop bigint) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
  look jsonb; j public.spend_jobs; lim bigint; spent bigint; free bigint; pool_left bigint; guest boolean; answer text := 'ok'; again date; need bigint := p_room;
begin
  if p_id is null or p_kind is null or p_usual is null or p_usual < 0 or p_room is null or p_room <= 0 or p_stop is null or p_stop < p_room then raise exception 'bad_job'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user and month = mon for update;
  look := public.spend_look(p_user, mon);
  if look is null then raise exception 'no_limit_for_user'; end if;
  if exists (select 1 from public.spend_months where user_id = p_user and closing_until > now()) then return look || jsonb_build_object('state', 'closing', 'free', 0); end if;
  lim := (look ->> 'limit')::bigint; spent := (look ->> 'spent')::bigint; guest := (look ->> 'guest')::boolean;
  free := greatest(0, lim - spent - (look ->> 'held')::bigint - (look ->> 'reserved')::bigint);
  if guest then
    insert into public.spend_pools (month) values (mon) on conflict do nothing;
    select g.limit_micros - g.spent_micros into pool_left from public.spend_pools g where g.month = mon;
    free := greatest(0, least(free, pool_left - (select coalesce(sum(c.held_micros), 0) from public.spend_calls c where c.pool and c.status = 'held' and c.month = mon)));
  end if;
  select * into j from public.spend_jobs where user_id = p_user and id = p_id;
  if j.id is not null then
    if j.status <> 'open' or j.opened_at <= now() - interval '1 day' then answer := 'used';
    elsif j.last_at <= now() - interval '20 minutes' then
      need := greatest(0, j.room_micros - (select coalesce(sum(coalesce(c.cost_micros, c.held_micros)), 0) from public.spend_calls c where c.user_id = p_user and c.job = p_id));
      if need <= free then update public.spend_jobs set last_at = now() where user_id = p_user and id = p_id;
      else answer := case when spent + need > lim or need > pool_left then case when guest then 'guest' else 'room' end else 'busy' end; end if;
    end if;
    return look || jsonb_build_object('state', answer, 'free', free);
  end if;

  if not guest and exists (select 1 from public.spend_jobs x where x.user_id = p_user and x.kind = p_kind and x.status = 'failed' and x.ended_at >= mon::timestamp at time zone 'America/Chicago'
      and exists (select 1 from public.spend_calls c where c.user_id = p_user and c.job = x.id and c.cost_micros > 0)) then
    insert into public.spend_fund (month) values (mon) on conflict do nothing;
    if (look ->> 'cover_left')::bigint + least((look ->> 'fund_left')::bigint, public.spend_fund_left(mon)) < p_usual then
      answer := 'paused'; again := mon + interval '1 month';
    elsif public.spend_job_gives(p_user) >= 5 and exists (select 1 from public.spend_jobs x where x.user_id = p_user and x.kind = p_kind and x.status = 'failed' and x.ended_at >= current_date) then
      answer := 'paused'; again := current_date + 1;
    end if;
  end if;
  if answer = 'ok' then
    if spent + p_room > lim or p_room > pool_left then
      answer := case when guest then 'guest' else 'room' end;
    elsif (select count(*) from public.spend_jobs x where x.user_id = p_user and x.status = 'open' and x.last_at > now() - interval '20 minutes' and x.opened_at > now() - interval '1 day') >= 6 then
      answer := 'busy'; free := 0; -- (six at once: a smaller one doesn't start either)
    elsif p_room > free then
      answer := 'busy';
    elsif not public.bump_usage(p_user, 'job', 1) then
      answer := 'day';
    else
      insert into public.spend_jobs (user_id, id, kind, size, usual_micros, room_micros, stop_micros) values (p_user, p_id, p_kind, p_size, p_usual, p_room, p_stop);
    end if;
  end if;
  return look || jsonb_build_object('state', answer, 'free', free) || case when again is null then '{}'::jsonb else jsonb_build_object('again', to_char(again, 'YYYY-MM-DD')) end;
end $$;

-- A job is over. how: done, stopped (by the student), failed. A failed one is given back when it is this student's, opened with us in the
-- last day, not ended before, not a guest's, and not the sixth today.
-- WHAT THE SERVER CAN'T KNOW: whether it really failed. It sees calls and what they cost, never what the student got, so the money doesn't
-- rest on that word. What holds it is the cover: so much a month for one student, the fund for all of them together, and that kind of job
-- pausing after it.
-- state: ended, or unknown (no such job of this student). given: all, part or none. Calls that still run are given back as they end: all is
-- only said when the cover has room for the most they can cost. A second time changes nothing, and says how it stands then.
create function public.spend_job_end(p_user uuid, p_id uuid, p_how text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date; mons date[]; j public.spend_jobs; cost bigint; back bigint; give boolean := false; enough boolean := true; partly boolean := false; h record;
begin
  if p_how is null or p_how not in ('done', 'stopped', 'failed') then raise exception 'bad_end'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user order by month for update;
  select array_agg(x.m) into mons from (select mon as m union select c.month from public.spend_calls c where c.user_id = p_user and c.job = p_id) x;
  if p_how = 'failed' then perform public.spend_fund_lock(mons); end if;
  select * into j from public.spend_jobs where user_id = p_user and id = p_id for update;
  if j.id is null then return public.spend_look(p_user, mon) || jsonb_build_object('state', 'unknown'); end if;
  if j.status = 'open' then
    give := p_how = 'failed' and j.opened_at > now() - interval '1 day' and not public.is_guest(p_user) and public.spend_job_gives(p_user) < 5;
    update public.spend_jobs set status = p_how, ended_at = now(), cover = give where user_id = p_user and id = p_id returning * into j;
    if give then perform public.spend_give(p_user, p_id, mons); end if;
  end if;
  select coalesce(sum(c.cost_micros), 0), coalesce(sum(c.back_own + c.back_fund), 0) into cost, back from public.spend_calls c where c.user_id = p_user and c.job = p_id;
  if j.cover then -- (what still runs, by the month that pays for it)
    for h in select x.micros, (x.look ->> 'cover_left')::bigint + least((x.look ->> 'fund_left')::bigint, public.spend_fund_left(x.month)) as room
      from (select c.month, sum(c.held_micros) as micros, public.spend_look(p_user, c.month) as look from public.spend_calls c where c.user_id = p_user and c.job = p_id and c.status = 'held' group by c.month) x loop
      enough := enough and h.room >= h.micros;
      partly := partly or h.room > 0;
    end loop;
  end if;
  return public.spend_look(p_user, mon) || jsonb_build_object('state', 'ended', 'how', j.status, 'given', case when not j.cover then 'none' when back >= cost and enough then 'all' when back > 0 or partly then 'part' else 'none' end);
end $$;

-- An account that is deleted and made again with the same email has no new cover either. And from here on nothing new is held for it: a call
-- that starts after this was written down would be counted nowhere. For 2 minutes only: deleting comes right after this (backend/milo-account),
-- and when that fails the account is still theirs to use.
-- Both take the same locks in the same order: the student's month, then what is written down. closing_until stays on the month after a delete
-- that failed: so it is known that the row written down is this very account's own (an account made again has a month without it).
create or replace function public.spend_keep(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date; m public.spend_months;
begin
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  select * into m from public.spend_months where user_id = p_user and month = mon for update; -- (a call that is being held right now is in it, or comes after)
  if not found then return; end if; -- (the account went while we waited: what is written down stays as it is)
  delete from public.spend_left where month < mon;
  -- what an account before this one left, and nobody asked for yet, is a part of this one's month. Its own from a failed delete is out of date
  if m.closing_until is null then perform public.spend_merge(p_user, mon, p_who); end if;
  update public.spend_months set closing_until = now() + interval '2 minutes' where user_id = p_user and month = mon returning * into m;
  if m.spent_micros + m.held_micros + m.every_spent + m.every_held + m.back_own + m.back_fund > 0 then
    insert into public.spend_left (who, month, spent_micros, every_micros, back_own, back_fund) values (p_who, mon, m.spent_micros + m.held_micros, m.every_spent + m.every_held, m.back_own, m.back_fund)
      on conflict (who) do update set month = excluded.month, spent_micros = excluded.spent_micros, every_micros = excluded.every_micros, back_own = excluded.back_own, back_fund = excluded.back_fund;
  end if;
end $$;
-- What is written down goes into this month (the larger of the two, never the sum), and is gone. The caller holds the month.
create function public.spend_merge(p_user uuid, p_month date, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare was public.spend_left;
begin
  delete from public.spend_left where who = p_who returning * into was;
  if was.who is null then return; end if;
  update public.spend_months m set spent_micros = greatest(m.spent_micros, was.spent_micros), every_spent = greatest(m.every_spent, was.every_micros),
    back_own = greatest(m.back_own, was.back_own), back_fund = greatest(m.back_fund, was.back_fund) where m.user_id = p_user and m.month = p_month;
end $$;
-- While the account is being deleted it leaves what is written down alone: that is for the next one. After a delete that failed, the row is this
-- account's own and out of date (it counted what was only held): it goes, and the month stays as it is.
create or replace function public.spend_take(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date; m public.spend_months;
begin
  if not exists (select 1 from public.spend_left where who = p_who) then return; end if; -- (nearly always)
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  select * into m from public.spend_months where user_id = p_user and month = mon for update;
  if not found or m.closing_until > now() then return; end if; -- (not found: the account went while we waited, and that is for the next one)
  delete from public.spend_left where month < mon;
  if m.closing_until is null then perform public.spend_merge(p_user, mon, p_who);
  else
    delete from public.spend_left where who = p_who;
    update public.spend_months set closing_until = null where user_id = p_user and month = mon;
  end if;
end $$;

-- (new functions can be run by everyone unless this is said)
revoke all on function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text, uuid), public.spend_fund_lock(date[]), public.spend_fund_left(date),
  public.spend_give(uuid, uuid, date[]), public.spend_job_gives(uuid), public.spend_merge(uuid, date, text), public.spend_job_open(uuid, uuid, text, integer, bigint, bigint, bigint), public.spend_job_end(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text, uuid),
  public.spend_job_open(uuid, uuid, text, integer, bigint, bigint, bigint), public.spend_job_end(uuid, uuid, text) to service_role;

-- ================= For Jake: what it costs =================
-- Open them in the Table Editor. Our own estimates in dollars, not the bill. Calls of deleted accounts are gone from all but the fund.
drop view public.spend_by_month, public.spend_by_student;
-- What each thing Milo does costs, month by month, the dearest first. dollars is what we were billed, given back or not.
create view public.spend_by_month with (security_invoker = true) as
  select to_char(c.month, 'YYYY-MM') as month,
    case c.feature when 'tts' then 'voice: talking' when 'stt' then 'voice: hearing' when 'lecture' then 'lecture: hearing' when 'room' then 'room' else coalesce(c.what, 'no label (older app)') end as what_for,
    count(*) as calls, count(distinct c.user_id) as students,
    round(coalesce(sum(c.cost_micros), 0) / 1000000.0, 2) as dollars,
    round(coalesce(sum(c.cost_micros) filter (where c.bucket = 'every'), 0) / 1000000.0, 2) as dollars_everyday,
    round(coalesce(sum(c.back_own + c.back_fund), 0) / 1000000.0, 2) as dollars_given_back,
    round(coalesce(avg(c.cost_micros), 0) / 10000.0, 2) as cents_per_call
  from public.spend_calls c where c.status not in ('held', 'released')
  group by 1, 2 order by 1 desc, sum(c.cost_micros) desc nulls last;
-- What each student costs, month by month, the dearest first. dollars: what we were really billed (the four after it together).
-- dollars_month: what counts toward their 100%. given_back: failed jobs, their own cover. from_fund: failed jobs, the company fund.
create view public.spend_by_student with (security_invoker = true) as
  select to_char(m.month, 'YYYY-MM') as month, coalesce(nullif(p.name, ''), nullif(p.email, ''), 'guest') as student, p.plan,
    round((m.spent_micros + m.every_spent + m.back_own + m.back_fund) / 1000000.0, 2) as dollars, round(m.spent_micros / 1000000.0, 2) as dollars_month, round(m.every_spent / 1000000.0, 2) as dollars_everyday,
    round(m.back_own / 1000000.0, 2) as given_back, round(m.back_fund / 1000000.0, 2) as from_fund,
    (select count(*) from public.spend_calls c where c.user_id = m.user_id and c.month = m.month and c.status not in ('held', 'released')) as calls, m.user_id
  from public.spend_months m left join public.profiles p on p.id = m.user_id
  order by m.month desc, m.spent_micros + m.every_spent + m.back_own + m.back_fund desc;
-- Each kind of big job: how many, how they ended, what we thought and what it was. Worth a look: a kind with more than 3% failed, any at the
-- stop that wasn't a loop, and one where many cost more than their room (over_room: then the room is too small).
create view public.spend_by_job with (security_invoker = true) as
  select to_char(j.opened_at at time zone 'America/Chicago', 'YYYY-MM') as month, j.kind, count(*) as jobs, count(*) filter (where j.status = 'done') as done, count(*) filter (where j.status = 'stopped') as stopped,
    count(*) filter (where j.status = 'failed') as failed, count(*) filter (where j.status = 'open') as not_ended, count(*) filter (where s.cost >= j.stop_micros) as hit_stop,
    round(avg(j.usual_micros) / 10000.0, 1) as cents_we_thought, round(avg(s.cost) / 10000.0, 1) as cents_really, round(max(s.cost) / 10000.0, 1) as cents_dearest, round(avg(j.room_micros) / 10000.0, 1) as cents_room, count(*) filter (where s.cost > j.room_micros) as over_room,
    round(sum(s.back) / 1000000.0, 2) as dollars_given_back
  from public.spend_jobs j cross join lateral (select coalesce(sum(c.cost_micros), 0) as cost, coalesce(sum(c.back_own + c.back_fund), 0) as back from public.spend_calls c where c.user_id = j.user_id and c.job = j.id) s
  group by 1, 2 order by 1 desc, sum(s.cost) desc;
-- The company fund. At 0 left, a kind of job that failed is paused for that student until the month is over.
create view public.spend_by_fund with (security_invoker = true) as
  select to_char(f.month, 'YYYY-MM') as month, round(f.spent_micros / 1000000.0, 2) as dollars_given, round(greatest(0, greatest(f.floor_micros, f.each_micros * p.n) - f.spent_micros) / 1000000.0, 2) as dollars_left, p.n as students_who_pay
  from public.spend_fund f cross join (select count(*) as n from public.profiles where plan in ('go', 'pro', 'max')) p order by f.month desc;
revoke all on public.spend_by_month, public.spend_by_student, public.spend_by_job, public.spend_by_fund from public, anon, authenticated;
grant select on public.spend_by_month, public.spend_by_student, public.spend_by_job, public.spend_by_fund to service_role;
notify pgrst, 'reload schema';
