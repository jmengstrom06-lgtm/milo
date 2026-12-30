-- A real monthly limit on what one student's AI and voice can cost (approved by Jake, Dec 30 2026).
-- Money is whole micro-dollars (1,000,000 = $1). Months are Chicago months. Only the milo function (service role) runs the
-- functions or writes; a student can read their own month and nothing else.
--
-- How it works: before each call the server holds the most it could cost (spend_hold). After it, the hold is swapped for what it
-- did cost (spend_settle). While it runs the server writes down what it can have cost so far (spend_beat). A hold nobody came
-- back for (a crash) is charged that after 15 minutes.
--
-- Guests (every first launch is one, with no email) have a small month of their own, and all of them together share one pool: a
-- new guest account is free to make, so their own limit alone would stop nobody. A guest's speech counts in the pool and in
-- their day, not in their own month: it would leave too little to think with. This is read from auth.users here, never from the app.
--
-- Order: run this BEFORE deploying the milo function that uses it (that function refuses every AI call without it).
-- To undo: first deploy the old milo function again, then:
--   drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint);
--   drop function public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint);
--   drop function public.spend_beat(uuid, bigint);
--   drop function public.spend_state(uuid);
--   drop function public.spend_look(uuid, date);
--   drop function public.spend_sweep(uuid);
--   drop table public.spend_calls, public.spend_pools, public.spend_months, public.spend_overrides, public.spend_limits;
--   drop function public.spend_call_gone();
--   run "create or replace function public.bump_usage" from 20261130000100_policies_functions.sql again; drop function public.is_guest(uuid);
--   delete from public.plan_limits where plan = 'guest';
--   update public.plan_limits set daily_limit = 300 where plan = 'beta' and kind = 'deepgram_token';
--   (Leave the revokes: students never needed those.)

create table public.spend_limits (
  plan text primary key,
  monthly_micros bigint not null check (monthly_micros >= 0)
);
-- dev is Jake's own plan (plan_limits has it too): without a row here its calls would all be refused.
insert into public.spend_limits (plan, monthly_micros) values ('beta', 6000000), ('pro', 6000000), ('dev', 60000000),
  ('guest', 500000); -- each guest, whatever their plan says

-- One account's own limit instead of its plan's. For Jake and testing:
--   insert into public.spend_overrides (user_id, monthly_micros) values ('<uuid>', 50000000)
--   on conflict (user_id) do update set monthly_micros = excluded.monthly_micros;
create table public.spend_overrides (
  user_id uuid primary key references auth.users (id) on delete cascade,
  monthly_micros bigint not null check (monthly_micros >= 0)
);

create table public.spend_months (
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null, -- its first day
  spent_micros bigint not null default 0 check (spent_micros >= 0),
  held_micros bigint not null default 0 check (held_micros >= 0),
  primary key (user_id, month)
);

-- All guests together, per month. For more this month: update public.spend_pools set limit_micros = ... (and the default, for
-- the months after). What is held is not kept here: it is the sum of the guests' open calls, so a guest who never comes back, or
-- whose account is deleted, can't leave a part of it stuck.
create table public.spend_pools (
  month date primary key,
  spent_micros bigint not null default 0 check (spent_micros >= 0),
  limit_micros bigint not null default 50000000 check (limit_micros >= 0)
);

-- One row per call. Never any words of the question or the answer.
create table public.spend_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  at timestamptz not null default now(),
  feature text not null,
  model text not null,
  pool boolean not null default false, -- made as a guest: it counts in the guests' pool too
  own boolean not null default true, -- counts in the student's own month (a guest's speech does not)
  held_micros bigint not null check (held_micros >= 0),
  running_micros bigint check (running_micros >= 0), -- what it can have cost so far
  cost_micros bigint check (cost_micros >= 0),
  status text not null default 'held' check (status in ('held', 'done', 'cut', 'released', 'expired')),
  in_tokens bigint, out_tokens bigint, read_tokens bigint, write_tokens bigint, searches bigint
);
create index spend_calls_user on public.spend_calls (user_id, at desc);
create index spend_calls_open on public.spend_calls (user_id, at) where status = 'held';
create index spend_calls_pool on public.spend_calls (month) where pool and status = 'held';

alter table public.spend_limits enable row level security;
alter table public.spend_overrides enable row level security;
alter table public.spend_pools enable row level security;
alter table public.spend_months enable row level security;
alter table public.spend_calls enable row level security;
revoke all on public.spend_limits, public.spend_overrides, public.spend_pools, public.spend_months, public.spend_calls from public, anon, authenticated;
grant all on public.spend_limits, public.spend_overrides, public.spend_pools, public.spend_months, public.spend_calls to service_role;
grant select on public.spend_months to authenticated;
create policy "read own month" on public.spend_months for select to authenticated using ((select auth.uid()) = user_id);

create function public.is_guest(p_user uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select u.is_anonymous from auth.users u where u.id = p_user), false)
$$;

