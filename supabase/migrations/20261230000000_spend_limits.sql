-- A real monthly limit on what one student's AI can cost (approved by Jake, Dec 30 2026).
-- Money is whole micro-dollars (1,000,000 = $1). Months are Chicago months. Only the milo function (service role) runs the
-- functions or writes; a student can read their own month and nothing else.
--
-- How it works: before each AI call the server holds the most it could cost (spend_hold). After it, the hold is swapped for
-- what it did cost (spend_settle). A hold nobody came back for (a crash) is charged in full after 15 minutes.
--
-- Order: run this BEFORE deploying the milo function that uses it (that function refuses every AI call without it).
-- To undo: first deploy the old milo function again, then:
--   drop function public.spend_hold(uuid, text, text, bigint, text, bigint, integer);
--   drop function public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint);
--   drop function public.spend_state(uuid);
--   drop function public.spend_look(uuid, date);
--   drop function public.spend_sweep(uuid);
--   drop table public.spend_calls, public.spend_months, public.spend_overrides, public.spend_limits;
--   (Leave the revoke on bump_usage: students never needed it.)

create table public.spend_limits (
  plan text primary key,
  monthly_micros bigint not null check (monthly_micros >= 0)
);
-- dev is Jake's own plan (plan_limits has it too): without a row here its calls would all be refused.
insert into public.spend_limits (plan, monthly_micros) values ('beta', 6000000), ('pro', 6000000), ('dev', 60000000);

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

-- One row per AI call. Never any words of the question or the answer.
create table public.spend_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  at timestamptz not null default now(),
  feature text not null,
  model text not null,
  held_micros bigint not null check (held_micros >= 0),
  cost_micros bigint check (cost_micros >= 0),
  status text not null default 'held' check (status in ('held', 'done', 'cut', 'released', 'expired')),
  in_tokens bigint, out_tokens bigint, read_tokens bigint, write_tokens bigint, searches bigint
);
create index spend_calls_user on public.spend_calls (user_id, at desc);
create index spend_calls_open on public.spend_calls (user_id, at) where status = 'held';

alter table public.spend_limits enable row level security;
alter table public.spend_overrides enable row level security;
alter table public.spend_months enable row level security;
alter table public.spend_calls enable row level security;
revoke all on public.spend_limits, public.spend_overrides, public.spend_months, public.spend_calls from public, anon, authenticated;
grant all on public.spend_limits, public.spend_overrides, public.spend_months, public.spend_calls to service_role;
grant select on public.spend_months to authenticated;
create policy "read own month" on public.spend_months for select to authenticated using ((select auth.uid()) = user_id);

-- Where this student's month stands, for the server's answer.
create function public.spend_look(p_user uuid, p_month date) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when l.lim is null then null else jsonb_build_object(
    'percent', case when l.lim = 0 then 100 else least(100, coalesce(m.spent_micros, 0) * 100 / l.lim) end,
    'resets', to_char(p_month + interval '1 month', 'YYYY-MM-DD'),
    'limit', l.lim, 'spent', coalesce(m.spent_micros, 0), 'held', coalesce(m.held_micros, 0)) end
  from (select coalesce((select o.monthly_micros from public.spend_overrides o where o.user_id = p_user),
    (select s.monthly_micros from public.spend_limits s join public.profiles p on p.plan = s.plan where p.id = p_user)) as lim) l
  left join public.spend_months m on m.user_id = p_user and m.month = p_month
$$;

-- Holds older than 15 minutes: the function that made them is long gone (it lives 400 seconds at most). Charged in full.
-- Months are locked before calls, everywhere, so two calls never wait on each other.
create function public.spend_sweep(p_user uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.spend_calls where user_id = p_user and status = 'held' and at < now() - interval '15 minutes') then return; end if;
  perform 1 from public.spend_months where user_id = p_user order by month for update;
  with old as (
    update public.spend_calls set status = 'expired', cost_micros = held_micros
    where user_id = p_user and status = 'held' and at < now() - interval '15 minutes'
    returning month, held_micros
  ), sums as (select month, sum(held_micros)::bigint as n from old group by month)
  update public.spend_months m set held_micros = greatest(0, m.held_micros - s.n), spent_micros = m.spent_micros + s.n
  from sums s where m.user_id = p_user and m.month = s.month;
