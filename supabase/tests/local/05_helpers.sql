-- Shared helpers for the feature checks (10_wallets, 20_family, 30_receipts), which run after this file in one
-- psql session so ids kept with chk.keep carry across. Runs as the superuser, switches to the
-- authenticated role per user (request.jwt.claim.sub) to exercise RLS. Each check prints PASS or FAIL.
-- Users: A = 1111…, B = 2222…, L = 3333… (legacy, created before the wallets migration).

\set VERBOSITY terse

-- ───────── helpers
create schema chk;
grant usage on schema chk to public;

create function chk.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  if cond is true then raise notice 'PASS: %', name; else raise notice 'FAIL: %', name; end if;
end $$;

create function chk.eq(name text, got text, want text) returns void language plpgsql as $$
begin
  if got is not distinct from want then raise notice 'PASS: % = %', name, coalesce(got, 'NULL');
  else raise notice 'FAIL: % (got %, want %)', name, coalesce(got, 'NULL'), coalesce(want, 'NULL'); end if;
end $$;

-- expects the statement to fail with a message containing `want`
create function chk.err(name text, stmt text, want text) returns void language plpgsql as $$
declare msg text;
begin
  begin
    execute stmt;
  exception when others then
    msg := sqlerrm;
  end;
  if msg is null then raise notice 'FAIL: % (no error; wanted %)', name, want;
  elsif position(want in msg) > 0 then raise notice 'PASS: % (refused: %)', name, msg;
  else raise notice 'FAIL: % (error: %; wanted %)', name, msg, want; end if;
end $$;

-- remember an id for later statements (session setting, readable from any role)
create function chk.keep(k text, v uuid) returns uuid language plpgsql as $$
begin
  perform set_config('chk.' || k, v::text, false);
  return v;
end $$;
create function chk.id(k text) returns uuid language sql stable as $$
  select current_setting('chk.' || k)::uuid
$$;

-- a payload shaped like the Expense/Income form's
create function chk.tx(p_type text, p_amount numeric, p_wallet uuid, p_desc text,
                       p_id uuid default null, p_person uuid default null,
                       p_status text default 'completed', p_date date default '2026-10-20')
returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_id, 'type', p_type, 'amount', p_amount, 'currency', 'EGP',
    'category_id', (select c.id from public.categories c
                    where c.type = p_type and c.name = case when p_type = 'expense' then 'Food' else 'Salary' end
                    limit 1),
    'date', p_date, 'description', p_desc, 'payment_method', 'InstaPay', 'status', p_status,
    'wallet_id', p_wallet, 'person_id', p_person))
$$;

-- the one fee row of a transfer or expense, as text (or 'none')
create function chk.fee_row(src uuid) returns text language sql stable as $$
  select coalesce((
    select f.type || '|' || f.amount || '|' || coalesce(c.name, '-') || '|' || coalesce(f.wallet_id::text, '-')
           || '|' || f.date || '|' || coalesce(f.description, '-') || '|' || f.status || '|' || coalesce(to_jsonb(f)->>'person_id', '-')  -- person_id comes with the family migration
    from public.transactions f left join public.categories c on c.id = f.category_id
    where f.source_type = 'fee' and f.source_id = src), 'none')
$$;

-- a user-callable function: exists, invoker, search_path public, execute for authenticated only
-- (want_auth false: a trigger function nobody calls directly)
create function chk.fn(s text, want_auth boolean default true) returns void language plpgsql as $$
declare
  o oid := to_regprocedure(s);
  a_anon boolean; a_auth boolean; a_public boolean; a_definer boolean; a_cfg text[];
begin
  if o is null then raise notice 'FAIL: signature exists %', s; return; end if;
  raise notice 'PASS: signature exists %', s;
  select has_function_privilege('anon', o, 'execute'),
         has_function_privilege('authenticated', o, 'execute'),
         exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid = o and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
         (select p.prosecdef from pg_proc p where p.oid = o),
         (select p.proconfig from pg_proc p where p.oid = o)
    into a_anon, a_auth, a_public, a_definer, a_cfg;
  if not a_anon and not a_public and a_auth = want_auth and not a_definer
     and coalesce(array_to_string(a_cfg, ','), '') like '%search_path=public%' then
    raise notice 'PASS: grants and definer of % (authenticated %, anon no, public no, invoker, search_path public)', s, a_auth;
  else
    raise notice 'FAIL: grants of % (anon %, public %, authenticated %, definer %, config %)', s, a_anon, a_public, a_auth, a_definer, a_cfg;
  end if;
end $$;

-- New functions no longer get EXECUTE for everyone (migration 23), so the checks' helpers are granted it here.
grant execute on all functions in schema chk to public;