-- The daily counts, as before, except that a guest has a guest's. A real first hour: Milo speaks through the cloud only until his
-- own voice is downloaded (8,000 letters is about 9 minutes of talking), a listening pass lasts 10 minutes (6 an hour, 6 more
-- while a class is recorded), and stt is only the way back when that fails.
insert into public.plan_limits (plan, kind, daily_limit) values ('guest', 'claude', 400), ('guest', 'deepgram_token', 24), ('guest', 'stt', 200), ('guest', 'tts_chars', 8000)
  on conflict (plan, kind) do update set daily_limit = excluded.daily_limit;
-- A pass is kept for its 10 minutes: 10 hours of talking (60) and 4 hours of class (27) in one day stay under this.
update public.plan_limits set daily_limit = 100 where plan = 'beta' and kind = 'deepgram_token';
create or replace function public.bump_usage(p_user uuid, p_kind text, p_amount bigint)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  lim bigint;
  cur bigint;
begin
  select l.daily_limit into lim
  from public.plan_limits l join public.profiles p on l.plan = case when public.is_guest(p_user) then 'guest' else p.plan end
  where p.id = p_user and l.kind = p_kind;
  if lim is null then lim := 0; end if;
  insert into public.usage (user_id, day, kind, amount) values (p_user, current_date, p_kind, 0)
  on conflict (user_id, day, kind) do nothing;
  select u.amount into cur from public.usage u
  where u.user_id = p_user and u.day = current_date and u.kind = p_kind for update;
  if cur + p_amount > lim then return false; end if;
  update public.usage set amount = amount + p_amount
  where user_id = p_user and day = current_date and kind = p_kind;
  return true;
end $function$;

-- Where this student's month stands, for the server's answer.
create function public.spend_look(p_user uuid, p_month date) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when l.lim is null then null else jsonb_build_object(
    'percent', case when l.lim = 0 then 100 else least(100, coalesce(m.spent_micros, 0) * 100 / l.lim) end,
    'resets', to_char(p_month + interval '1 month', 'YYYY-MM-DD'), 'guest', l.guest,
    'limit', l.lim, 'spent', coalesce(m.spent_micros, 0), 'held', coalesce(m.held_micros, 0)) end
  from (select g.guest, coalesce((select o.monthly_micros from public.spend_overrides o where o.user_id = p_user),
    (select s.monthly_micros from public.spend_limits s join public.profiles p on s.plan = case when g.guest then 'guest' else p.plan end where p.id = p_user)) as lim
    from (select public.is_guest(p_user) as guest) g) l
  left join public.spend_months m on m.user_id = p_user and m.month = p_month
$$;

-- Holds older than 15 minutes: the function that made them is long gone (it lives 400 seconds at most). Charged what the server
-- last wrote down (all that was held when it wrote nothing). Everything is locked in one order everywhere: the student's months,
-- then the pool, then calls. So two calls never wait on each other.
create function public.spend_sweep(p_user uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.spend_calls where user_id = p_user and status = 'held' and at < now() - interval '15 minutes') then return; end if;
  perform 1 from public.spend_months where user_id = p_user order by month for update;
  perform 1 from public.spend_pools where month in (select month from public.spend_calls where user_id = p_user and status = 'held' and pool) order by month for update;
  with old as (
    update public.spend_calls set status = 'expired', cost_micros = least(held_micros, coalesce(running_micros, held_micros))
    where user_id = p_user and status = 'held' and at < now() - interval '15 minutes'
    returning month, held_micros, cost_micros, pool, own
  ), sums as (select month, coalesce(sum(held_micros) filter (where own), 0)::bigint as h, coalesce(sum(cost_micros) filter (where own), 0)::bigint as c, coalesce(sum(cost_micros) filter (where pool), 0)::bigint as p from old group by month),
  pools as (update public.spend_pools g set spent_micros = g.spent_micros + s.p from sums s where g.month = s.month and s.p > 0)
  update public.spend_months m set held_micros = greatest(0, m.held_micros - s.h), spent_micros = m.spent_micros + s.c
  from sums s where m.user_id = p_user and m.month = s.month;
end $$;

