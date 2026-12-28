-- Attacks on the study room (migration 20261226000000_study_rooms.sql).
-- Runs on a throwaway Postgres after supabase-shim.sql and the migration (tests/studyRoomsSql.test.ts).
-- Every check raises on failure; the last line prints the pass marker the unit test looks for.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create extension dblink; -- second and third connections, for the real races at the end

create schema t;
grant usage on schema t to anon, authenticated, service_role;

-- t.fails(sql, pattern): the statement must raise an error whose message matches pattern.
create function t.fails(q text, pattern text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlerrm !~* pattern then
      raise exception 'expected error like "%" from [%], got "%"', pattern, left(q, 300), sqlerrm;
    end if;
    return;
  end;
  raise exception 'expected an error like "%" but this worked: %', pattern, left(q, 300);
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
create function t.is(got text, want text, what text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception '%: got %, wanted %', what, got, want; end if;
end $$;
-- act as a signed-in student: 'a' .. 'f' (what PostgREST does with a student's token)
create function t.uid(who text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000000000' || who)::uuid
$$;
create function t.be(who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.uid(who), 'role', 'authenticated')::text, false);
end $$;
-- everything the current student can see of a room, in all five readable tables
create function t.sees(room uuid) returns bigint language sql as $$
  select (select count(*) from public.study_rooms where id = room)
       + (select count(*) from public.study_room_members where room_id = room)
       + (select count(*) from public.study_room_messages where room_id = room)
       + (select count(*) from public.study_room_items where room_id = room)
       + (select count(*) from public.study_room_answers)
$$;
grant execute on all functions in schema t to anon, authenticated, service_role;

insert into auth.users (id, email) select t.uid(w), w || '@test.invalid' from unnest(array['a','b','c','d','e','f']) w;

-- ---- the catalog: RLS on, nothing open that should not be ---------------------------------------------------------
select t.eq((select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'study_room%'), 7, 'seven tables');
select t.eq((select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'study_room%' and not relrowsecurity), 0, 'row-level security on all of them');
select t.eq((select count(*) from pg_policies where tablename like 'study_room%' and cmd in ('UPDATE', 'ALL')), 0, 'no update policy anywhere');
select t.eq((select count(*) from pg_class c, unnest(array['select','insert','update','references']) p
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'study_room%'
    and has_any_column_privilege('anon', c.oid, p)), 0, 'anon has no column rights');
select t.eq((select count(*) from pg_class c, unnest(array['anon','authenticated']) r, unnest(array['select','insert','update','delete','truncate','references','trigger']) p
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'study_room%'
    and has_table_privilege(r, c.oid, p) and not (r = 'authenticated' and p = 'delete' and c.relname = 'study_room_items')), 0, 'no table-wide rights but deleting items');
select t.is((select string_agg(c.relname || '.' || a.attname, ' ' order by c.relname, a.attname) from pg_class c join pg_attribute a on a.attrelid = c.oid
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'study_room%' and a.attnum > 0 and not a.attisdropped
    and has_column_privilege('authenticated', c.oid, a.attnum, 'insert')),
  'study_room_items.data study_room_items.kind study_room_items.room_id study_room_items.title study_room_messages.body study_room_messages.room_id', 'the only columns a student can write');
select t.eq((select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'study_room%' and has_any_column_privilege('authenticated', c.oid, 'update')), 0, 'a student can update no column');
select t.eq((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'study_room%' and (prosecdef and proconfig is distinct from array['search_path=""'])), 0, 'every definer function pins search_path');
select t.eq((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'study_room%' and has_function_privilege('anon', oid, 'execute')), 0, 'anon (and public) can run none');
select t.is((select string_agg(proname, ' ' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'study_room%' and has_function_privilege('authenticated', oid, 'execute')),
  'study_room_accept study_room_answer study_room_close study_room_create study_room_decline study_room_invite study_room_join study_room_leave study_room_mine study_room_preview study_room_sees_answer', 'the only functions a student can run');

-- ---- A makes a room ---------------------------------------------------------------------------------------------
set role authenticated;
select t.be('a');
select t.fails($q$select public.study_room_create('Geology', null, '')$q$, 'bad_name');
select t.fails($q$select public.study_room_create('Geology', null, null)$q$, 'bad_name');
select t.fails($q$select public.study_room_create('Geology', null, E' \t\n ')$q$, 'bad_name');
select t.fails(format('select public.study_room_create(%L, null, %L)', 'Geology', repeat('n', 41)), 'bad_name');
select t.fails($q$select public.study_room_create('Geology', null, 'jake@tcu.edu')$q$, 'bad_name');
select t.fails($q$select public.study_room_create('  ', null, 'Ann')$q$, 'check constraint|null value');
select t.fails(format('select public.study_room_create(%L, null, %L)', repeat('c', 121), 'Ann'), 'bad_text');
select public.study_room_create('Geology', 'Midterm 2', '  Ann ') as room \gset
select t.is((select class_name || '/' || topic from public.study_rooms), 'Geology/Midterm 2', 'A sees the room');
select t.is((select display_name || '/' || status from public.study_room_members), 'Ann/active', 'A is the member');

insert into public.study_room_messages (room_id, body) values (:'room', 'hello from A');
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'quiz', 'Quiz 1', '{"q":"What is basalt?"}') returning id as quiz \gset
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'guide', 'Guide', '{}') returning id as guide \gset

-- ---- a third user and anon, knowing the ids ---------------------------------------------------------------------
select t.be('c');
select t.eq(t.sees(:'room'), 0, 'C sees nothing');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'not_in_room');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'quiz', 'x', '{}'), 'not_in_room');
-- a room that does not exist gives the very same answer (no "does it exist" probe)
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', gen_random_uuid(), 'x'), '^not_in_room$');
select t.fails(format('select public.study_room_invite(%L)', :'room'), '^not_in_room$');
select t.fails(format('select public.study_room_invite(%L)', gen_random_uuid()), '^not_in_room$');
select t.fails(format('select public.study_room_leave(%L)', :'room'), '^not_in_room$');
select t.fails(format('select public.study_room_close(%L)', :'room'), '^not_in_room$');
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('c')), '^not_in_room$');
select t.fails(format('select public.study_room_decline(%L, %L)', :'room', t.uid('a')), '^not_in_room$');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"x"'), '^not_in_room$');
select t.fails(format('select public.study_room_answer(%L, %L)', gen_random_uuid(), '"x"'), '^not_in_room$');
select t.eq(t.rows(format('delete from public.study_room_items where id = %L', :'quiz')), 0, 'C deletes nothing');
-- writing membership or rooms directly
select t.fails(format('insert into public.study_room_members (room_id, user_id, display_name, status) values (%L, %L, %L, %L)', :'room', t.uid('c'), 'C', 'active'), 'permission denied');
select t.fails($q$insert into public.study_rooms (class_name) values ('x')$q$, 'permission denied');
select t.fails($q$update public.study_rooms set class_name = 'x'$q$, 'permission denied');
select t.fails($q$delete from public.study_rooms$q$, 'permission denied');
select t.fails($q$truncate public.study_room_messages$q$, 'permission denied');

