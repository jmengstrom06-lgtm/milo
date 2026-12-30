-- Chats, their files and saved homework follow the student's account (approved by Jake, Dec 29 and 30 2026).
-- The rows an app reads and writes are described in docs/sync-shapes.md.
--
-- ORDER: 20261230000000_spend_limits.sql first (this one uses its is_guest, and stops at once without it), then this one, then
-- an app that sends chats.
--
-- Safe to run while older apps are in use: library, classes and game plans work exactly as before. Run it BEFORE an app that
-- sends chats is given out (that app works without it too: it sees there is no "rev" column and keeps chats on the computer).
--
-- To undo (chats stay on every computer that has them; what is in the account is gone):
--   delete from public.sync_items where kind in ('chat', 'work');
--   drop trigger sync_items_write on public.sync_items; drop function public.sync_items_write();
--   drop trigger sync_items_after on public.sync_items; drop function public.sync_items_after(); drop function public.sync_most(text, boolean);
--   drop index public.sync_items_user_synced;
--   alter table public.sync_items drop column rev, drop constraint sync_items_kind_check, drop constraint sync_items_data_check;
--   alter table public.sync_items add constraint sync_items_kind_check check (kind = any (array['library', 'classes', 'gameplan']));
--   alter table public.sync_items add constraint sync_items_data_check check (data is null or pg_column_size(data) < 600000) not valid;
--   (Leave the foreign key: an account that is deleted should take its rows with it.)

do $$ begin
  if to_regprocedure('public.is_guest(uuid)') is null then raise exception 'run 20261230000000_spend_limits.sql first'; end if;
end $$;

