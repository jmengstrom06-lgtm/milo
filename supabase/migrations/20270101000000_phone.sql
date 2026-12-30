-- Aevos on iPhone: what is due, notes and Write Like Me follow the account, and the phone can give the student's own Mac work
-- (docs/phone.md, sections 3 and 4; approved by Jake, Dec 30 2026).
--
-- ORDER: 20261231000000_chats_everywhere.sql first (this one stops at once without it), then this one, then apps that use it.
-- Safe to run while older apps are in use: every row they read and write works exactly as before.
--
-- To undo (dates, notes and voices stay on every device that has them; what is in the account is gone, and phones are disconnected):
--   drop function public.spend_keep(uuid, text); drop function public.spend_take(uuid, text); drop table public.spend_left;
--   drop function public.mac_look(uuid, boolean); drop table public.mac_jobs; drop table public.mac_links;
--   drop function public.mac_jobs_write(); drop function public.mac_links_write();
--   delete from public.sync_items where kind in ('due', 'voice', 'note');
--   alter table public.sync_items drop constraint sync_items_kind_check, drop constraint sync_items_data_check;
--   alter table public.sync_items add constraint sync_items_kind_check check (kind = any (array['library', 'classes', 'gameplan', 'chat', 'work']));
--   alter table public.sync_items add constraint sync_items_data_check check (data is null or pg_column_size(data) < case when kind = 'library' then 3000000 else 600000 end);
--   (then run sync_most and sync_items_write from 20261231000000_chats_everywhere.sql again, as "create or replace function")
--   (Leave the foreign keys: an account that is deleted should take its rows with it.)

do $$ begin
  if to_regprocedure('public.sync_items_write()') is null then raise exception 'run 20261231000000_chats_everywhere.sql first'; end if;
end $$;

-- ================= Three more kinds of rows =================
alter table public.sync_items drop constraint sync_items_kind_check, drop constraint sync_items_data_check;
alter table public.sync_items add constraint sync_items_kind_check check (kind = any (array['library', 'classes', 'gameplan', 'chat', 'work', 'due', 'voice', 'note']));
alter table public.sync_items add constraint sync_items_data_check check (data is null or pg_column_size(data) < case kind when 'library' then 3000000 when 'due' then 300000 else 600000 end);

create or replace function public.sync_most(p_kind text, p_guest boolean, out most_rows bigint, out most_bytes bigint)
language sql immutable set search_path to '' as $$
  select case when p_guest then 2000 when p_kind = 'classes' then 200 when p_kind = 'due' then 2000 when p_kind = 'voice' then 2 else 20000 end::bigint,
    case when p_guest then 30000000 when p_kind in ('classes', 'voice', 'due') then 5000000 when p_kind = 'gameplan' then 30000000 else 200000000 end::bigint
$$;

-- The same as before, with the new kinds: an email account only, and a deleted note or typed date never comes back.
create or replace function public.sync_items_write() returns trigger
language plpgsql security definer set search_path to '' as $$
declare head text; gone boolean; guest boolean; most record; n bigint; b bigint; size bigint := coalesce(pg_column_size(new.data), 0); was bigint := 0;
  own constant text[] := array['chat', 'work', 'due', 'voice', 'note'];