reset role;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select t.fails('select * from public.' || x, 'permission denied') from unnest(array['study_rooms','study_room_members','study_room_messages','study_room_items','study_room_answers','study_room_invites','study_room_code_tries']) x;
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'permission denied');
select t.fails($q$select public.study_room_create('x', null, 'x')$q$, 'permission denied');
select t.fails($q$select public.study_room_preview('ABCDEF')$q$, 'permission denied');
select t.fails($q$select public.study_room_join('ABCDEF', 'x')$q$, 'permission denied');
-- a signed-in role with no user id
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', false);
select t.eq(t.sees(:'room'), 0, 'no user id sees nothing');
select t.fails($q$select public.study_room_create('x', null, 'x')$q$, 'not_signed_in');
select t.fails($q$select public.study_room_preview('ABCDEF')$q$, 'not_signed_in');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'not_in_room');

-- ---- codes ------------------------------------------------------------------------------------------------------
select t.be('a');
select public.study_room_invite(:'room') ->> 'code' as old_code \gset
select t.eq((:'old_code' ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$')::int, 1, 'code shape');
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.fails('select * from public.study_room_invites', 'permission denied');
select t.fails('select code_hash from public.study_room_invites', 'permission denied');
select t.fails('select count(*) from public.study_room_invites', 'permission denied');
select t.fails('select * from public.study_room_code_tries', 'permission denied');
select t.fails('delete from public.study_room_code_tries', 'permission denied');
select t.fails($q$select public.study_room_code_hash('ABCDEF')$q$, 'permission denied');
-- the inviter's own code does not use it up
select t.is(public.study_room_preview(:'code') ->> 'error', 'already_in_room', 'A previews own code');
select t.is(public.study_room_join(:'code', 'Ann') ->> 'error', 'already_in_room', 'A joins own code');

reset role;
select t.eq((select count(*) from public.study_room_invites i where i::text ilike '%' || :'code' || '%'), 0, 'the code itself is not stored');
select t.eq((select count(*) from public.study_room_invites), 1, 'one invite per room');
select t.eq((select count(*) from public.study_room_invites where expires_at between now() + interval '14 minutes' and now() + interval '15 minutes'), 1, 'dies after 15 minutes');
set role service_role;
select t.fails('select * from public.study_room_invites', 'permission denied');
select t.fails('select * from public.study_room_answers', 'permission denied');
reset role;
set role authenticated;

-- wrong, cancelled and nonsense codes: one identical answer
select t.be('b');
select t.is(public.study_room_preview(:'old_code')::text, '{"ok": false, "error": "bad_code"}', 'cancelled code');
select t.is(public.study_room_preview('ZZZZZZ')::text, '{"ok": false, "error": "bad_code"}', 'wrong code');
select t.is(public.study_room_join(null, 'Ben')::text, '{"ok": false, "error": "bad_code"}', 'null code');
-- preview: only class, topic and the inviter's name; no membership
select t.is((public.study_room_preview(lower(left(:'code', 3)) || ' - ' || right(:'code', 3)))::text,
  jsonb_build_object('ok', true, 'class_name', 'Geology', 'topic', 'Midterm 2', 'inviter_name', 'Ann')::text, 'preview');
select t.eq(t.sees(:'room'), 0, 'a preview gives no access');
-- a bad name must not say whether the code was right
select t.fails(format('select public.study_room_join(%L, %L)', :'code', 'b@x.com'), '^bad_name$');
select t.fails(format('select public.study_room_join(%L, %L)', 'ZZZZZZ', 'b@x.com'), '^bad_name$');

-- ---- B joins and waits ------------------------------------------------------------------------------------------
select t.is(public.study_room_join(:'code', 'Ben')::text, jsonb_build_object('ok', true, 'room_id', :'room', 'status', 'waiting')::text, 'B is waiting');
select t.eq(t.sees(:'room'), 1, 'a waiting person sees one row');
select t.is((select display_name || '/' || status from public.study_room_members), 'Ben/waiting', 'and it is their own');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'not_in_room');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'quiz', 'x', '{}'), 'not_in_room');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"x"'), 'not_in_room');
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('b')), 'not_in_room');
select t.fails(format('select public.study_room_invite(%L)', :'room'), 'not_in_room');
select t.fails(format('select public.study_room_close(%L)', :'room'), 'not_in_room');
select t.fails($q$update public.study_room_members set status = 'active'$q$, 'permission denied');
-- the code is used up: same answer as a wrong one, for C and for B
select t.is(public.study_room_join(:'code', 'Ben')::text, '{"ok": false, "error": "bad_code"}', 'B joins twice');
select t.be('c');
select t.is(public.study_room_preview(:'code')::text, '{"ok": false, "error": "bad_code"}', 'used code, preview');
select t.is(public.study_room_join(:'code', 'Cat')::text, '{"ok": false, "error": "bad_code"}', 'used code, join');

