-- Just enough of Supabase's auth schema for the migrations to run on plain Postgres.
create role authenticated nologin;
create role anon nologin;
create schema auth;
create table auth.users (
  instance_id uuid, id uuid primary key, aud text, role text, email text,
  created_at timestamptz, updated_at timestamptz
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to authenticated;
grant execute on function auth.uid() to authenticated;