begin
  new.synced_at := clock_timestamp();
  if tg_op = 'UPDATE' then
    -- a deleted chat never comes back, and a row stays the row it is
    if old.kind = any (own) and (new.user_id, new.kind, new.item_id) is distinct from (old.user_id, old.kind, old.item_id) then return null; end if;
    if old.deleted and not new.deleted and (old.kind in ('chat', 'work', 'note') or (old.kind = 'due' and old.item_id like 'my-%')) then return null; end if;
    if new.kind = any (own) and not old.kind = any (own) then return null; end if;
    new.rev := old.rev + 1;
    was := coalesce(pg_column_size(old.data), 0);
  else
    new.rev := 1;
  end if;
  guest := public.is_guest(new.user_id);
  if new.kind = any (own) then
    -- no email, no storage: nobody else could ever open it, and a guest account is free to make
    if guest then raise exception 'guest' using errcode = '42501'; end if;
    if new.deleted then new.data := null; end if;
    if (new.kind = 'voice' and new.item_id <> 'mine') or (new.kind = 'due' and new.item_id not in ('school', 'marks') and new.item_id !~ '^my-[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$')
      or (new.kind = 'note' and new.item_id !~ '^[A-Za-z0-9_-]{1,60}$') then raise exception 'no such row' using errcode = '22023'; end if;
    -- "forget everything" is never a moment that hasn't been yet (a device with a wrong clock would make Milo forget the days to come)
    if new.item_id = '~forgot' then new.updated := least(new.updated, (extract(epoch from clock_timestamp()) * 1000)::bigint); end if;
    -- "c1/2" is a piece of the long chat "c1": never written once that chat is deleted (and the delete waits for it)
    head := split_part(new.item_id, '/', 1);
    if new.kind = 'chat' and head <> new.item_id then
      select s.deleted into gone from public.sync_items s where s.user_id = new.user_id and s.kind = 'chat' and s.item_id = head for share;
      if gone then return null; end if;
    end if;
  end if;
  -- room (the app hears 413, keeps everything on the computer and says one line). Deleting, and making smaller, always works
  -- one at a time for one student and kind, so many at the same moment don't slip through together
  if tg_op = 'INSERT' or size > was then perform pg_advisory_xact_lock(hashtextextended('sync ' || new.kind || new.user_id::text, 0)); end if;
  if tg_op = 'INSERT' and exists (select 1 from public.sync_items s where s.user_id = new.user_id and s.kind = new.kind and s.item_id = new.item_id) then return new; end if; -- (there already: it is looked at as a change)
  if tg_op = 'INSERT' or (not new.deleted and size > was) then
    if guest and size >= 600000 then raise exception 'full' using errcode = 'PT413', detail = 'one thing'; end if;
    select * into most from public.sync_most(new.kind, guest);
    select count(*), coalesce(sum(pg_column_size(s.data)), 0) into n, b from public.sync_items s where s.user_id = new.user_id and s.kind = new.kind;
    b := b + size - was;
    if (tg_op = 'INSERT' and n >= most.most_rows * case when new.deleted then 2 else 1 end) or (not new.deleted and b > most.most_bytes) then raise exception 'full' using errcode = 'PT413', detail = new.kind; end if;
  end if;
  return new;
end $$;

-- "Delete my account" (backend/milo-account) deletes the row in auth.users last, and everything of theirs must go with it. The
-- oldest tables (profiles, usage and the like) had no rule for that, and then Postgres refuses. Found by what they are: their
-- names on live were never written down.
do $$
declare c record;
begin
  for c in select conrelid::regclass as t, conname, (select string_agg(quote_ident(a.attname), ', ' order by k.i) from unnest(conkey) with ordinality k (n, i) join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n) as cols
    from pg_constraint where contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype in ('a', 'r') and connamespace = 'public'::regnamespace
  loop
    execute format('alter table %s drop constraint %I, add constraint %I foreign key (%s) references auth.users (id) on delete cascade', c.t, c.conname, c.conname, c.cols);
  end loop;
end $$;

