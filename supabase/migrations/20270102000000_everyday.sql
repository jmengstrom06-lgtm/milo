-- The everyday lane, a label on every AI call, and lectures heard through the server (docs/cost-plan.md, part 1; Jan 2 2027).
-- Small questions run on the small model outside the $6, from an allowance of their own, so Milo still answers them when the
-- month is used up. The milo function decides what is small enough (backend/milo/spendCore.ts, everyday); here is only the money.
--
-- ORDER: 20270101000000_phone.sql first (this one stops at once without it), then this one, then deploy the milo function. The milo
-- function from before works on with this: it never asks for the new lane. Run the file in one piece.
--
-- To switch the lane off, nothing else changes:   update public.spend_limits set every_micros = 0;
-- For one account:   insert into public.spend_overrides (user_id, monthly_micros, every_micros) values ('<uuid>', 6000000, 0)
--                    on conflict (user_id) do update set every_micros = excluded.every_micros;
--
-- To undo: first deploy the milo function from before, then:
--   drop view public.spend_by_month, public.spend_by_student;
--   drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text);
--   drop index public.spend_calls_every;
--   alter table public.spend_calls drop column bucket, drop column what;
--   alter table public.spend_months drop column every_spent, drop column every_held;
--   alter table public.spend_limits drop column every_micros, drop column every_day_micros;
--   alter table public.spend_overrides drop column every_micros;
--   alter table public.spend_left drop column every_micros;
--   delete from public.plan_limits where kind in ('everyday', 'lecture');
--   update public.plan_limits set daily_limit = 100 where plan = 'beta' and kind = 'deepgram_token';
--   (then run spend_look, spend_sweep, spend_hold, spend_settle and the last "revoke all on function" and "grant execute" from
--   20261230000000_spend_limits.sql again, and spend_keep and spend_take from 20270101000000_phone.sql, as "create or replace function")

do $$ begin
  if to_regprocedure('public.spend_keep(uuid, text)') is null then raise exception 'run 20270101000000_phone.sql first'; end if;
end $$;

-- ================= The allowance =================
-- 0 means: this plan has no everyday lane. Guests have none (a guest account is free to make), whatever is written here for them.
alter table public.spend_limits add column every_micros bigint not null default 0 check (every_micros >= 0),
  add column every_day_micros bigint not null default 0 check (every_day_micros >= 0);