-- decline, then let B in with a new code
select t.be('a');
select t.fails(format('select public.study_room_invite(%L)', :'room'), 'room_full'); -- the waiting person holds the place
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('c')), 'not_waiting');
select t.fails(format('select public.study_room_decline(%L, %L)', :'room', t.uid('a')), 'not_waiting');
select public.study_room_decline(:'room', t.uid('b'));
select t.be('b');
select t.eq(t.sees(:'room'), 0, 'declined: nothing left');
select t.be('a');
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.be('b');
select t.is(public.study_room_join(:'code', 'Ben') ->> 'status', 'waiting', 'B waits again');
-- the last-place check holds at accept too (a second waiting person put there by hand)
reset role;
insert into public.study_room_members (room_id, user_id, display_name, status, invited_by) values (:'room', t.uid('c'), 'Cat', 'waiting', t.uid('a'));
insert into public.study_room_members (room_id, user_id, display_name, status, invited_by) values (:'room', t.uid('d'), 'Dee', 'waiting', t.uid('c'));
set role authenticated;
select t.be('a');
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('d')), 'not_waiting'); -- not A's guest
select public.study_room_accept(:'room', t.uid('b'));
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('c')), 'room_full');
select t.fails(format('select public.study_room_accept(%L, %L)', :'room', t.uid('b')), 'not_waiting');
select t.fails(format('select public.study_room_decline(%L, %L)', :'room', t.uid('b')), 'not_waiting'); -- no kicking a member this way
select t.fails(format('select public.study_room_invite(%L)', :'room'), 'room_full');
reset role;
delete from public.study_room_members where status = 'waiting';
set role authenticated;

