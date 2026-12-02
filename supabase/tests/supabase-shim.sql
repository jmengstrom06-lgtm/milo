-- Minimal stand-ins for what Supabase gives every project, so a migration's row-level security can be tested on a
-- throwaway local Postgres (tests/wrongReportsSql.test.ts). Not a migration: never apply this to a real project.
-- Same shapes as Supabase: roles anon / authenticated / service_role (bypasses RLS), auth.users, auth.uid() and
-- auth.role() read from the request's JWT claims (request.jwt.claims), exactly like PostgREST sets them.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
create table auth.users (id uuid primary key, email text);

create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                         nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                         nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '')::text
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
-- Supabase grants table privileges to these roles by default; a migration must revoke what it doesn't want.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
