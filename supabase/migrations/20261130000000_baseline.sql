-- Milo baseline schema, rebuilt from the LIVE project's metadata (ref ptfvptkhzxnpvdhgnfcp) on 2026-11-30.
-- For the TEST copy only ("milo-test", ref vtzzoadknvgwgqbnwxkm). Never apply this to live: live already has it.
--
-- Source: Supabase list_tables (verbose), list_migrations, list_extensions. Read-only; no rows were read.
-- Live migration history this stands in for:
--   20261119015402 milo_core, 20261119015408 profiles_column_grants, 20261119021135 enable_pg_net,
--   20261119072341 auth_pairs, 20261119074407 focus_sessions, 20261120212825 sync_items
--
-- The TODOs below are filled by 20261130000100_policies_functions.sql (read from live's catalog). Original notes:
--   * RLS policies (only "RLS enabled" is visible). With RLS on and no policies, the anon key sees nothing.
--   * column grants from "profiles_column_grants"
--   * functions, triggers (for example a sign-up trigger that makes the profile row, updated_at triggers)
--   * extra indexes, constraint names, ON DELETE behavior of the foreign keys
--   * plan_limits rows (12 rows of config; the milo function reads them)
-- Fastest way to fill all of these at once: `supabase db dump --schema-only` against live (read-only, needs the
-- live DB password, Jake runs it), or these read-only queries on live:
--   select * from pg_policies where schemaname = 'public';
--   select grantee, table_name, column_name, privilege_type from information_schema.column_privileges
--     where table_schema = 'public' and grantee in ('anon', 'authenticated');
--   select event_object_schema, event_object_table, trigger_name, action_statement from information_schema.triggers
--     where event_object_schema in ('public', 'auth');
--   select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';
--   select indexdef from pg_indexes where schemaname = 'public';
--   select conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace;

-- Extensions installed on live beyond the Supabase defaults (pg_stat_statements, pgcrypto, uuid-ossp,
-- supabase_vault, plpgsql come with every project).
create extension if not exists pg_net with schema extensions;

-- profiles: one row per Milo account
create table public.profiles (
  id uuid primary key references auth.users (id), -- TODO: ON DELETE behavior unknown from metadata
  email text,
  name text,
  plan text not null default 'beta',
  classes jsonb not null default '[]'::jsonb,
  character text,
  xp integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
-- TODO: policies (pg_policies) and the column grants from migration "profiles_column_grants".
-- TODO: any trigger that creates a profile on sign-up, or keeps updated_at fresh.

-- plan_limits: daily limits per plan and kind (config, not student data)
create table public.plan_limits (
  plan text not null,
  kind text not null,
  daily_limit bigint not null,
  primary key (plan, kind)
);
alter table public.plan_limits enable row level security;
-- TODO: policies. TODO: the 12 config rows (plan, kind, daily_limit). The kinds are not visible in metadata,
-- so they are not seeded here; copy them from live (config only) before testing limits.

-- usage: how much of each kind a student used per day
create table public.usage (
  user_id uuid not null references auth.users (id), -- TODO: ON DELETE behavior unknown
  day date not null default current_date,
  kind text not null,
  amount bigint not null default 0,
  primary key (user_id, day, kind)
);
alter table public.usage enable row level security;
-- TODO: policies, and any function the milo edge function calls to add usage (pg_proc).

-- memories: facts Milo keeps about a student (the student's own rows)
create table public.memories (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id), -- TODO: ON DELETE behavior unknown
  fact text not null check (char_length(fact) >= 1 and char_length(fact) <= 300),
  created_at timestamptz not null default now()
);
alter table public.memories enable row level security;
-- TODO: policies (the app selects, inserts and deletes its own rows with the anon key + student token).

-- auth_pairs: sign-in from any device (the milo-auth function parks a one-time code under a random pair id)
create table public.auth_pairs (
  pair text primary key check (char_length(pair) >= 32 and char_length(pair) <= 128),
  code text not null,
  created_at timestamptz not null default now()
);
alter table public.auth_pairs enable row level security;
-- TODO: policies (likely none: only the milo-auth function with the service role touches it; confirm).
-- TODO: any cleanup of old pairs (pg_cron is NOT installed on live, so not that).

-- focus_sessions: finished focus timers
create table public.focus_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id), -- TODO: ON DELETE behavior unknown
  topic text check (char_length(topic) <= 60),
  planned_minutes integer not null check (planned_minutes >= 1 and planned_minutes <= 600),
  focused_seconds integer not null check (focused_seconds >= 0),
  slips integer not null default 0 check (slips >= 0),
  longest_streak_seconds integer not null default 0 check (longest_streak_seconds >= 0),
  completed boolean not null default false,
  started_at timestamptz not null,
  ended_at timestamptz not null default now()
);
alter table public.focus_sessions enable row level security;
-- TODO: policies (the app inserts its own rows).

-- sync_items: library, classes and gameplan synced between a student's Macs
create table public.sync_items (
  user_id uuid not null default auth.uid() references auth.users (id), -- TODO: ON DELETE behavior unknown
  kind text not null check (kind = any (array['library'::text, 'classes'::text, 'gameplan'::text])),
  item_id text not null check (char_length(item_id) >= 1 and char_length(item_id) <= 200),
  updated bigint not null,
  deleted boolean not null default false,
  data jsonb check (data is null or pg_column_size(data) < 600000),
  synced_at timestamptz not null default now(),
  primary key (user_id, kind, item_id)
);
alter table public.sync_items enable row level security;
-- TODO: policies (the app selects and upserts its own rows, on_conflict user_id,kind,item_id).

-- Storage: live serves app updates from a public bucket "milo-updates" (package.json publish URL).
-- Buckets are not in table metadata. TODO: not needed for tests; create only if a test needs it.