-- ---- inside: both see everything, nobody can pretend ------------------------------------------------------------
select t.be('b');
select t.eq(t.sees(:'room'), 6, 'B sees room, 2 members, 1 message, 2 items');
insert into public.study_room_messages (room_id, body) values (:'room', 'hi from B');
select t.eq((select count(*) from public.study_room_messages where author_id = t.uid('b') and author_name = 'Ben' and kind = 'student'), 1, 'author comes from the token');
select t.fails(format('insert into public.study_room_messages (room_id, body, author_id) values (%L, %L, %L)', :'room', 'x', t.uid('a')), 'permission denied');
select t.fails(format('insert into public.study_room_messages (room_id, body, author_name) values (%L, %L, %L)', :'room', 'x', 'Ann'), 'permission denied');
select t.fails(format('insert into public.study_room_messages (room_id, body, kind) values (%L, %L, %L)', :'room', 'x', 'milo'), 'permission denied');
select t.fails(format('insert into public.study_room_messages (room_id, body, created_at) values (%L, %L, now())', :'room', 'x'), 'permission denied');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', repeat('x', 4001)), 'check constraint');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', '  '), 'check constraint');
select t.fails($q$update public.study_room_messages set body = 'x'$q$, 'permission denied');
select t.fails($q$delete from public.study_room_messages$q$, 'permission denied');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data, added_by) values (%L, %L, %L, %L, %L)', :'room', 'quiz', 'x', '{}', t.uid('a')), 'permission denied');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data, revealed_at) values (%L, %L, %L, %L, now())', :'room', 'quiz', 'x', '{}'), 'permission denied');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'virus', 'x', '{}'), 'check constraint');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'quiz', repeat('t', 201), '{}'), 'check constraint');
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'quiz', 'x', '[1]'), 'check constraint');
-- very compressible, so a check on stored size would let it through
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'quiz', 'x', json_build_object('a', repeat('a', 100001))), 'check constraint');
select t.eq(t.rows(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'cards', 'big', json_build_object('a', repeat('a', 99900)))), 1, 'just under the limit fits');
select t.fails($q$update public.study_room_items set data = '{}'$q$, 'permission denied');
select t.eq(t.rows(format('delete from public.study_room_items where id = %L', :'guide')), 0, 'B cannot take back A''s item');
select t.eq(t.rows($q$delete from public.study_room_items where title = 'big'$q$), 1, 'B takes back their own');
select t.fails(format('select public.study_room_close(%L)', :'room'), 'not_creator');

-- milo's messages come only from the service role
reset role;
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
insert into public.study_room_messages (room_id, body, kind) values (:'room', 'I am Milo', 'milo');
select t.fails(format('insert into public.study_room_messages (room_id, body, kind, author_id) values (%L, %L, %L, %L)', :'room', 'x', 'student', t.uid('a')), 'not_in_room');
reset role;
set role authenticated;
select t.be('a');
select t.eq((select count(*) from public.study_room_messages where kind = 'milo' and author_id is null and author_name = 'Milo'), 1, 'both read Milo');