-- Holds the most one call can cost, and counts it for today. state:
--   ok           id and model say what to run
--   busy         it fits in what is really left, but calls that are still running hold that, or there are too many of them: soon
--   month_limit  it does not fit in what is left of this month (why: month, or guest: a guest's month or all guests together)
--   day_limit    today's count is used up
-- Only "ok" uses up anything. The small model runs from 90% on, or when the big one can't fit in what is really left. Calls that
-- are still running never make the model smaller.
create function public.spend_hold(p_user uuid, p_feature text, p_model text, p_held bigint, p_small_model text, p_small_held bigint, p_most_open integer, p_kind text, p_amount bigint) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
  look jsonb; lim bigint; spent bigint; held bigint; new_id uuid; guest boolean; own boolean;
  pool_left bigint; pool_held bigint := 0;
  use_model text := p_model; use_held bigint := p_held;
begin
  if p_held is null or p_held < 0 or p_amount is null or p_amount < 0 or (p_small_model is not null and (p_small_held is null or p_small_held < 0)) then raise exception 'bad_hold'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user and month = mon for update;
  look := public.spend_look(p_user, mon);
  if look is null then raise exception 'no_limit_for_user'; end if;
  lim := (look ->> 'limit')::bigint; spent := (look ->> 'spent')::bigint; held := (look ->> 'held')::bigint; guest := (look ->> 'guest')::boolean;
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
    return look || jsonb_build_object('state', 'month_limit', 'why', case when guest then 'guest' else 'month' end);
  end if;
  if spent + held + use_held > lim or pool_held + use_held > pool_left
    or (select count(*) from public.spend_calls c where c.user_id = p_user and c.status = 'held') >= p_most_open then
    return look || jsonb_build_object('state', 'busy');
  end if;
  if not public.bump_usage(p_user, p_kind, p_amount) then return look || jsonb_build_object('state', 'day_limit'); end if;
  if own then update public.spend_months set held_micros = held_micros + use_held where user_id = p_user and month = mon; end if;
  insert into public.spend_calls (user_id, month, feature, model, pool, own, held_micros) values (p_user, mon, p_feature, use_model, guest, own, use_held) returning id into new_id;
  return look || jsonb_build_object('state', 'ok', 'id', new_id, 'model', use_model);
end $$;

-- What a call that is still running can have cost so far.
create function public.spend_beat(p_id uuid, p_micros bigint) returns void
language sql security definer set search_path to '' as $$
  update public.spend_calls set running_micros = greatest(0, p_micros) where id = p_id and status = 'held'
$$;

-- The true cost instead of the hold. Once per call: a second time changes nothing. A call that was given up on (expired) and
-- comes back after all gets its true cost.
create function public.spend_settle(p_id uuid, p_status text, p_cost bigint, p_in bigint, p_out bigint, p_read bigint, p_write bigint, p_searches bigint) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.spend_calls; who uuid; mon date; add bigint;
begin
  if p_cost is null or p_cost < 0 or p_status not in ('done', 'cut', 'released') then raise exception 'bad_settle'; end if;
  select user_id, month into who, mon from public.spend_calls where id = p_id;
  if who is null then return false; end if;
  perform 1 from public.spend_months where user_id = who and month = mon for update;
  perform 1 from public.spend_pools g where g.month = mon and exists (select 1 from public.spend_calls x where x.id = p_id and x.pool) for update;
  select * into c from public.spend_calls where id = p_id for update;
  if c.id is null or c.status not in ('held', 'expired') then return false; end if;
  add := p_cost - case when c.status = 'expired' then c.cost_micros else 0 end;
  if c.own then update public.spend_months set
    held_micros = case when c.status = 'held' then greatest(0, held_micros - c.held_micros) else held_micros end,
    spent_micros = greatest(0, spent_micros + add)
  where user_id = who and month = mon; end if;
  if c.pool then update public.spend_pools set spent_micros = greatest(0, spent_micros + add) where month = mon; end if;
  update public.spend_calls set status = p_status, cost_micros = p_cost, in_tokens = p_in, out_tokens = p_out, read_tokens = p_read, write_tokens = p_write, searches = p_searches where id = p_id;
  return true;
end $$;

-- A guest account deleted in the middle of a call: the pool pays for that call. (What it spent before is in the pool already.)
create function public.spend_call_gone() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  update public.spend_pools set spent_micros = spent_micros + least(old.held_micros, coalesce(old.running_micros, old.held_micros)) where month = old.month;
  return old;
end $$;
create trigger spend_call_gone before delete on public.spend_calls for each row when (old.pool and old.status = 'held') execute function public.spend_call_gone();

create function public.spend_state(p_user uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform public.spend_sweep(p_user);
  return public.spend_look(p_user, date_trunc('month', now() at time zone 'America/Chicago')::date);
end $$;

-- New functions can be run by everyone unless this is said. bump_usage too: a student who could call it could use up someone
-- else's day, or hand themselves a new one with a negative amount.
revoke all on function public.is_guest(uuid), public.spend_look(uuid, date), public.spend_sweep(uuid), public.spend_state(uuid), public.spend_call_gone(),
  public.spend_beat(uuid, bigint), public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint),
  public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint),
  public.bump_usage(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.spend_state(uuid), public.spend_beat(uuid, bigint),
  public.spend_hold(uuid, text, text, bigint, text, bigint, integer, text, bigint),
  public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint),
  public.bump_usage(uuid, text, bigint) to service_role;
-- Row-level security does not stop a truncate, and nobody but the server needs one.
revoke truncate on public.profiles, public.usage, public.plan_limits from anon, authenticated;