end $$;

-- Holds the most one call can cost. state: ok (id and model say what to run), busy (too many calls at once, or what is still
-- running holds the rest of the month: try again soon), month_limit (it does not fit in what is left of this month).
create function public.spend_hold(p_user uuid, p_feature text, p_model text, p_held bigint, p_small_model text, p_small_held bigint, p_most_open integer) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
  look jsonb; lim bigint; spent bigint; held bigint; new_id uuid;
  use_model text := p_model; use_held bigint := p_held;
begin
  if p_held is null or p_held < 0 or (p_small_model is not null and (p_small_held is null or p_small_held < 0)) then raise exception 'bad_hold'; end if;
  insert into public.spend_months (user_id, month) values (p_user, mon) on conflict do nothing;
  perform public.spend_sweep(p_user);
  perform 1 from public.spend_months where user_id = p_user and month = mon for update;
  look := public.spend_look(p_user, mon);
  if look is null then raise exception 'no_limit_for_user'; end if;
  lim := (look ->> 'limit')::bigint; spent := (look ->> 'spent')::bigint; held := (look ->> 'held')::bigint;

  -- from 90% on, and whenever the big one does not fit: the small one
  if p_small_model is not null and (spent * 10 >= lim * 9 or spent + held + p_held > lim) then
    use_model := p_small_model; use_held := p_small_held;
  end if;
  if spent >= lim or spent + use_held > lim then return look || jsonb_build_object('state', 'month_limit'); end if;
  if spent + held + use_held > lim
    or (select count(*) from public.spend_calls c where c.user_id = p_user and c.status = 'held') >= p_most_open then
    return look || jsonb_build_object('state', 'busy');
  end if;
  update public.spend_months set held_micros = held_micros + use_held where user_id = p_user and month = mon;
  insert into public.spend_calls (user_id, month, feature, model, held_micros) values (p_user, mon, p_feature, use_model, use_held) returning id into new_id;
  return look || jsonb_build_object('state', 'ok', 'id', new_id, 'model', use_model);
end $$;

-- The true cost instead of the hold. Once per call: a second time changes nothing. A call that was given up on (expired) and
-- comes back after all gets its true cost.
create function public.spend_settle(p_id uuid, p_status text, p_cost bigint, p_in bigint, p_out bigint, p_read bigint, p_write bigint, p_searches bigint) returns boolean
language plpgsql security definer set search_path to '' as $$
declare c public.spend_calls; who uuid; mon date;
begin
  if p_cost is null or p_cost < 0 or p_status not in ('done', 'cut', 'released') then raise exception 'bad_settle'; end if;
  select user_id, month into who, mon from public.spend_calls where id = p_id;
  if who is null then return false; end if;
  perform 1 from public.spend_months where user_id = who and month = mon for update;
  select * into c from public.spend_calls where id = p_id for update;
  if c.id is null or c.status not in ('held', 'expired') then return false; end if;
  update public.spend_months set
    held_micros = case when c.status = 'held' then greatest(0, held_micros - c.held_micros) else held_micros end,
    spent_micros = greatest(0, spent_micros + p_cost - case when c.status = 'expired' then c.cost_micros else 0 end)
  where user_id = who and month = mon;
  update public.spend_calls set status = p_status, cost_micros = p_cost, in_tokens = p_in, out_tokens = p_out, read_tokens = p_read, write_tokens = p_write, searches = p_searches where id = p_id;
  return true;
end $$;

create function public.spend_state(p_user uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  perform public.spend_sweep(p_user);
  return public.spend_look(p_user, date_trunc('month', now() at time zone 'America/Chicago')::date);
end $$;

-- New functions can be run by everyone unless this is said. bump_usage too: a student who could call it could use up someone
-- else's day, or hand themselves a new one with a negative amount.
revoke all on function public.spend_look(uuid, date), public.spend_sweep(uuid), public.spend_state(uuid),
  public.spend_hold(uuid, text, text, bigint, text, bigint, integer),
  public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint),
  public.bump_usage(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.spend_state(uuid),
  public.spend_hold(uuid, text, text, bigint, text, bigint, integer),
  public.spend_settle(uuid, text, bigint, bigint, bigint, bigint, bigint, bigint),
  public.bump_usage(uuid, text, bigint) to service_role;
