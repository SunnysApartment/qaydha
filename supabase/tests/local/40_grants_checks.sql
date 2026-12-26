-- Least-privilege grants: anon can do nothing in public, authenticated can only read and write rows (RLS still applies).
-- Runs as the superuser after the other checks, which already exercise every app write as authenticated.
reset role;

select chk.eq('anon has no right on any public table',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (
     has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
  or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE')
  or has_table_privilege('anon', c.oid, 'TRUNCATE'))), '0');
select chk.eq('authenticated has no TRUNCATE, TRIGGER or REFERENCES on any public table',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (
     has_table_privilege('authenticated', c.oid, 'TRUNCATE')
  or has_table_privilege('authenticated', c.oid, 'TRIGGER')
  or has_table_privilege('authenticated', c.oid, 'REFERENCES'))), '0');
-- fx_rates (Stage 4) and official_fuel_prices (car stage 1) are shared and read-only by design: only their daily
-- refresh writes them.
select chk.eq('authenticated can still select, insert, update and delete on every public table (but the shared live rates and fuel prices)',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'
   and c.relname not in ('fx_rates', 'official_fuel_prices') and not (
     has_table_privilege('authenticated', c.oid, 'SELECT') and has_table_privilege('authenticated', c.oid, 'INSERT')
  and has_table_privilege('authenticated', c.oid, 'UPDATE') and has_table_privilege('authenticated', c.oid, 'DELETE'))), '0');
select chk.eq('set_updated_at is not executable by anon', has_function_privilege('anon', 'public.set_updated_at()', 'EXECUTE')::text, 'false');

-- a table a later migration creates gets the same grants
create table public.chk_later (id int);
select chk.eq('a later table: anon has nothing, authenticated has rows only',
  has_table_privilege('anon', 'public.chk_later', 'SELECT')::text || '|' || has_table_privilege('authenticated', 'public.chk_later', 'SELECT')::text
  || '|' || has_table_privilege('authenticated', 'public.chk_later', 'TRUNCATE')::text, 'false|true|false');
drop table public.chk_later;

set role anon;
select chk.err('anon is refused reading a public table', $q$select count(*) from public.wallets$q$, 'permission denied');
reset role;
