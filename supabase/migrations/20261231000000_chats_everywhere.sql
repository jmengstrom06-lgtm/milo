-- Chats, their files and saved homework follow the student's account (approved by Jake, Dec 29 and 30 2026).
-- The rows an app reads and writes are described in docs/sync-shapes.md.
--
-- Safe to run while older apps are in use: library, classes and game plans work exactly as before. Run it BEFORE an app that
-- sends chats is given out (that app works without it too: it sees there is no "rev" column and keeps chats on the computer).
--
-- To undo (chats stay on every computer that has them; what is in the account is gone):
--   delete from public.sync_items where kind in ('chat', 'work');
--   drop trigger sync_items_write on public.sync_items; drop function public.sync_items_write();
--   drop trigger sync_items_after on public.sync_items; drop function public.sync_items_after();
--   drop index public.sync_items_user_synced;
--   alter table public.sync_items drop column rev, drop constraint sync_items_kind_check, drop constraint sync_items_data_check;
--   alter table public.sync_items add constraint sync_items_kind_check check (kind = any (array['library', 'classes', 'gameplan']));
--   alter table public.sync_items add constraint sync_items_data_check check (data is null or pg_column_size(data) < 600000) not valid;
--   (Leave the foreign key: an account that is deleted should take its rows with it.)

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

-- What the server itself makes sure of, whatever an app does. Something it won't do changes no row (the app sees "0 rows",
-- the same as when another device was first, and looks again).
create function public.sync_items_write() returns trigger
language plpgsql security definer set search_path to '' as $$
declare head text; gone boolean;
begin
  new.synced_at := clock_timestamp();
  if tg_op = 'UPDATE' then
    -- a deleted chat never comes back, and a row stays the row it is
    if old.kind in ('chat', 'work') and ((old.deleted and not new.deleted) or (new.user_id, new.kind, new.item_id) is distinct from (old.user_id, old.kind, old.item_id)) then return null; end if;
    if new.kind in ('chat', 'work') and old.kind not in ('chat', 'work') then return null; end if;
    new.rev := old.rev + 1;
  else
    new.rev := 1;
  end if;
  if new.kind in ('chat', 'work') then
    -- no email, no storage: nobody else could ever open it, and a guest account is free to make
    if public.is_guest(new.user_id) then raise exception 'guest' using errcode = '42501'; end if;
    if new.deleted then new.data := null; end if;
    -- "c1/2" is a piece of the long chat "c1": never written once that chat is deleted (and the delete waits for it)
    head := split_part(new.item_id, '/', 1);
    if new.kind = 'chat' and head <> new.item_id then
      select s.deleted into gone from public.sync_items s where s.user_id = new.user_id and s.kind = 'chat' and s.item_id = head for share;
      if gone then return null; end if;
    end if;
  end if;
  return new;
end $$;
create trigger sync_items_write before insert or update on public.sync_items for each row execute function public.sync_items_write();

-- A deleted chat takes its pieces with it.
create function public.sync_items_after() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  delete from public.sync_items s where s.user_id = new.user_id and s.kind = 'chat'
    and split_part(s.item_id, '/', 1) = new.item_id and s.item_id <> new.item_id;
  return null;
end $$;
create trigger sync_items_after after update on public.sync_items for each row when (new.kind = 'chat' and new.deleted and not old.deleted) execute function public.sync_items_after();
revoke all on function public.sync_items_write(), public.sync_items_after() from public, anon, authenticated;