-- >>> spend_left
-- A deleted account that signs up again with the same email doesn't get a new month of AI. All that is kept is a mark of the email
-- (HMAC-SHA256 with a key only the server's functions have: nobody can read the email out of it, or try emails against it with
-- this database alone) and how much of the month was used. No id, no words. It goes at the next sign-up, or when the month is over.
create table public.spend_left (
  who text primary key check (who ~ '^[0-9a-f]{64}$'),
  month date not null,
  spent_micros bigint not null check (spent_micros >= 0)
);
alter table public.spend_left enable row level security;
revoke all on public.spend_left from public, anon, authenticated;
grant all on public.spend_left to service_role;
-- Right before the account is deleted (backend/milo-account). What calls that still run are holding counts as used.
create function public.spend_keep(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date;
begin
  delete from public.spend_left where month < mon;
  insert into public.spend_left (who, month, spent_micros)
    select p_who, mon, m.spent_micros + m.held_micros from public.spend_months m where m.user_id = p_user and m.month = mon and m.spent_micros + m.held_micros > 0
    on conflict (who) do update set month = excluded.month, spent_micros = greatest(public.spend_left.spent_micros, excluded.spent_micros);
end $$;
-- Before an account's first AI call (backend/milo). The larger of the two, never the sum: an account that wasn't deleted after all
-- still has its own.
create function public.spend_take(p_user uuid, p_who text) returns void
language plpgsql security definer set search_path to '' as $$
declare mon date := date_trunc('month', now() at time zone 'America/Chicago')::date; was bigint;
begin
  delete from public.spend_left where month < mon;
  delete from public.spend_left where who = p_who returning spent_micros into was;
  if was is null then return; end if;
  insert into public.spend_months (user_id, month, spent_micros) values (p_user, mon, was)
    on conflict (user_id, month) do update set spent_micros = greatest(public.spend_months.spent_micros, excluded.spent_micros);
end $$;
revoke all on function public.spend_keep(uuid, text), public.spend_take(uuid, text) from public, anon, authenticated;
grant execute on function public.spend_keep(uuid, text), public.spend_take(uuid, text) to service_role;
-- <<< spend_left

-- ================= Work on my Mac =================
-- What is here is a letter box between two devices of ONE student. It isn't what keeps them safe: every order is signed with a
-- secret that never comes here, and so is everything the Mac says back (src/main/phoneSeal.ts). Both devices sign in as the same
-- student, so this database can't tell them apart: a phone could write "seen_at" or "state". It would fool nobody but itself: a
-- phone shows only what the Mac signed, and a Mac does only what the phone signed.
-- For the same reason a claim on a code ends nobody: the server can't see if it is signed right. The Mac can, and ends the phone
-- before (every link but the new one) only then.
-- What the server does make sure of: own rows only, email accounts only, a code that is good for 5 minutes and one phone, orders are only ever added to, nothing changes once a job is over, sizes and numbers, times by the server's clock.
create table public.mac_links (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  link_id uuid not null,
  mac_name text not null default '' check (char_length(mac_name) <= 80),
  phone_name text check (char_length(phone_name) <= 80),
  -- the phone's name, signed by it: only then does the Mac call it connected
  claim jsonb check (pg_column_size(claim) < 2000),
  created_at timestamptz not null default now(),
  linked_at timestamptz,
  seen_at timestamptz,
  -- the phone has Aevos open: the Mac looks more often for a while
  phone_at timestamptz,
  ended_at timestamptz,
  primary key (user_id, link_id)
);
-- one code on a screen at most
create unique index mac_links_one_code on public.mac_links (user_id) where ended_at is null and linked_at is null;

create table public.mac_jobs (
  user_id uuid not null default auth.uid(),
  id uuid not null,
  link_id uuid not null,
  chat_id text not null check (chat_id ~ '^[A-Za-z0-9_-]{1,60}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ask jsonb not null check (jsonb_typeof(ask) = 'array' and pg_column_size(ask) < 200000),
  says jsonb check (jsonb_typeof(says) = 'object' and pg_column_size(says) < 60000),
  state text not null default 'waiting' check (state = any (array['waiting', 'got', 'working', 'asks', 'done', 'stopped', 'failed', 'refused', 'late'])),
  rev bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, link_id) references public.mac_links (user_id, link_id) on delete cascade
);
create index mac_jobs_newest on public.mac_jobs (user_id, created_at desc);
create index mac_jobs_link on public.mac_jobs (user_id, link_id);

create function public.mac_links_write() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    if public.is_guest(new.user_id) then raise exception 'guest' using errcode = '42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended('mac ' || new.user_id::text, 0));
    delete from public.mac_links l where l.user_id = new.user_id and l.ended_at < now() - interval '30 days';
    if (select count(*) from public.mac_links l where l.user_id = new.user_id) >= 200 then raise exception 'full' using errcode = 'PT413', detail = 'links'; end if;
    update public.mac_links l set ended_at = now() where l.user_id = new.user_id and l.ended_at is null and l.linked_at is null; -- (the code shown before this one)
    new.created_at := now(); new.linked_at := null; new.seen_at := null; new.phone_at := null; new.ended_at := null; new.phone_name := null; new.claim := null;
    return new;
  end if;
  if old.ended_at is not null then return null; end if; -- over is over
  new.linked_at := old.linked_at;
  if new.seen_at is distinct from old.seen_at then new.seen_at := now(); end if;
  if new.phone_at is distinct from old.phone_at then new.phone_at := now(); end if;
  if new.ended_at is not null then new.ended_at := now(); end if;
  if (new.claim, new.phone_name) is distinct from (old.claim, old.phone_name) then
    -- the code: once, and not after 5 minutes
    if old.linked_at is not null or new.claim is null or new.ended_at is not null or old.created_at < now() - interval '5 minutes' then return null; end if;
    new.linked_at := now(); new.phone_at := now();
  end if;
  if new.ended_at is not null then
    update public.mac_jobs j set state = 'stopped' where j.user_id = new.user_id and j.link_id = new.link_id and j.state in ('waiting', 'got', 'working', 'asks');
  end if;
  return new;
end $$;
create trigger mac_links_write before insert or update on public.mac_links for each row execute function public.mac_links_write();

create function public.mac_jobs_write() returns trigger
language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  if tg_op = 'INSERT' then
    if public.is_guest(new.user_id) then raise exception 'guest' using errcode = '42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended('mac jobs ' || new.user_id::text, 0));
    if exists (select 1 from public.mac_jobs j where j.user_id = new.user_id and j.id = new.id) then return new; end if; -- (there already: the key says no, or it is skipped)
    delete from public.mac_jobs j where j.user_id = new.user_id and j.created_at < now() - interval '30 days';
    if not exists (select 1 from public.mac_links l where l.user_id = new.user_id and l.link_id = new.link_id and l.linked_at is not null and l.ended_at is null) then raise exception 'not connected' using errcode = '22023'; end if;
    if jsonb_array_length(new.ask) <> 1 or new.ask -> 0 ->> 'k' is distinct from 'start' then raise exception 'not a job' using errcode = '22023'; end if;
    -- 6 open ones (one that ran out of time isn't), and 60 in a day (the Mac itself does 20)
    if (select count(*) from public.mac_jobs j where j.user_id = new.user_id and j.state in ('waiting', 'got', 'working', 'asks') and j.expires_at > now()) >= 6
      or (select count(*) from public.mac_jobs j where j.user_id = new.user_id and j.created_at > now() - interval '1 day') >= 60 then raise exception 'full' using errcode = 'PT413', detail = 'jobs'; end if;
    new.created_at := now(); new.updated_at := now(); new.rev := 1; new.says := null; new.state := 'waiting';
    new.expires_at := least(new.expires_at, now() + interval '12 hours 10 minutes');
    update public.mac_links l set phone_at = now() where l.user_id = new.user_id and l.link_id = new.link_id;
    return new;
  end if;
  if new.says is distinct from old.says and new.says is not null and (jsonb_typeof(new.says -> 'n') is distinct from 'number' or (new.says ->> 'n')::numeric not between 0 and 1000000000 or (new.says ->> 'n')::numeric % 1 <> 0) then raise exception 'bad number' using errcode = '22023'; end if;
  if old.state not in ('waiting', 'got', 'working', 'asks') then
    -- over is over. Only the Mac's last word still comes in, once: the phone ends a job here when its Stop didn't fit in the list
    if coalesce(old.says -> 'body' ->> 'state', '') in ('done', 'stopped', 'failed', 'refused', 'late') or new.ask is distinct from old.ask or new.says is not distinct from old.says
      or new.state in ('waiting', 'got', 'working', 'asks') then return null; end if;
  end if;
  if new.state = 'waiting' and old.state <> 'waiting' then return null; end if;
  if new.ask is distinct from old.ask then
    -- only ever added to: what was there is there still, in the same place
    n := jsonb_array_length(old.ask);
    if jsonb_typeof(new.ask) <> 'array' or jsonb_array_length(new.ask) not between n + 1 and 200
      or (select jsonb_agg(x.e order by x.i) from jsonb_array_elements(new.ask) with ordinality x (e, i) where x.i <= n) is distinct from old.ask then return null; end if;
  end if;
  if new.says is distinct from old.says and (new.says is null or coalesce((new.says ->> 'n')::numeric, -1) <= coalesce((old.says ->> 'n')::numeric, -1)) then return null; end if; -- (never an older word over a newer one)
  new.rev := old.rev + 1;
  new.updated_at := now();
  return new;
end $$;
create trigger mac_jobs_write before insert or update on public.mac_jobs for each row execute function public.mac_jobs_write();

alter table public.mac_links enable row level security;
alter table public.mac_jobs enable row level security;
revoke all on public.mac_links, public.mac_jobs from public, anon, authenticated;
grant select, insert (user_id, link_id, mac_name), update (phone_name, claim, seen_at, phone_at, ended_at) on public.mac_links to authenticated;
grant select, insert (user_id, id, link_id, chat_id, expires_at, ask), update (ask, says, state) on public.mac_jobs to authenticated;
create policy "mac links: see own" on public.mac_links for select to authenticated using ((select auth.uid()) = user_id);
create policy "mac links: add own" on public.mac_links for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mac links: change own" on public.mac_links for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mac jobs: see own" on public.mac_jobs for select to authenticated using ((select auth.uid()) = user_id);
create policy "mac jobs: add own" on public.mac_jobs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mac jobs: change own" on public.mac_jobs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- The Mac's one look: "I'm here" (written once in 50 seconds at most), is the phone still connected, and the open jobs. It runs as
-- the student (the rules above hold in it).
-- THE LOAD, for 1,000 connected Macs that are all on: a look every 25 seconds is 40 small calls a second, and one every 5 seconds
-- for those with a job or an open phone (say 1 in 20) adds 8. Each reads one row by its key and a handful by an index: well under a
-- millisecond. "I'm here" is about 17 one-row writes a second, to a column no index holds. An answer is about 300 letters, so a day of
-- all 1,000 is around 3.5 million calls and 1 GB. A Mac with no connected phone never asks at all.
create function public.mac_look(p_link uuid, p_here boolean) returns jsonb
language plpgsql security invoker set search_path to '' as $$
declare l public.mac_links;
begin
  if p_here then
    update public.mac_links m set seen_at = now() where m.user_id = (select auth.uid()) and m.link_id = p_link and m.ended_at is null and (m.seen_at is null or m.seen_at < now() - interval '50 seconds');
  end if;
  select * into l from public.mac_links m where m.user_id = (select auth.uid()) and m.link_id = p_link;
  if l.link_id is null then return null; end if;
  return jsonb_build_object('claim', l.claim, 'linked', l.linked_at is not null, 'ended', l.ended_at is not null, 'phone', coalesce(l.phone_at > now() - interval '10 minutes', false),
    'jobs', case when l.linked_at is null then '[]'::jsonb else (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
      select j.id, j.link_id, j.chat_id, j.created_at, j.expires_at, j.ask, j.says, j.state, j.rev from public.mac_jobs j
      where j.user_id = (select auth.uid()) and j.link_id = p_link and (j.state in ('waiting', 'got', 'working', 'asks')
        -- (ended on the account, and the Mac hasn't said its last word)
        or (j.state = 'stopped' and j.updated_at > now() - interval '1 day' and coalesce(j.says -> 'body' ->> 'state', '') not in ('done', 'stopped', 'failed', 'refused', 'late'))) order by j.created_at, j.id limit 10) x) end);
end $$;
revoke all on function public.mac_links_write(), public.mac_jobs_write(), public.mac_look(uuid, boolean) from public, anon, authenticated;
grant execute on function public.mac_look(uuid, boolean) to authenticated;