-- ---- answer first, then reveal ----------------------------------------------------------------------------------
select t.fails(format('select public.study_room_answer(%L, %L)', :'guide', '"x"'), 'not_answerable');
select t.fails(format('select public.study_room_answer(%L, null)', :'quiz'), 'bad_answer');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', to_json(repeat('a', 20001))), 'bad_answer');
select t.fails(format('insert into public.study_room_answers (item_id, user_id, answer) values (%L, %L, %L)', :'quiz', t.uid('a'), '"x"'), 'permission denied');
select t.is(public.study_room_answer(:'quiz', '"A first"')::text, 'false', 'A answers, nothing revealed');
select t.is(public.study_room_answer(:'quiz', '"A secret"')::text, 'false', 'A may still change it');
select t.is((select answer #>> '{}' from public.study_room_answers), 'A secret', 'A sees own answer');

select t.be('b');
select t.eq((select count(*) from public.study_room_answers), 0, 'B sees no answer row, so no count either');
select t.eq((select count(*) from public.study_room_answers where user_id = t.uid('a')), 0, 'nor by asking for A''s');
select t.eq((select count(*) from public.study_room_items where id = :'quiz' and revealed_at is null and data = '{"q":"What is basalt?"}'), 1, 'the item says nothing');
select t.eq((select count(*) from public.study_room_items i where i::text ilike '%secret%'), 0, 'the whole item row says nothing');
select t.fails(format('select xmax from public.study_room_items where id = %L', :'quiz'), 'permission denied'); -- row-lock marks would show that A answered
select t.fails('select xmin from public.study_rooms', 'permission denied');
select t.is(public.study_room_sees_answer(:'quiz', t.uid('a'))::text, 'false', 'the helper says no');
select t.is(public.study_room_sees_answer(:'quiz', t.uid('c'))::text, 'false', 'and the same for someone who never answered');
select t.fails($q$update public.study_room_answers set answer = '"x"'$q$, 'permission denied');
select t.fails($q$delete from public.study_room_answers$q$, 'permission denied');
select t.fails(format('select public.study_room_reveal(%L)', :'room'), 'permission denied');
select t.fails(format('insert into public.study_room_answers (item_id, user_id, answer) values (%L, %L, %L) on conflict do nothing', :'quiz', t.uid('a'), '"x"'), 'permission denied');
-- errors must not differ by whether A has answered (the guide has no answers, the quiz has one)
select t.fails(format('select public.study_room_answer(%L, null)', :'quiz'), '^bad_answer$');
-- leaving and coming back must not open it either: see below. Now B answers.
select t.is(public.study_room_answer(:'quiz', '"B answer"')::text, 'true', 'B answers: revealed');
select t.is((select string_agg(answer #>> '{}', ',' order by user_id) from public.study_room_answers), 'A secret,B answer', 'B sees both');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"copied"'), 'already_revealed');
select t.be('a');
select t.is((select string_agg(answer #>> '{}', ',' order by user_id) from public.study_room_answers), 'A secret,B answer', 'A sees both');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"changed"'), 'already_revealed');
select t.be('c');
select t.eq((select count(*) from public.study_room_answers), 0, 'C sees no answers');
select t.is(public.study_room_sees_answer(:'quiz', t.uid('a'))::text, 'false', 'nor through the helper');

-- ---- B leaves: gone at once; a newcomer still has to answer first -----------------------------------------------
select t.be('a');
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'problem', 'P2', '{}') returning id as p2 \gset
select t.be('b');
select t.is(public.study_room_answer(:'p2', '"B only"')::text, 'false', 'B answers P2');
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'guide', 'B guide', '{}');
select public.study_room_leave(:'room');
select t.eq(t.sees(:'room'), 0, 'B sees nothing after leaving');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'not_in_room');
select t.fails(format('select public.study_room_answer(%L, %L)', :'p2', '"x"'), 'not_in_room');
select t.eq(t.rows($q$delete from public.study_room_items where title = 'B guide'$q$), 0, 'B can no longer touch even their own item');
select t.fails(format('select public.study_room_leave(%L)', :'room'), 'not_in_room');
reset role;
select t.eq((select count(*) from public.study_room_answers where item_id = :'p2'), 0, 'B''s unseen answer is deleted, not just hidden');
set role authenticated;
select t.be('a');
select t.is(public.study_room_answer(:'p2', '"A p2"')::text, 'false', 'B''s hidden answer left with B');
select t.eq((select count(*) from public.study_room_answers where item_id = :'p2'), 1, 'A sees only their own on P2');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"changed"'), 'already_revealed'); -- still frozen with B gone
select t.eq((select count(*) from public.study_room_messages where author_name = 'Ben'), 1, 'B''s message stays for A');
-- nobody new ever reads what the two of them wrote
select t.fails(format('select public.study_room_invite(%L)', :'room'), '^someone_left$');
select t.fails('select member_left from public.study_rooms', 'permission denied');
-- (should more than two ever fit: someone who comes later, put there by hand, must answer first)
reset role;
insert into public.study_room_members (room_id, user_id, display_name, status) values (:'room', t.uid('e'), 'Eve', 'active');
set role authenticated;
select t.be('e');
select t.eq((select count(*) from public.study_room_answers), 0, 'E must answer first, on the revealed quiz too');
select t.is(public.study_room_answer(:'quiz', '"E answer"')::text, 'true', 'E answers the old quiz');
select t.eq((select count(*) from public.study_room_answers), 3, 'and then sees all three');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '"E copied"'), 'already_revealed');

-- ---- the creator leaves: E keeps the room; the last one out deletes everything --------------------------------------
select t.be('a');
select public.study_room_leave(:'room');
select t.eq(t.sees(:'room'), 0, 'the creator is out too');
select t.fails(format('select public.study_room_close(%L)', :'room'), 'not_in_room');
select t.be('e');
select t.fails(format('select public.study_room_invite(%L)', :'room'), '^someone_left$');
select public.study_room_leave(:'room');
select public.study_room_create('New', null, 'Eve') as room \gset
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.be('f');
select t.is(public.study_room_join(:'code', ' EVE ') ->> 'error', 'name_taken', 'nobody can wear the other one''s name');
select t.is(public.study_room_join(:'code', 'Fay') ->> 'status', 'waiting', 'F waits for E');
select t.be('e');
select public.study_room_leave(:'room');
reset role;
select t.eq((select (select count(*) from public.study_rooms) + (select count(*) from public.study_room_members) + (select count(*) from public.study_room_messages)
  + (select count(*) from public.study_room_items) + (select count(*) from public.study_room_answers) + (select count(*) from public.study_room_invites)), 0, 'the last one left: everything is gone, the waiting person too');

-- ---- names and titles another student will see --------------------------------------------------------------------
select t.fails(format('select public.study_room_clean_name(%L)', n), '^bad_name$') from unnest(array['Milo', ' m.i-l o ', '...', '', 'a@b.edu', E'jake\uff20tcu.edu', E'\u2003', E'\u3164', E'\ufeff', E'Ann\u2028Milo', E'Ann\u202eolim', E'Ann\u0007', E'A\u0085', E'A\u061c', E'A\u200d', repeat('a', 41)]) n;
select t.is(public.study_room_clean_name(n), btrim(n), 'a normal name') from unnest(array['Ann', ' José O''Neil ', 'Nguyễn', '李雷', 'Milo Smith', 'Ann 2']) n;
select t.be('a');
set role authenticated;
select t.fails(format('select public.study_room_create(%L, null, %L)', E'Stats\u202e\n', 'Ann'), 'bad_text');
select t.fails(format('select public.study_room_create(%L, %L, %L)', 'Stats', E'x\u0007y', 'Ann'), 'bad_text');
reset role;
select t.is(public.study_room_code_hash(E'abc\u00a0\u2013def'), public.study_room_code_hash('ABCDEF'), 'any dash or space in a code');
select t.eq((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'study_room%' and has_function_privilege('service_role', oid, 'execute')), 0, 'the service role runs none of these');
select t.eq((select count(*) from unnest(array['study_rooms', 'study_room_members', 'study_room_items', 'study_room_answers']) x, unnest(array['insert', 'update', 'delete']) p where has_table_privilege('service_role', 'public.' || x, p)), 0, 'and changes nothing but adding a message');

-- ---- wrong codes: 10 tries in 10 minutes, counted even though they fail -------------------------------------------
delete from public.study_room_code_tries;
set role authenticated;
select t.be('a');
select public.study_room_create('Stats', null, 'Ann') as room \gset
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.be('c');
select t.is(public.study_room_preview('ZZZZZ' || g) ->> 'error', 'bad_code', 'try ' || g) from generate_series(2, 9) g;
select t.is(public.study_room_join('not a code', 'Cat') ->> 'error', 'bad_code', 'try 9');
select t.is(public.study_room_join('', 'Cat') ->> 'error', 'bad_code', 'try 10');
select t.is(public.study_room_preview(:'code')::text, '{"ok": false, "error": "too_many_tries"}', 'try 11, even with the right code');
select t.is(public.study_room_join(:'code', 'Cat')::text, '{"ok": false, "error": "too_many_tries"}', 'join is capped by the same count');
select t.eq((select count(*) from public.study_room_members), 0, 'and did not join');
reset role;
select t.eq((select count(*) from public.study_room_code_tries where user_id = t.uid('c')), 10, 'ten tries on record');
update public.study_room_code_tries set created_at = clock_timestamp() - interval '9 minutes';
set role authenticated;
select t.is(public.study_room_preview('ZZZZZZ') ->> 'error', 'too_many_tries', 'still locked after 9 minutes');
reset role;
update public.study_room_code_tries set created_at = now() - interval '11 minutes';
-- ---- an expired code ----
update public.study_room_invites set expires_at = now() - interval '1 second';
set role authenticated;
select t.is(public.study_room_preview(:'code')::text, '{"ok": false, "error": "bad_code"}', 'expired code (and the cap has passed)');
select t.is(public.study_room_join(:'code', 'Cat')::text, '{"ok": false, "error": "bad_code"}', 'expired code, join');

-- ---- a closed room ----------------------------------------------------------------------------------------------
select t.be('a');
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.be('b');
select public.study_room_join(:'code', 'Ben');
select t.be('a');
select public.study_room_accept(:'room', t.uid('b'));
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'quiz', 'Q', '{}') returning id as quiz \gset
select public.study_room_answer(:'quiz', '1');
select public.study_room_close(:'room');
select t.eq(t.sees(:'room'), 0, 'closed for A');
select t.fails(format('select public.study_room_invite(%L)', :'room'), 'not_in_room');
select t.be('b');
select t.eq(t.sees(:'room'), 0, 'closed for B');
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'not_in_room');
select t.fails(format('select public.study_room_answer(%L, %L)', :'quiz', '1'), 'not_in_room');
reset role;
select t.eq((select (select count(*) from public.study_rooms) + (select count(*) from public.study_room_members) + (select count(*) from public.study_room_items) + (select count(*) from public.study_room_answers)), 0, 'nothing kept');

-- closing with an open code kills the code
delete from public.study_room_code_tries;
set role authenticated;
select t.be('a');
select public.study_room_create('Stats', null, 'Ann') as room \gset
select public.study_room_invite(:'room') ->> 'code' as code \gset
select public.study_room_close(:'room');
select t.be('b');
select t.is(public.study_room_join(:'code', 'Ben')::text, '{"ok": false, "error": "bad_code"}', 'code of a closed room');

-- ---- ready for more than two: with three in the room (the third put there by hand) ALL must answer first ------------
select t.be('a');
select public.study_room_create('Three', null, 'Ann') as room \gset
insert into public.study_room_items (room_id, kind, title, data) values (:'room', 'quiz', 'Q', '{}') returning id as quiz \gset
reset role;
insert into public.study_room_members (room_id, user_id, display_name, status) values (:'room', t.uid('b'), 'Ben', 'active'), (:'room', t.uid('c'), 'Cat', 'active');
set role authenticated;
select t.is(public.study_room_answer(:'quiz', '1')::text, 'false', 'one of three');
select t.be('b');
select t.is(public.study_room_answer(:'quiz', '2')::text, 'false', 'two of three');
select t.eq((select count(*) from public.study_room_answers), 1, 'B answered but still sees only their own');
select t.be('c');
select public.study_room_leave(:'room');
select t.be('b');
select t.eq((select count(*) from public.study_room_answers), 2, 'the one who had not answered left: revealed');
select public.study_room_leave(:'room');
select t.be('a');
select public.study_room_close(:'room');

-- ---- caps -------------------------------------------------------------------------------------------------------
select t.be('d');
select count(public.study_room_create('Class ' || g, null, 'Dee')) from generate_series(1, 10) g;
select t.fails($q$select public.study_room_create('Class 11', null, 'Dee')$q$, 'too_many_rooms');
select t.be('a');
select public.study_room_create('Caps', null, 'Ann') as room \gset
select public.study_room_invite(:'room') ->> 'code' as code \gset
select t.be('d');
select t.is(public.study_room_join(:'code', 'Dee') ->> 'error', 'too_many_rooms', 'joining counts too');
select t.be('a');
insert into public.study_room_items (room_id, kind, title, data) select :'room', 'cards', 'c' || g, '{}' from generate_series(1, 200) g;
select t.fails(format('insert into public.study_room_items (room_id, kind, title, data) values (%L, %L, %L, %L)', :'room', 'cards', 'x', '{}'), 'too_many_items');
insert into public.study_room_messages (room_id, body) select :'room', 'm' || g from generate_series(1, 5000) g;
select t.fails(format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'x'), 'too_many_messages');