-- The two checks are found by what they say: their names on the live project were never written down.
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.sync_items'::regclass and contype = 'c'
    and (pg_get_constraintdef(oid) like '%gameplan%' or pg_get_constraintdef(oid) like '%pg_column_size%')
  loop
    execute format('alter table public.sync_items drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.sync_items add constraint sync_items_kind_check check (kind = any (array['library', 'classes', 'gameplan', 'chat', 'work']));
-- (a paper or slides with pictures in it is up to 1.4 million letters in the app, and never fitted: what Milo made in a chat
-- has to be there on the other device too)
alter table public.sync_items add constraint sync_items_data_check check (data is null or pg_column_size(data) < case when kind = 'library' then 3000000 else 600000 end);

-- An account that is deleted takes its rows with it. (What the foreign key did on live was never written down.)
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.sync_items'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass
  loop
    execute format('alter table public.sync_items drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.sync_items add constraint sync_items_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;

-- rev: how many times this row was written. An app writes a chat only over the rev it has read ("... and rev = 7"), so two
-- devices never write over each other. synced_at: the server's clock at the last write, to ask only for what is new.
alter table public.sync_items add column rev bigint not null default 1;
create index sync_items_user_synced on public.sync_items (user_id, kind, synced_at);

-- How much one student may keep, for each kind: far more than anyone needs, so an account is never free storage for something
-- else. (rows, bytes as they are stored; deleted rows may be twice as many, so deleting always works.)
create function public.sync_most(p_kind text, p_guest boolean, out most_rows bigint, out most_bytes bigint)
language sql immutable set search_path to '' as $$
  select case when p_guest then 2000 when p_kind = 'classes' then 200 else 20000 end::bigint,
    case when p_guest then 30000000 when p_kind = 'classes' then 5000000 when p_kind = 'gameplan' then 30000000 else 200000000 end::bigint
$$;

-- What the server itself makes sure of, whatever an app does. Something it won't do changes no row (the app sees "0 rows",
-- the same as when another device was first, and looks again).
create function public.sync_items_write() returns trigger
language plpgsql security definer set search_path to '' as $$
declare head text; gone boolean; guest boolean; most record; n bigint; b bigint; size bigint := coalesce(pg_column_size(new.data), 0); was bigint := 0;
begin
  new.synced_at := clock_timestamp();
  if tg_op = 'UPDATE' then
    -- a deleted chat never comes back, and a row stays the row it is
    if old.kind in ('chat', 'work') and ((old.deleted and not new.deleted) or (new.user_id, new.kind, new.item_id) is distinct from (old.user_id, old.kind, old.item_id)) then return null; end if;
    if new.kind in ('chat', 'work') and old.kind not in ('chat', 'work') then return null; end if;
    new.rev := old.rev + 1;
    was := coalesce(pg_column_size(old.data), 0);
  else
    new.rev := 1;
  end if;
  guest := public.is_guest(new.user_id);
  if new.kind in ('chat', 'work') then
    -- no email, no storage: nobody else could ever open it, and a guest account is free to make
    if guest then raise exception 'guest' using errcode = '42501'; end if;
    if new.deleted then new.data := null; end if;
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
create trigger sync_items_write before insert or update on public.sync_items for each row execute function public.sync_items_write();

-- A deleted chat takes its pieces with it, also when its own row was never there before (the app was cut off halfway).
create function public.sync_items_after() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  delete from public.sync_items s where s.user_id = new.user_id and s.kind = 'chat'
    and split_part(s.item_id, '/', 1) = new.item_id and s.item_id <> new.item_id;
  return null;
end $$;
create trigger sync_items_after after insert or update on public.sync_items for each row when (new.kind = 'chat' and new.deleted) execute function public.sync_items_after();
revoke all on function public.sync_items_write(), public.sync_items_after(), public.sync_most(text, boolean) from public, anon, authenticated;

-- ================= Files in a chat =================
-- A private bucket. Every file has a folder of its own: <the student's id>/<the file's id>/original (the file itself) and
-- /kept.json (its words and small pictures, so Milo can answer about it anywhere). A student reads, adds and deletes only in
-- their own folder, and nothing is ever written over (there is no update rule).
--
-- The total is counted here, not in the app: a file may only be put up after chat_file_start said "ok", which looks at the real
-- sizes of what is there. While a file is on its way it counts as the most it could be (40 MB), so starting many at once
-- gives no extra room. THE ONE NUMBER is in chat_files_most().
--
-- Deleting: the app asks which files no chat uses any more (chat_files_spare), deletes those through the Storage API (deleting
-- the rows alone would leave the files behind), then says so (chat_file_gone). A crash in between is finished by the next
-- look, from any device. Deleting an ACCOUNT must do the same first, on the server: see docs/sync-shapes.md.
--
-- To undo this part (first, before the part at the top). Empty the bucket in the dashboard (Storage, chat-files, Empty bucket), then:
--   drop policy "chat files: read own" on storage.objects; drop policy "chat files: add own" on storage.objects; drop policy "chat files: delete own" on storage.objects;
--   drop function public.chat_file_may(text); drop function public.chat_file_start(uuid, bigint); drop function public.chat_file_done(uuid);
--   drop function public.chat_files_spare(); drop function public.chat_file_gone(uuid[]); drop function public.chat_files_most();
--   drop table public.chat_files;
--   and delete the empty bucket "chat-files" in the dashboard.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('chat-files', 'chat-files', false, 20971520, array[
  'application/json', 'application/pdf', 'application/msword', 'application/rtf', 'application/vnd.oasis.opendocument.text',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain', 'text/csv',
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/tiff', 'image/bmp']);

create table public.chat_files (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  created_at timestamptz not null default now(),
  -- on its way until then; null: all of it is there
  open_until timestamptz,
  primary key (user_id, id)
);
alter table public.chat_files enable row level security;
revoke all on public.chat_files from public, anon, authenticated;
grant select on public.chat_files to authenticated;
create policy "chat files: see own" on public.chat_files for select to authenticated using ((select auth.uid()) = user_id);

create function public.chat_files_most() returns bigint language sql immutable set search_path to '' as $$ select 500000000::bigint $$;

-- May this file be put up now? ok; have: it is there already; full: no room; no_chat: no chat on the account uses it (yet).
create function public.chat_file_start(p_id uuid, p_bytes bigint) returns text
language plpgsql security definer set search_path to '' as $$
declare me uuid := auth.uid(); used bigint; going integer; f public.chat_files;
begin
  if me is null or public.is_guest(me) then return 'guest'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat_files ' || me::text, 0));
  if not exists (select 1 from public.sync_items s where s.user_id = me and s.kind = 'chat' and not s.deleted
    and s.data -> 'files' @> jsonb_build_array(jsonb_build_object('id', p_id::text))) then return 'no_chat'; end if;
  select * into f from public.chat_files c where c.user_id = me and c.id = p_id;
  if f.id is not null and f.open_until is null and exists (select 1 from storage.objects o where o.bucket_id = 'chat-files' and o.name = me::text || '/' || p_id::text || '/kept.json') then return 'have'; end if;
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 20971520)), 0) into used from storage.objects o where o.bucket_id = 'chat-files' and o.name like me::text || '/%';
  select count(*) into going from public.chat_files c where c.user_id = me and c.id <> p_id and c.open_until > now();
  if used + going * 40000000::bigint + least(greatest(coalesce(p_bytes, 0), 0), 41943040) > public.chat_files_most()
    or (select count(*) from public.chat_files c where c.user_id = me) >= 5000 then return 'full'; end if;
  insert into public.chat_files (user_id, id, open_until) values (me, p_id, now() + interval '1 hour')
    on conflict (user_id, id) do update set open_until = excluded.open_until;
  return 'ok';