update public.spend_limits set every_micros = 2500000, every_day_micros = 300000 where plan in ('beta', 'pro', 'dev');
alter table public.spend_overrides add column every_micros bigint check (every_micros >= 0); -- (empty: the plan's)
alter table public.spend_months add column every_spent bigint not null default 0 check (every_spent >= 0),
  add column every_held bigint not null default 0 check (every_held >= 0);
-- bucket: what pays for the call, the $6 month or the everyday lane. what: what it was for, as the app says (only a label, no limit
-- looks at it). Empty: an older app, or voice.
alter table public.spend_calls add column bucket text not null default 'month' check (bucket in ('month', 'every')), add column what text;
create index spend_calls_every on public.spend_calls (user_id, at) where bucket = 'every';
alter table public.spend_left add column every_micros bigint not null default 0 check (every_micros >= 0);

-- everyday: questions in the lane in a day. lecture: pieces of a class (5 minutes at most each) heard through the server.
insert into public.plan_limits (plan, kind, daily_limit) values ('beta', 'everyday', 400), ('pro', 'everyday', 400), ('dev', 'everyday', 400),
  ('beta', 'lecture', 200), ('pro', 'lecture', 200), ('dev', 'lecture', 200)
  on conflict (plan, kind) do update set daily_limit = excluded.daily_limit;
-- Classes are heard on the Mac now, so passes are only for talking to him: 10 hours in one day.
update public.plan_limits set daily_limit = 60 where plan = 'beta' and kind = 'deepgram_token';

-- ================= The rules =================
-- Where this student stands, for the server's answer. percent is the $6 month only, as before. every is the everyday lane:
--   on    it has room      day   today's is used up      out   this month's is used up      none   there is none
-- 6,000 micro-dollars is a little more than the dearest question that may go there: "on" is never said when the next one can't run.
-- A day is the day bump_usage counts (current_date, the database's own day: UTC on Supabase, so it ends at 6 or 7 in the evening in
-- Texas). A call belongs to the day and the month it started in.
create or replace function public.spend_look(p_user uuid, p_month date) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when l.lim is null then null else jsonb_build_object(
    'percent', case when l.lim = 0 then 100 else least(100, coalesce(m.spent_micros, 0) * 100 / l.lim) end,
    'resets', to_char(p_month + interval '1 month', 'YYYY-MM-DD'), 'guest', l.guest,
    'limit', l.lim, 'spent', coalesce(m.spent_micros, 0), 'held', coalesce(m.held_micros, 0),
    'every', case when l.every < 6000 or l.every_day < 6000 then 'none' when coalesce(m.every_spent, 0) + 6000 > l.every then 'out'
      when d.spent + 6000 > l.every_day or l.used >= l.most then 'day' else 'on' end,
    'every_limit', l.every, 'every_spent', coalesce(m.every_spent, 0), 'every_held', coalesce(m.every_held, 0),
    'day_limit', l.every_day, 'day_spent', d.spent, 'day_held', d.held) end
  from (select g.guest, coalesce(o.monthly_micros, s.monthly_micros) as lim,
      case when g.guest then 0 else coalesce(o.every_micros, s.every_micros, 0) end as every, coalesce(s.every_day_micros, 0) as every_day,
      coalesce((select x.daily_limit from public.plan_limits x where x.plan = p.plan and x.kind = 'everyday'), 0) as most,
      coalesce((select u.amount from public.usage u where u.user_id = p_user and u.day = current_date and u.kind = 'everyday'), 0) as used
    from (select public.is_guest(p_user) as guest) g
    left join public.profiles p on p.id = p_user
    left join public.spend_limits s on s.plan = case when g.guest then 'guest' else p.plan end
    left join public.spend_overrides o on o.user_id = p_user) l
  cross join (select coalesce(sum(c.cost_micros) filter (where c.status <> 'held'), 0)::bigint as spent, coalesce(sum(c.held_micros) filter (where c.status = 'held'), 0)::bigint as held
    from public.spend_calls c where c.user_id = p_user and c.bucket = 'every' and c.at >= current_date) d
  left join public.spend_months m on m.user_id = p_user and m.month = p_month
$$;

-- As before, and what an everyday call held goes back to the everyday lane.
create or replace function public.spend_sweep(p_user uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.spend_calls where user_id = p_user and status = 'held' and at < now() - interval '15 minutes') then return; end if;
  perform 1 from public.spend_months where user_id = p_user order by month for update;
  perform 1 from public.spend_pools where month in (select month from public.spend_calls where user_id = p_user and status = 'held' and pool) order by month for update;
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
end $$;

-- Holds the most one call can cost, and counts it for today. state:
--   ok             id and model say what to run, bucket what pays for it (month or every)
--   busy           it fits in what is really left, but calls that are still running hold that, or there are too many of them: soon
--   month_limit    it does not fit in what is left of this month (why: month, or guest: a guest's month or all guests together)
--   day_limit      today's count is used up
--   lecture_limit  300 minutes of class were heard through the server this month
-- Only "ok" uses up anything. The small model runs from 90% on, or when the big one can't fit in what is really left. Calls that
-- are still running never make the model smaller.
-- The everyday lane (p_every_held: the most this question can cost there; empty: it can't go there):
--   p_every_first  it goes there before the month is looked at. With no room there it is a call like any other.
--   else           it goes there when the month answers month_limit or day_limit, never when it answers busy.
--   3 at once, 20 a minute. More than that is asked of the month; when the month has no room either: busy, not "next month".
-- One function, never two of the same name: the milo function from before calls it with the first nine names.
drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint);
create function public.spend_hold(p_user uuid, p_feature text, p_model text, p_held bigint, p_small_model text, p_small_held bigint, p_most_open integer, p_kind text, p_amount bigint,
  p_every_held bigint default null, p_every_first boolean default false, p_what text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
  look jsonb; lim bigint; spent bigint; held bigint; new_id uuid; guest boolean; own boolean;
  pool_left bigint; pool_held bigint := 0;
  use_model text := p_model; use_held bigint := p_held;
  lane text := 'no'; answer text; pays text := 'month';
begin
  if p_held is null or p_held < 0 or p_amount is null or p_amount < 0 or (p_small_model is not null and (p_small_held is null or p_small_held < 0)) or p_every_held < 0 then raise exception 'bad_hold'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user and month = mon for update;
  look := public.spend_look(p_user, mon);
  if look is null then raise exception 'no_limit_for_user'; end if;
  lim := (look ->> 'limit')::bigint; spent := (look ->> 'spent')::bigint; held := (look ->> 'held')::bigint; guest := (look ->> 'guest')::boolean;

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
    if not own then lim := 9000000000000; spent := 0; held := 0; end if; -- (only the pool and the day stop it)
    if guest then
      insert into public.spend_pools (month) values (mon) on conflict do nothing;
      select g.limit_micros - g.spent_micros into pool_left from public.spend_pools g where g.month = mon for update;
      select coalesce(sum(case when c.at < now() - interval '15 minutes' then least(c.held_micros, coalesce(c.running_micros, c.held_micros)) else c.held_micros end), 0)
        into pool_held from public.spend_calls c where c.pool and c.status = 'held' and c.month = mon;
    end if;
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
    elsif not public.bump_usage(p_user, p_kind, p_amount) then
      answer := 'day_limit';
    end if;
    if answer in ('month_limit', 'day_limit') and lane = 'ok' then
      pays := 'every';
    elsif answer is not null then
      if answer in ('month_limit', 'day_limit') and lane = 'busy' then answer := 'busy'; end if;
      return look || jsonb_build_object('state', answer) || case when answer = 'month_limit' then jsonb_build_object('why', case when guest then 'guest' else 'month' end) else '{}'::jsonb end;
    end if;
  end if;

  if pays = 'every' then
    if not public.bump_usage(p_user, 'everyday', 1) then return look || jsonb_build_object('state', 'busy'); end if; -- (looked at above: it has room)
    use_model := coalesce(p_small_model, p_model); use_held := p_every_held; own := true; guest := false;
    update public.spend_months set every_held = every_held + use_held where user_id = p_user and month = mon;
  elsif own then
    update public.spend_months set held_micros = held_micros + use_held where user_id = p_user and month = mon;
  end if;
  insert into public.spend_calls (user_id, month, feature, model, pool, own, held_micros, bucket, what) values (p_user, mon, p_feature, use_model, guest, own, use_held, pays, p_what) returning id into new_id;
  return look || jsonb_build_object('state', 'ok', 'id', new_id, 'model', use_model, 'bucket', pays);
end $$;

-- As before, in the bucket that holds the call.
create or replace function public.spend_settle(p_id uuid, p_status text, p_cost bigint, p_in bigint, p_out bigint, p_read bigint, p_write bigint, p_searches bigint) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.spend_calls; who uuid; mon date; add bigint; back bigint;
begin
  if p_cost is null or p_cost < 0 or p_status not in ('done', 'cut', 'released') then raise exception 'bad_settle'; end if;
  select user_id, month into who, mon from public.spend_calls where id = p_id;
  if who is null then return false; end if;
  perform 1 from public.spend_months where user_id = who and month = mon for update;
  perform 1 from public.spend_pools g where g.month = mon and exists (select 1 from public.spend_calls x where x.id = p_id and x.pool) for update;
  select * into c from public.spend_calls where id = p_id for update;
  if c.id is null or c.status not in ('held', 'expired') then return false; end if;
  add := p_cost - case when c.status = 'expired' then c.cost_micros else 0 end;
  back := case when c.status = 'held' then c.held_micros else 0 end;
  if c.bucket = 'every' then
    update public.spend_months set every_held = greatest(0, every_held - back), every_spent = greatest(0, every_spent + add) where user_id = who and month = mon;
  elsif c.own then
    update public.spend_months set held_micros = greatest(0, held_micros - back), spent_micros = greatest(0, spent_micros + add) where user_id = who and month = mon;
  end if;
  if c.pool then update public.spend_pools set spent_micros = greatest(0, spent_micros + add) where month = mon; end if;
  update public.spend_calls set status = p_status, cost_micros = p_cost, in_tokens = p_in, out_tokens = p_out, read_tokens = p_read, write_tokens = p_write, searches = p_searches where id = p_id;
  return true;
end $$;

-- An account that is deleted and made again with the same email has no new everyday allowance either.
create or replace function public.spend_keep(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
begin
  delete from public.spend_left where month < mon;
  insert into public.spend_left (who, month, spent_micros, every_micros)
    select p_who, mon, m.spent_micros + m.held_micros, m.every_spent + m.every_held from public.spend_months m
      where m.user_id = p_user and m.month = mon and m.spent_micros + m.held_micros + m.every_spent + m.every_held > 0
    on conflict (who) do update set month = excluded.month, spent_micros = greatest(public.spend_left.spent_micros, excluded.spent_micros), every_micros = greatest(public.spend_left.every_micros, excluded.every_micros);
end $$;
create or replace function public.spend_take(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date; was public.spend_left;
begin
  delete from public.spend_left where month < mon;
  delete from public.spend_left where who = p_who returning * into was;
  if was.who is null then return; end if;
  insert into public.spend_months (user_id, month, spent_micros, every_spent) values (p_user, mon, was.spent_micros, was.every_micros)
    on conflict (user_id, month) do update set spent_micros = greatest(public.spend_months.spent_micros, excluded.spent_micros), every_spent = greatest(public.spend_months.every_spent, excluded.every_spent);
end $$;

-- (spend_hold is a new function, and new functions can be run by everyone unless this is said. The others keep what was said for them.)
revoke all on function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint, bigint, boolean, text) to service_role;

-- ================= For Jake: what it costs =================
-- Open them in the Table Editor. Our own estimates in dollars, not the bill. Calls of deleted accounts are gone from both.
-- What each thing Milo does costs, month by month, the dearest first.
create view public.spend_by_month with (security_invoker = true) as
  select to_char(c.month, 'YYYY-MM') as month,
    case c.feature when 'tts' then 'voice: talking' when 'stt' then 'voice: hearing' when 'lecture' then 'lecture: hearing' when 'room' then 'room' else coalesce(c.what, 'no label (older app)') end as what_for,
    count(*) as calls, count(distinct c.user_id) as students,
    round(coalesce(sum(c.cost_micros), 0) / 1000000.0, 2) as dollars,
    round(coalesce(sum(c.cost_micros) filter (where c.bucket = 'every'), 0) / 1000000.0, 2) as dollars_everyday,
    round(coalesce(avg(c.cost_micros), 0) / 10000.0, 2) as cents_per_call
  from public.spend_calls c where c.status not in ('held', 'released')
  group by 1, 2 order by 1 desc, sum(c.cost_micros) desc nulls last;
-- What each student costs, month by month, the dearest first. dollars_month is what counts toward their 100%.
create view public.spend_by_student with (security_invoker = true) as
  select to_char(m.month, 'YYYY-MM') as month, coalesce(nullif(p.name, ''), nullif(p.email, ''), 'guest') as student, p.plan,
    round((m.spent_micros + m.every_spent) / 1000000.0, 2) as dollars, round(m.spent_micros / 1000000.0, 2) as dollars_month, round(m.every_spent / 1000000.0, 2) as dollars_everyday,
    (select count(*) from public.spend_calls c where c.user_id = m.user_id and c.month = m.month and c.status not in ('held', 'released')) as calls, m.user_id
  from public.spend_months m left join public.profiles p on p.id = m.user_id
  order by m.month desc, m.spent_micros + m.every_spent desc;
revoke all on public.spend_by_month, public.spend_by_student from public, anon, authenticated;
grant select on public.spend_by_month, public.spend_by_student to service_role;
notify pgrst, 'reload schema';