-- ---- a deleted account ------------------------------------------------------------------------------------------
reset role;
delete from auth.users where id = t.uid('d');
select t.eq((select count(*) from public.study_rooms where class_name like 'Class %'), 0, 'rooms with nobody left go with the account');

-- ---- real races, on separate connections ------------------------------------------------------------------------
delete from public.study_rooms;
delete from public.study_room_code_tries;
select dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres', current_setting('unix_socket_directories'), current_setting('port'), current_database())) from unnest(array['c1','c2']) c;
create function t.on(conn text, who text) returns void language plpgsql as $$
begin
  perform dblink_exec(conn, 'set role authenticated');
  perform * from dblink(conn, format('select set_config(%L, %L, false)', 'request.jwt.claims', json_build_object('sub', t.uid(who), 'role', 'authenticated'))) as x(v text);
end $$;
-- the connection must really be stuck behind the other one, or the race proves nothing
create function t.blocked(conn text) returns void language plpgsql as $$
begin
  for i in 1..100 loop
    perform pg_sleep(0.05);
    if exists (select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()) and dblink_is_busy(conn) = 1 then return; end if;
  end loop;
  raise exception '% never waited: the two did not race', conn;
end $$;

-- two people, one code, at the same moment
set role authenticated;
select t.be('a');
select public.study_room_create('Race', null, 'Ann') as room \gset
select public.study_room_invite(:'room') ->> 'code' as code \gset
reset role;
select t.on('c1', 'b'), t.on('c2', 'c');
select dblink_exec('c1', 'begin');
select t.is((select v from dblink('c1', format('select public.study_room_join(%L, %L) ->> %L', :'code', 'Ben', 'status')) as x(v text)), 'waiting', 'B got the place');
select dblink_send_query('c2', format('select public.study_room_join(%L, %L)::text', :'code', 'Cat'));
select t.blocked('c2');
select dblink_exec('c1', 'commit');
select t.is((select v from dblink_get_result('c2') as x(v text)), '{"ok": false, "error": "bad_code"}', 'C lost the race');
select count(*) from dblink_get_result('c2') as x(v text);
select t.eq((select count(*) from public.study_room_members where room_id = :'room'), 2, 'A and one other');

