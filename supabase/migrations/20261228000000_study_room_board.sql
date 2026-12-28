-- The open screen of a study room: every line, note, picture and card on it is one row. Both students may add, move and
-- erase anything; the last change wins. Milo's rows come only from the service role.
--
-- * Same walls as the rest of a room (20261226000000_study_rooms.sql): only an ACTIVE member reads or writes.
-- * Every change gets the next number (rev) while the room is locked, so "what is newer than what I have" never skips one.
-- * Who made a thing is worked out here, never sent by the app. A student who changes the words of a thing becomes its
--   author (nobody can put words in someone else's mouth, or in Milo's); moving it changes nothing.
--
-- On the test copy ("milo-test") since Dec 28 2026, not on live. Applying it anywhere is Jake's call, after study_rooms.sql.
-- Tested by tests/roomBoard.test.ts on a throwaway Postgres.
create sequence public.study_room_board_rev;
create table public.study_room_board (
  room_id uuid not null references public.study_rooms (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,40}$'),
  added_by uuid references auth.users (id) on delete cascade, -- null: Milo
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 430000),
  gone boolean not null default false, -- erased: kept as a mark, so the other screen hears about it
  rev bigint not null default 0,
  primary key (room_id, id)
);
comment on table public.study_room_board is 'What is on a study room''s open screen. Active members only; deleted with the room.';
create index study_room_board_rev_idx on public.study_room_board using btree (room_id, rev);
alter table public.study_room_board enable row level security;
create policy "study room board: members read" on public.study_room_board for select to authenticated
  using (room_id in (select public.study_room_mine()));
-- No write policies: students write through study_room_draw only.
revoke all on public.study_room_board from anon, authenticated, service_role;
revoke all on sequence public.study_room_board_rev from anon, authenticated, service_role;
grant select on public.study_room_board to authenticated, service_role;
grant insert (room_id, id, data) on public.study_room_board to service_role;

create or replace function public.study_room_board_changed()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if tg_op = 'INSERT' and new.added_by is null then -- Milo, from the server (students come through study_room_draw, which always says who)
    perform 1 from public.study_rooms r where r.id = new.room_id for update;
    if not found then raise exception 'not_in_room'; end if;
    new.gone := false;
  end if;
  -- full: only for something new (this also runs before "on conflict", so moving what is there must pass), and what was erased
  -- doesn't count, nor does each student's one pointer
  if not new.gone and (tg_op = 'INSERT' or old.gone) and new.id is distinct from 'ptr-' || new.added_by::text and not exists (select 1 from public.study_room_board b where b.room_id = new.room_id and b.id = new.id and not b.gone)
     and (select count(*) from public.study_room_board b where b.room_id = new.room_id and not b.gone) >= 4000 then
    raise exception 'screen_full';
  end if;
  new.rev := nextval('public.study_room_board_rev');
  return new;
end $function$;
create trigger study_room_board_changed before insert or update on public.study_room_board
  for each row execute function public.study_room_board_changed();

-- Draw, change or erase: [{id, data}] with data null to erase. At most 60 at a time.
create or replace function public.study_room_draw(p_room uuid, p_shapes jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_me uuid := public.study_room_enter(p_room);
  v jsonb;
  v_data jsonb;
begin
  if jsonb_typeof(p_shapes) is distinct from 'array' or jsonb_array_length(p_shapes) > 60 then raise exception 'bad_shapes'; end if;
  if octet_length(p_shapes::text) > 1000
     and (select coalesce(sum(octet_length(b.data::text)), 0) from public.study_room_board b where b.room_id = p_room) + octet_length(p_shapes::text) > 15000000 then
    raise exception 'screen_full';
  end if;
  for v in select x from jsonb_array_elements(p_shapes) x loop
    if jsonb_typeof(v -> 'id') is distinct from 'string' then raise exception 'bad_shapes'; end if;
    if jsonb_typeof(v -> 'data') = 'object' then
      v_data := (v -> 'data') - 'm'; -- m is Milo's mark: never taken from an app
      begin
        insert into public.study_room_board as b (room_id, id, added_by, data) values (p_room, v ->> 'id', v_me, v_data)
          on conflict (room_id, id) do update set
            data = case when not b.gone and b.data ? 'm' and (b.data - '{x,y,x2,y2,w,h,c,m}'::text[]) = (excluded.data - '{x,y,x2,y2,w,h,c,m}'::text[])
                        then excluded.data || jsonb_build_object('m', b.data -> 'm') else excluded.data end,
            gone = false,
            added_by = case when not b.gone and (b.data - '{x,y,x2,y2,w,h,c,m}'::text[]) = (excluded.data - '{x,y,x2,y2,w,h,c,m}'::text[]) then b.added_by else v_me end;
      exception when check_violation then raise exception 'bad_shapes';
      end;
    else
      update public.study_room_board b set gone = true, data = '{}'::jsonb where b.room_id = p_room and b.id = v ->> 'id' and not b.gone;
    end if;
  end loop;
  -- the marks of what was erased long ago go (an app that was away a while asks for everything again: boardSync.ts)
  if (select count(*) from public.study_room_board b where b.room_id = p_room and b.gone) > 1000 then
    delete from public.study_room_board b where b.room_id = p_room and b.gone
      and b.rev <= (select g.rev from public.study_room_board g where g.room_id = p_room and g.gone order by g.rev desc offset 500 limit 1);
  end if;
end $function$;
revoke all on function public.study_room_board_changed(), public.study_room_draw(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.study_room_draw(uuid, jsonb) to authenticated;
