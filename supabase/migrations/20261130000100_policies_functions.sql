-- Fills the baseline's TODOs. Read from the LIVE project's catalog on 2026-11-30 (pg_policies, pg_proc,
-- pg_trigger, pg_indexes, table and column grants, plan_limits config). Structure and config only, no student rows.
-- For the TEST copy ("milo-test", ref vtzzoadknvgwgqbnwxkm). Never apply to live: live already has it.

-- Functions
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
  from public.plan_limits l join public.profiles p on p.plan = l.plan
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

create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  insert into public.profiles (id, email) values (new.id, new.email) on conflict do nothing;
  return new;
end $function$;

create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Indexes
create index memories_user_idx on public.memories using btree (user_id, created_at desc);
create index focus_sessions_user_idx on public.focus_sessions using btree (user_id, ended_at desc);
create index sync_items_user_kind on public.sync_items using btree (user_id, kind, updated);

-- Policies
create policy "anyone signed in can read limits" on public.plan_limits for select to authenticated using (true);
create policy "read own memories" on public.memories for select to authenticated using ((select auth.uid()) = user_id);
create policy "add own memories" on public.memories for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "delete own memories" on public.memories for delete to authenticated using ((select auth.uid()) = user_id);
create policy "read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "update own profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "read own usage" on public.usage for select to authenticated using ((select auth.uid()) = user_id);
create policy "read own focus" on public.focus_sessions for select to authenticated using ((select auth.uid()) = user_id);
create policy "add own focus" on public.focus_sessions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: read" on public.sync_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: add" on public.sync_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: change" on public.sync_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows: remove" on public.sync_items for delete to authenticated using ((select auth.uid()) = user_id);
-- auth_pairs: no policies on live (only the milo-auth function, with the service role, touches it).

-- Grants: match live exactly (new tables get every privilege by default, so revoke first).
revoke all on public.profiles, public.plan_limits, public.usage, public.memories, public.auth_pairs,
  public.focus_sessions, public.sync_items from anon, authenticated;
grant select, truncate, references, trigger on public.plan_limits to anon, authenticated;
grant select, insert, delete, truncate, references, trigger on public.memories to anon, authenticated;
grant select, insert, delete, truncate, references, trigger on public.profiles to anon;
grant select, insert, delete, truncate, references, trigger on public.profiles to authenticated;
grant update (character, classes, name, updated_at, xp) on public.profiles to authenticated;
grant select, truncate, references, trigger on public.usage to anon, authenticated;
grant select, insert, truncate, references, trigger on public.focus_sessions to anon, authenticated;
grant select, insert, update, delete, truncate, references, trigger on public.sync_items to anon, authenticated;

-- plan_limits config (same numbers as live)
insert into public.plan_limits (plan, kind, daily_limit) values
  ('beta', 'claude', 400), ('beta', 'deepgram_token', 300), ('beta', 'stt', 600), ('beta', 'tts_chars', 40000),
  ('dev', 'claude', 20000), ('dev', 'deepgram_token', 5000), ('dev', 'stt', 10000), ('dev', 'tts_chars', 500000),
  ('pro', 'claude', 1500), ('pro', 'deepgram_token', 1000), ('pro', 'stt', 2000), ('pro', 'tts_chars', 150000);