-- one place, two guests accepted at the same moment (the second waiting row put there by hand)
insert into public.study_room_members (room_id, user_id, display_name, status, invited_by) values (:'room', t.uid('c'), 'Cat', 'waiting', t.uid('a'));
select t.on('c1', 'a'), t.on('c2', 'a');
select dblink_exec('c1', 'begin');
select count(*) from dblink('c1', format('select public.study_room_accept(%L, %L)::text', :'room', t.uid('b'))) as x(v text);
select dblink_send_query('c2', format('select t.fails(%L, %L)::text', format('select public.study_room_accept(%L, %L)', :'room', t.uid('c')), 'room_full'));
select t.blocked('c2');
select dblink_exec('c1', 'commit');
select count(*) from dblink_get_result('c2') as x(v text);
select count(*) from dblink_get_result('c2') as x(v text);
select t.eq((select count(*) from public.study_room_members where room_id = :'room' and status = 'active'), 2, 'never more than two active');
delete from public.study_room_members where status = 'waiting';

-- B's message is on its way while B leaves: it must not land
select t.on('c1', 'b'), t.on('c2', 'b');
select dblink_exec('c1', 'begin');
select count(*) from dblink('c1', format('select public.study_room_leave(%L)::text', :'room')) as x(v text);
select dblink_send_query('c2', format('select t.fails(%L, %L)::text', format('insert into public.study_room_messages (room_id, body) values (%L, %L)', :'room', 'late'), 'not_in_room'));
select t.blocked('c2');
select dblink_exec('c1', 'commit');
select count(*) from dblink_get_result('c2') as x(v text);
select count(*) from dblink_get_result('c2') as x(v text);
select t.eq((select count(*) from public.study_room_messages where room_id = :'room'), 0, 'no late message');

-- one person guessing on two connections still gets only ten tries
delete from public.study_room_code_tries;
insert into public.study_room_code_tries (user_id) select t.uid('c') from generate_series(1, 9);
select t.on('c1', 'c'), t.on('c2', 'c');
select dblink_exec('c1', 'begin');
select t.is((select v from dblink('c1', $q$select public.study_room_preview('ZZZZZZ') ->> 'error'$q$) as x(v text)), 'bad_code', 'tenth try');
select dblink_send_query('c2', $q$select public.study_room_preview('ZZZZZZ') ->> 'error'$q$);
select t.blocked('c2');
select dblink_exec('c1', 'commit');
select t.is((select v from dblink_get_result('c2') as x(v text)), 'too_many_tries', 'eleventh, from the other connection');
select dblink_disconnect('c1'), dblink_disconnect('c2');

select 'ALL STUDY_ROOMS SQL TESTS PASSED' as result;