end $$;

-- All of it is there. False: it isn't, or its chat was deleted meanwhile (then the app deletes what it put up).
create function public.chat_file_done(p_id uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from storage.objects o where o.bucket_id = 'chat-files' and o.name = me::text || '/' || p_id::text || '/kept.json') then return false; end if;
  if not exists (select 1 from public.sync_items s where s.user_id = me and s.kind = 'chat' and not s.deleted
    and s.data -> 'files' @> jsonb_build_array(jsonb_build_object('id', p_id::text))) then return false; end if;
  update public.chat_files c set open_until = null where c.user_id = me and c.id = p_id;
  return found;
end $$;

-- Their files that no chat of theirs uses.
create function public.chat_files_spare() returns uuid[]
language sql stable security definer set search_path to '' as $$
  with used as (select distinct f ->> 'id' as id from public.sync_items s
      cross join lateral jsonb_array_elements(case when jsonb_typeof(s.data -> 'files') = 'array' then s.data -> 'files' else '[]'::jsonb end) f
      where s.user_id = auth.uid() and s.kind = 'chat' and not s.deleted),
    there as (select c.id::text as id from public.chat_files c where c.user_id = auth.uid()
      union select split_part(o.name, '/', 2) from storage.objects o where o.bucket_id = 'chat-files' and o.name like auth.uid()::text || '/%')
  select coalesce(array_agg(t.id::uuid), '{}') from there t where t.id ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' and not exists (select 1 from used u where u.id = t.id)
$$;

-- They are deleted: true for each that really is (nothing of it is left in the bucket).
create function public.chat_file_gone(p_ids uuid[]) returns uuid[]
language sql security definer set search_path to '' as $$
  with d as (delete from public.chat_files c where c.user_id = auth.uid() and c.id = any (p_ids)
    and not exists (select 1 from storage.objects o where o.bucket_id = 'chat-files' and o.name like auth.uid()::text || '/' || c.id::text || '/%') returning c.id)
  select coalesce(array_agg(d.id), '{}') from d
$$;

-- May this very name be added? Only their own folder, only the two names a file has, and only while chat_file_start's ok holds.
create function public.chat_file_may(p_name text) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}/(original|kept\.json)$'
    and split_part(p_name, '/', 1) = auth.uid()::text and not public.is_guest(auth.uid())
    and exists (select 1 from public.chat_files c where c.user_id = auth.uid() and c.id::text = split_part(p_name, '/', 2) and c.open_until > now())
$$;
revoke all on function public.chat_files_most(), public.chat_file_start(uuid, bigint), public.chat_file_done(uuid), public.chat_files_spare(), public.chat_file_gone(uuid[]), public.chat_file_may(text) from public, anon, authenticated;
grant execute on function public.chat_file_start(uuid, bigint), public.chat_file_done(uuid), public.chat_files_spare(), public.chat_file_gone(uuid[]), public.chat_file_may(text) to authenticated;

create policy "chat files: read own" on storage.objects for select to authenticated using (bucket_id = 'chat-files' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "chat files: add own" on storage.objects for insert to authenticated with check (bucket_id = 'chat-files' and public.chat_file_may(name));
create policy "chat files: delete own" on storage.objects for delete to authenticated using (bucket_id = 'chat-files' and split_part(name, '/', 1) = (select auth.uid())::text);
