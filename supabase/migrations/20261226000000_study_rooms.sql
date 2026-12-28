-- Study rooms: two signed-in students share a short code and land in one room for one class. Both see everything in
-- the room; nobody else ever can.
--
-- How it is kept shut:
-- * Every table has row-level security. Only an ACTIVE member reads a room. A person who is waiting to be let in sees
--   one row: their own membership.
-- * Rooms, membership, codes and answers have no direct writes at all: only the functions below, which work out who
--   is asking from the sign-in token. Messages and items are added directly, a few columns only.
-- * A code is stored only as a hash, works once, and dies after 15 minutes. Codes, tries and hidden answers can't be
--   read by any app role, the service role included.
-- * Functions that change a room lock the room's row first, so "is there a place", "are you still in" and "has it
--   been revealed" can't be raced.
--
-- On the test copy ("milo-test") since Dec 28 2026, not on live. Applying it anywhere is Jake's call (schema change = high risk,
-- docs/engineering/MILO_AUTOMATION_RUNBOOK.md).
-- Tested by supabase/tests/study_rooms.test.sql (tests/studyRoomsSql.test.ts runs it on a throwaway Postgres).

-- ---- tables -----------------------------------------------------------------------------------------------------
create table public.study_rooms (
  id uuid primary key default gen_random_uuid(),
  class_name text not null check (char_length(class_name) <= 120 and btrim(class_name) <> ''),
  topic text check (topic is null or char_length(topic) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  member_left boolean not null default false -- once someone has left, no new person ever gets in to read what they wrote
);
comment on table public.study_rooms is 'Study rooms: one class, two students. Active members only; deleted when closed or empty.';

create table public.study_room_members (
  room_id uuid not null references public.study_rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40 and position('@' in display_name) = 0),
  status text not null check (status in ('waiting', 'active')),
  invited_by uuid references auth.users (id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index study_room_members_user_idx on public.study_room_members using btree (user_id);

-- One live invite per room (the primary key). Used invites are deleted.
create table public.study_room_invites (
  room_id uuid primary key references public.study_rooms (id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);

-- Every code a student enters, right or wrong (the last 10 minutes only).
create table public.study_room_code_tries (
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index study_room_code_tries_user_idx on public.study_room_code_tries using btree (user_id, created_at desc);

-- Author, name and time are filled in by a trigger, never by the app. kind 'milo' comes only from the service role.
create table public.study_room_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.study_rooms (id) on delete cascade,
  author_id uuid references auth.users (id) on delete cascade,
  author_name text not null,
  kind text not null default 'student' check (kind in ('student', 'milo')),
  body text not null check (char_length(body) <= 4000 and btrim(body) <> ''),
  created_at timestamptz not null default now(),
  check ((kind = 'student') = (author_id is not null))
);
create index study_room_messages_room_idx on public.study_room_messages using btree (room_id, created_at);

-- Things on the table. Both members can read data, so never put a member's answer (or a key to hide) in it.
create table public.study_room_items (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.study_rooms (id) on delete cascade,
  added_by uuid not null references auth.users (id) on delete cascade,
  added_by_name text not null,
  kind text not null check (kind in ('guide', 'cards', 'quiz', 'problem')),
  title text not null check (char_length(title) <= 200 and btrim(title) <> ''),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 100000),
  created_at timestamptz not null default now(),
  revealed_at timestamptz -- set once, when everyone in the room has answered
);
create index study_room_items_room_idx on public.study_room_items using btree (room_id, created_at);

create table public.study_room_answers (
  item_id uuid not null references public.study_room_items (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  answer jsonb not null check (octet_length(answer::text) <= 20000),
  answered_at timestamptz not null default now(),
  primary key (item_id, user_id)
);

alter table public.study_rooms enable row level security;
alter table public.study_room_members enable row level security;
alter table public.study_room_invites enable row level security;
alter table public.study_room_code_tries enable row level security;
alter table public.study_room_messages enable row level security;
alter table public.study_room_items enable row level security;
alter table public.study_room_answers enable row level security;

-- ---- who may read what (used by the policies; definer, so no policy ever reads its own table) ----------------------
-- The rooms the asking student is an active member of. Nobody else's.
create or replace function public.study_room_mine()
 returns setof uuid
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select m.room_id from public.study_room_members m where m.user_id = auth.uid() and m.status = 'active'
$function$;

-- May the asking student read p_owner's answer to p_item? Their own: yes. Someone else's: only once it is revealed
-- AND they have answered it themselves. The result never depends on whether p_owner has answered.
create or replace function public.study_room_sees_answer(p_item uuid, p_owner uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select exists (
    select 1 from public.study_room_items i
    join public.study_room_members m on m.room_id = i.room_id and m.user_id = auth.uid() and m.status = 'active'
    where i.id = p_item
      and (p_owner = auth.uid()
           or (i.revealed_at is not null
               and exists (select 1 from public.study_room_answers a where a.item_id = i.id and a.user_id = auth.uid())))
  )
$function$;

create policy "study rooms: members read" on public.study_rooms for select to authenticated
  using (id in (select public.study_room_mine()));
create policy "study room members: members read, own row" on public.study_room_members for select to authenticated
  using (user_id = (select auth.uid()) or room_id in (select public.study_room_mine()));
create policy "study room messages: members read" on public.study_room_messages for select to authenticated
  using (room_id in (select public.study_room_mine()));
create policy "study room messages: members add own" on public.study_room_messages for insert to authenticated
  with check (kind = 'student' and author_id = (select auth.uid()) and room_id in (select public.study_room_mine()));
create policy "study room items: members read" on public.study_room_items for select to authenticated
  using (room_id in (select public.study_room_mine()));
create policy "study room items: members add own" on public.study_room_items for insert to authenticated
  with check (added_by = (select auth.uid()) and room_id in (select public.study_room_mine()));
create policy "study room items: take back own" on public.study_room_items for delete to authenticated
  using (added_by = (select auth.uid()) and room_id in (select public.study_room_mine()));
create policy "study room answers: own, others once revealed" on public.study_room_answers for select to authenticated
  using (public.study_room_sees_answer(item_id, user_id));
-- No update policies. No policies at all on invites and tries.

-- Grants. Reading is granted column by column on purpose: that keeps Postgres's hidden row columns (xmin, xmax) out
-- of reach, which would otherwise show that the other student has just answered.
revoke all on public.study_rooms, public.study_room_members, public.study_room_invites, public.study_room_code_tries,
  public.study_room_messages, public.study_room_items, public.study_room_answers from anon, authenticated, service_role;
grant select (id, class_name, topic, created_by, created_at) on public.study_rooms to authenticated;
grant select (room_id, user_id, display_name, status, joined_at) on public.study_room_members to authenticated;
grant select (id, room_id, author_id, author_name, kind, body, created_at) on public.study_room_messages to authenticated;
grant insert (room_id, body) on public.study_room_messages to authenticated;
grant select (id, room_id, added_by, added_by_name, kind, title, data, created_at, revealed_at) on public.study_room_items to authenticated;
grant insert (room_id, kind, title, data) on public.study_room_items to authenticated;
grant delete on public.study_room_items to authenticated;
grant select (item_id, user_id, answer, answered_at) on public.study_room_answers to authenticated;
-- The milo function (service role) reads a room to help in it and adds Milo's messages. Not answers, codes or tries.
grant select on public.study_rooms, public.study_room_members, public.study_room_messages, public.study_room_items to service_role;
grant insert on public.study_room_messages to service_role;

-- ---- inside helpers (no app role can run these) --------------------------------------------------------------------
-- How many people fit in a room (a waiting person holds a place). The one place to change to allow 4.
create or replace function public.study_room_max_members()
 returns integer
 language sql
 immutable
 set search_path to ''
as $function$ select 2 $function$;

-- Text shown to another student: trimmed, and no control, invisible or text-flipping characters.
create or replace function public.study_room_plain(p_text text, p_most integer)
 returns text
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  v text := btrim(coalesce(p_text, ''), E' \t\r\n\u00a0');
begin
  if char_length(v) > p_most
     or v ~ E'[\u0001-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb]' then
    raise exception 'bad_text';
  end if;
  return v;
end $function$;

-- The name a student gives: 1 to 40 characters with a letter or number in it, never an email, never Milo's.
create or replace function public.study_room_clean_name(p_name text)
 returns text
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  v text;
begin
  begin
    v := public.study_room_plain(p_name, 40);
  exception when raise_exception then
    raise exception 'bad_name';
  end;
  -- (letters spelled out: what counts as one must not depend on the database's language)
  if v !~ E'[A-Za-z0-9\u00c0-\U0010ffff]' or v ~ E'[@\uff20\ufe6b]' or lower(regexp_replace(v, E'[^A-Za-z0-9\u00c0-\U0010ffff]', '', 'g')) = 'milo' then
    raise exception 'bad_name';
  end if;
  return v;
end $function$;

-- The hash of a code as typed: capitals and anything that is not a letter or number don't matter.
create or replace function public.study_room_code_hash(p_code text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select encode(sha256(convert_to(upper(regexp_replace(left(coalesce(p_code, ''), 40), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex')
$function$;

-- One lock per student: for the tries count and the rooms-per-student cap. Always taken before a room's lock.
create or replace function public.study_room_lock_user()
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext('study_room:' || v_me::text));
  return v_me;
end $function$;

-- Lock the room and make sure the asking student is active in it NOW (checked after the wait for the lock). A room that
-- doesn't exist gives the same error as someone else's.
create or replace function public.study_room_enter(p_room uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform 1 from public.study_rooms r where r.id = p_room for update;
  if not exists (select 1 from public.study_room_members m
                 where m.room_id = p_room and m.user_id = auth.uid() and m.status = 'active') then
    raise exception 'not_in_room';
  end if;
  return auth.uid();
end $function$;

-- Count this try, then look the code up. Returns {ok, room_id} or the error to pass on. Never raises after counting:
-- an error would undo the count. (An unknown user id fails on the tries table before any code is looked at.)
create or replace function public.study_room_try_code(p_code text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_lock_user();
  v_room uuid;
begin
  delete from public.study_room_code_tries t where t.user_id = v_me and t.created_at <= clock_timestamp() - interval '10 minutes';
  if (select count(*) from public.study_room_code_tries t where t.user_id = v_me) >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_tries');
  end if;
  insert into public.study_room_code_tries (user_id) values (v_me);
  select i.room_id into v_room from public.study_room_invites i
    where i.code_hash = public.study_room_code_hash(p_code) and i.expires_at > clock_timestamp();
  if v_room is null then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  if exists (select 1 from public.study_room_members m where m.room_id = v_room and m.user_id = v_me) then
    return jsonb_build_object('ok', false, 'error', 'already_in_room');
  end if;
  return jsonb_build_object('ok', true, 'room_id', v_room);
end $function$;

-- Reveal every quiz or problem that all active members (two or more) have answered. Never un-reveals.
create or replace function public.study_room_reveal(p_room uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if (select count(*) from public.study_room_members m where m.room_id = p_room and m.status = 'active') < 2 then
    return;
  end if;
  update public.study_room_items i set revealed_at = clock_timestamp()
    where i.room_id = p_room and i.revealed_at is null and i.kind in ('quiz', 'problem')
      and not exists (
        select 1 from public.study_room_members m
        where m.room_id = p_room and m.status = 'active'
          and not exists (select 1 from public.study_room_answers a where a.item_id = i.id and a.user_id = m.user_id));
end $function$;

-- ---- triggers ---------------------------------------------------------------------------------------------------
create or replace function public.study_room_message_added()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if new.kind = 'milo' then -- service role only: students have no right to the kind column
    perform 1 from public.study_rooms r where r.id = new.room_id for update;
    if not found then raise exception 'not_in_room'; end if;
    new.author_id := null;
    new.author_name := 'Milo';
  else
    new.author_id := public.study_room_enter(new.room_id);
    select m.display_name into new.author_name from public.study_room_members m
      where m.room_id = new.room_id and m.user_id = new.author_id;
  end if;
  if (select count(*) from public.study_room_messages x where x.room_id = new.room_id) >= 5000 then
    raise exception 'too_many_messages';
  end if;
  new.created_at := clock_timestamp(); -- set under the room's lock, so "newer than the last one I have" never skips one
  return new;
end $function$;
create trigger study_room_message_added before insert on public.study_room_messages
  for each row execute function public.study_room_message_added();

create or replace function public.study_room_item_added()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  new.added_by := public.study_room_enter(new.room_id);
  select m.display_name into new.added_by_name from public.study_room_members m
    where m.room_id = new.room_id and m.user_id = new.added_by;
  if (select count(*) from public.study_room_items x where x.room_id = new.room_id) >= 200 then
    raise exception 'too_many_items';
  end if;
  new.created_at := clock_timestamp();
  return new;
end $function$;
create trigger study_room_item_added before insert on public.study_room_items
  for each row execute function public.study_room_item_added();

-- An active member is gone (left, or their account was deleted): drop the code, whoever is waiting, and
-- their answers nobody has seen yet. From now on nobody new can join: the one who stayed starts a new room instead. If nobody active is left, delete the room and everything in it.
create or replace function public.study_room_member_gone()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform 1 from public.study_rooms r where r.id = old.room_id for update;
  if not found then return null; end if; -- the whole room is being deleted
  if not exists (select 1 from public.study_room_members m where m.room_id = old.room_id and m.status = 'active') then
    delete from public.study_rooms r where r.id = old.room_id;
    return null;
  end if;
  update public.study_rooms r set member_left = true where r.id = old.room_id;
  delete from public.study_room_invites i where i.room_id = old.room_id;
  delete from public.study_room_members m where m.room_id = old.room_id and m.status = 'waiting';
  delete from public.study_room_answers a using public.study_room_items i
    where a.item_id = i.id and i.room_id = old.room_id and i.revealed_at is null and a.user_id = old.user_id;
  perform public.study_room_reveal(old.room_id);
  return null;
end $function$;
create trigger study_room_member_gone after delete on public.study_room_members
  for each row when (old.status = 'active') execute function public.study_room_member_gone();

-- ---- what the app calls -------------------------------------------------------------------------------------------
-- Make a room; the creator is its first member. At most 10 rooms per student (waiting counts).
create or replace function public.study_room_create(p_class_name text, p_topic text, p_display_name text)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_lock_user();
  v_name text := public.study_room_clean_name(p_display_name);
  v_room uuid;
begin
  if (select count(*) from public.study_room_members m where m.user_id = v_me) >= 10 then
    raise exception 'too_many_rooms';
  end if;
  insert into public.study_rooms (class_name, topic, created_by)
    values (public.study_room_plain(p_class_name, 120), nullif(public.study_room_plain(p_topic, 200), ''), v_me) returning id into v_room;
  insert into public.study_room_members (room_id, user_id, display_name, status) values (v_room, v_me, v_name, 'active');
  return v_room;
end $function$;

-- Make a code for a room: {code, expires_at}. Cancels the room's old code. The code is shown this once.
create or replace function public.study_room_invite(p_room uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_enter(p_room);
  v_letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- 31: no 0/O, 1/I/L (same as src/main/roomCode.ts)
  v_code text;
  v_byte integer;
  v_expires timestamptz := clock_timestamp() + interval '15 minutes';
begin
  if (select r.member_left from public.study_rooms r where r.id = p_room) then raise exception 'someone_left'; end if;
  if (select count(*) from public.study_room_members m where m.room_id = p_room) >= public.study_room_max_members() then
    raise exception 'room_full';
  end if;
  delete from public.study_room_invites i where i.room_id = p_room;
  loop
    v_code := '';
    while char_length(v_code) < 6 loop
      -- gen_random_uuid() is Postgres's secure random source; its first byte is fully random. 248 = 8 x 31: no bias.
      v_byte := get_byte(uuid_send(gen_random_uuid()), 0);
      if v_byte < 248 then v_code := v_code || substr(v_letters, v_byte % 31 + 1, 1); end if;
    end loop;
    insert into public.study_room_invites (room_id, code_hash, created_by, expires_at)
      values (p_room, public.study_room_code_hash(v_code), v_me, v_expires) on conflict (code_hash) do nothing;
    exit when found; -- else another room has this very code: draw again
  end loop;
  return jsonb_build_object('code', v_code, 'expires_at', v_expires);
end $function$;

-- Look before joining: {ok, class_name, topic, inviter_name}. Changes nothing (but counts as a try).
-- Else {ok: false, error}: bad_code (wrong, used or expired: always the same), too_many_tries, already_in_room.
create or replace function public.study_room_preview(p_code text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v jsonb := public.study_room_try_code(p_code);
  v_seen jsonb;
begin
  if not (v ->> 'ok')::boolean then return v; end if;
  select jsonb_build_object('ok', true, 'class_name', r.class_name, 'topic', r.topic, 'inviter_name', m.display_name) into v_seen
    from public.study_rooms r
    join public.study_room_invites i on i.room_id = r.id
    join public.study_room_members m on m.room_id = r.id and m.user_id = i.created_by
    where r.id = (v ->> 'room_id')::uuid;
  return coalesce(v_seen, jsonb_build_object('ok', false, 'error', 'bad_code'));
end $function$;

-- Use the code: {ok, room_id, status: 'waiting'}. The student reads nothing until the inviter accepts.
-- Same errors as the preview, plus too_many_rooms and name_taken (the code is then not used up).
create or replace function public.study_room_join(p_code text, p_display_name text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_name text := public.study_room_clean_name(p_display_name); -- before the code, so a bad name says nothing about it
  v jsonb := public.study_room_try_code(p_code);
  v_room uuid := (v ->> 'room_id')::uuid;
  v_inviter uuid;
begin
  if not (v ->> 'ok')::boolean then return v; end if;
  if (select count(*) from public.study_room_members m where m.user_id = auth.uid()) >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_rooms');
  end if;
  -- lock the room, then look again: someone may have used the code while we waited
  perform 1 from public.study_rooms r where r.id = v_room for update;
  select i.created_by into v_inviter from public.study_room_invites i
    where i.room_id = v_room and i.code_hash = public.study_room_code_hash(p_code) and i.expires_at > clock_timestamp();
  if v_inviter is null
     or (select count(*) from public.study_room_members m where m.room_id = v_room) >= public.study_room_max_members() then
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  if exists (select 1 from public.study_room_members m where m.room_id = v_room and lower(m.display_name) = lower(v_name)) then
    return jsonb_build_object('ok', false, 'error', 'name_taken'); -- two people with one name; the code still works
  end if;
  delete from public.study_room_invites i where i.room_id = v_room;
  insert into public.study_room_members (room_id, user_id, display_name, status, invited_by)
    values (v_room, auth.uid(), v_name, 'waiting', v_inviter);
  return jsonb_build_object('ok', true, 'room_id', v_room, 'status', 'waiting');
end $function$;

-- The inviter (only) lets the waiting person in.
create or replace function public.study_room_accept(p_room uuid, p_user uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_enter(p_room);
begin
  if not exists (select 1 from public.study_room_members m
                 where m.room_id = p_room and m.user_id = p_user and m.status = 'waiting' and m.invited_by = v_me) then
    raise exception 'not_waiting';
  end if;
  if (select count(*) from public.study_room_members m where m.room_id = p_room and m.status = 'active') >= public.study_room_max_members() then
    raise exception 'room_full';
  end if;
  update public.study_room_members m set status = 'active', joined_at = clock_timestamp()
    where m.room_id = p_room and m.user_id = p_user;
end $function$;

-- The inviter (only) turns the waiting person away.
create or replace function public.study_room_decline(p_room uuid, p_user uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_enter(p_room);
begin
  delete from public.study_room_members m
    where m.room_id = p_room and m.user_id = p_user and m.status = 'waiting' and m.invited_by = v_me;
  if not found then raise exception 'not_waiting'; end if;
end $function$;

-- Leave (or stop waiting). Access ends at once; the last one out deletes the room (trigger above).
create or replace function public.study_room_leave(p_room uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform 1 from public.study_rooms r where r.id = p_room for update;
  delete from public.study_room_members m where m.room_id = p_room and m.user_id = auth.uid();
  if not found then raise exception 'not_in_room'; end if;
end $function$;

-- The creator (while still in it) closes the room: everything in it is deleted for everyone.
create or replace function public.study_room_close(p_room uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_enter(p_room);
begin
  delete from public.study_rooms r where r.id = p_room and r.created_by = v_me;
  if not found then raise exception 'not_creator'; end if;
end $function$;

-- Answer a quiz or problem. True = revealed, both answers can be read now. False = the other one hasn't answered yet;
-- until then the answer can still be changed.
create or replace function public.study_room_answer(p_item uuid, p_answer jsonb)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_room uuid;
  v_me uuid;
  v_kind text;
  v_revealed timestamptz;
begin
  select i.room_id into v_room from public.study_room_items i where i.id = p_item;
  v_me := public.study_room_enter(v_room);
  select i.kind, i.revealed_at into v_kind, v_revealed from public.study_room_items i where i.id = p_item;
  if v_kind is null then raise exception 'not_in_room'; end if; -- taken back while we waited
  if v_kind not in ('quiz', 'problem') then raise exception 'not_answerable'; end if;
  if p_answer is null or octet_length(p_answer::text) > 20000 then raise exception 'bad_answer'; end if;
  if v_revealed is not null
     and exists (select 1 from public.study_room_answers a where a.item_id = p_item and a.user_id = v_me) then
    raise exception 'already_revealed';
  end if;
  begin
    insert into public.study_room_answers (item_id, user_id, answer) values (p_item, v_me, p_answer)
      on conflict (item_id, user_id) do update set answer = excluded.answer, answered_at = now();
  exception when foreign_key_violation then
    raise exception 'not_in_room'; -- taken back this very moment
  end;
  perform public.study_room_reveal(v_room);
  return (select i.revealed_at is not null from public.study_room_items i where i.id = p_item);
end $function$;

-- ---- who can run what ---------------------------------------------------------------------------------------------
revoke all on function
  public.study_room_mine(), public.study_room_sees_answer(uuid, uuid), public.study_room_max_members(),
  public.study_room_plain(text, integer), public.study_room_clean_name(text), public.study_room_code_hash(text), public.study_room_lock_user(),
  public.study_room_enter(uuid), public.study_room_try_code(text), public.study_room_reveal(uuid),
  public.study_room_message_added(), public.study_room_item_added(), public.study_room_member_gone(),
  public.study_room_create(text, text, text), public.study_room_invite(uuid), public.study_room_preview(text),
  public.study_room_join(text, text), public.study_room_accept(uuid, uuid), public.study_room_decline(uuid, uuid),
  public.study_room_leave(uuid), public.study_room_close(uuid), public.study_room_answer(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  public.study_room_mine(), public.study_room_sees_answer(uuid, uuid), -- the policies need these two
  public.study_room_create(text, text, text), public.study_room_invite(uuid), public.study_room_preview(text),
  public.study_room_join(text, text), public.study_room_accept(uuid, uuid), public.study_room_decline(uuid, uuid),
  public.study_room_leave(uuid), public.study_room_close(uuid), public.study_room_answer(uuid, jsonb)
  to authenticated;
