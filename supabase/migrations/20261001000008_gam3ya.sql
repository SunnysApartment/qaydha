-- Gam3ya: monthly contributions and the payout are planned transactions linked to the gam3ya.

-- ───────── gam3ya
create table public.gam3ya (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  monthly_amount numeric(14,2) not null check (monthly_amount > 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  start_date date not null,
  number_of_months int not null check (number_of_months between 2 and 60),
  receiving_month int not null,
  pays_in_turn boolean not null default true,
  expected_payout numeric(14,2) not null check (expected_payout > 0),
  status text not null default 'active' check (status in ('active','completed','cancelled')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (receiving_month between 1 and number_of_months)
);
create index on public.gam3ya (user_id, status);
create trigger gam3ya_updated_at before update on public.gam3ya
  for each row execute function public.set_updated_at();
alter table public.gam3ya enable row level security;
create policy "owner access" on public.gam3ya for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ───────── save a gam3ya and its money rows in one step (create, edit, cancel)
create or replace function public.save_gam3ya(g jsonb, paid_months int default 0, payout_received boolean default false)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  gid uuid := nullif(g->>'id', '')::uuid;
  n int := (g->>'number_of_months')::int;
  turn int := (g->>'receiving_month')::int;
  in_turn boolean := coalesce((g->>'pays_in_turn')::boolean, true);
  month_label text := coalesce(nullif(trim(g->>'month_label'), ''), 'Month');
  payout_label text := coalesce(nullif(trim(g->>'payout_label'), ''), 'Payout');
  rec public.gam3ya;
  sched int[];  -- the months you pay, in order
  done int;     -- contributions already paid before this save
  paid int;     -- contributions recorded as paid (first `paid` of `sched`)
  exp_cat uuid;
  inc_cat uuid;
begin
  if n is null or n not between 2 and 60 then
    raise exception 'number of months must be between 2 and 60';
  end if;
  if turn is null or turn not between 1 and n then
    raise exception 'your turn must be between 1 and %', n;
  end if;

  if gid is null then
    insert into public.gam3ya (name, monthly_amount, currency, start_date, number_of_months, receiving_month,
                               pays_in_turn, expected_payout, notes)
    values (g->>'name', (g->>'monthly_amount')::numeric, coalesce(nullif(g->>'currency', ''), 'EGP'),
            (g->>'start_date')::date, n, turn, in_turn, (g->>'expected_payout')::numeric, nullif(g->>'notes', ''))
    returning * into rec;
  else
    select * into rec from public.gam3ya where id = gid for update;
    if not found then raise exception 'gam3ya not found'; end if;
    if rec.currency <> g->>'currency' and exists (
      select 1 from public.transactions where source_type = 'gam3ya' and source_id = gid and status = 'completed'
    ) then
      raise exception 'currency can''t change after a payment';
    end if;
    update public.gam3ya set
      name = g->>'name', monthly_amount = (g->>'monthly_amount')::numeric, currency = g->>'currency',
      start_date = (g->>'start_date')::date, number_of_months = n, receiving_month = turn, pays_in_turn = in_turn,
      expected_payout = (g->>'expected_payout')::numeric, status = coalesce(nullif(g->>'status', ''), status),
      notes = nullif(g->>'notes', '')
    where id = gid
    returning * into rec;
  end if;

  -- Unpaid rows are always rebuilt; paid/received money is never touched.
  delete from public.transactions
  where source_type = 'gam3ya' and source_id = rec.id and status in ('planned','pending');

  -- Cancelled: nothing more is expected.
  if rec.status = 'cancelled' then
    return rec.id;
  end if;

  select array_agg(i order by i) into sched from generate_series(1, n) i where in_turn or i <> turn;
  select count(*) into done from public.transactions
  where source_type = 'gam3ya' and source_id = rec.id and type = 'expense' and status = 'completed';
  if done > cardinality(sched) then
    raise exception 'already paid % months; number of months can''t be less', done;
  end if;

  paid := done;
  if gid is null then
    if paid_months is null or paid_months not between 0 and cardinality(sched) then
      raise exception 'months already paid must be between 0 and %', cardinality(sched);
    end if;
    paid := paid_months;
  end if;

  select c.id into exp_cat from public.categories c
  where c.type = 'expense' and lower(c.name) = 'gam3ya' order by c.sort_order limit 1;
  select c.id into inc_cat from public.categories c
  where c.type = 'income' and lower(c.name) = 'gam3ya' order by c.sort_order limit 1;

  -- Months after the ones already paid; on a new gam3ya the first `paid_months` are recorded as paid on their due dates.
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  select 'expense', rec.monthly_amount, rec.currency, exp_cat, (rec.start_date + make_interval(months => x.m - 1))::date,
    month_label || ' ' || x.m || '/' || n || ' · ' || rec.name, 'gam3ya', rec.id,
    case when x.k <= paid then 'completed' else 'planned' end
  from unnest(sched) with ordinality as x(m, k)
  where x.k > done;

  if not exists (
    select 1 from public.transactions
    where source_type = 'gam3ya' and source_id = rec.id and type = 'income' and status = 'completed'
  ) then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
    values ('income', rec.expected_payout, rec.currency, inc_cat, (rec.start_date + make_interval(months => turn - 1))::date,
      payout_label || ' · ' || rec.name, 'gam3ya', rec.id,
      case when gid is null and payout_received then 'completed' else 'planned' end);
  end if;

  update public.gam3ya set status = case when exists (
    select 1 from public.transactions
    where source_type = 'gam3ya' and source_id = rec.id and status in ('planned','pending')
  ) then 'active' else 'completed' end
  where id = rec.id;

  return rec.id;
end $$;

-- ───────── mark any planned/pending transaction received (or paid); now also completes a gam3ya
create or replace function public.receive_transaction(tx_id uuid, paid_amount numeric, paid_on date)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  tx public.transactions;
begin
  select * into tx from public.transactions where id = tx_id for update;
  if not found then raise exception 'transaction not found'; end if;
  if tx.status not in ('planned','pending') then raise exception 'already %', tx.status; end if;

  update public.transactions set status = 'completed', amount = paid_amount, date = paid_on where id = tx_id;

  -- Last installment in → the project is paid.
  if tx.source_type in ('salla','freelance') and tx.source_id is not null and not exists (
    select 1 from public.transactions
    where source_id = tx.source_id and source_type in ('salla','freelance') and status in ('planned','pending')
  ) then
    update public.projects set status = 'paid', actual_payment_date = paid_on
    where id = tx.source_id and status in ('in_progress','waiting_payment');
  end if;

  -- Last gam3ya payment or payout in → the gam3ya is completed.
  if tx.source_type = 'gam3ya' and tx.source_id is not null and not exists (
    select 1 from public.transactions
    where source_id = tx.source_id and source_type = 'gam3ya' and status in ('planned','pending')
  ) then
    update public.gam3ya set status = 'completed' where id = tx.source_id and status = 'active';
  end if;
end $$;

-- ───────── deleting a gam3ya removes what was still expected, keeps real money
create or replace function public.delete_gam3ya_rows()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions
  where source_type = 'gam3ya' and source_id = old.id and status in ('planned','pending');
  return old;
end $$;
create trigger gam3ya_delete_rows before delete on public.gam3ya
  for each row execute function public.delete_gam3ya_rows();

revoke execute on function public.save_gam3ya(jsonb, int, boolean) from public, anon;
revoke execute on function public.delete_gam3ya_rows() from public, anon, authenticated;
grant execute on function public.save_gam3ya(jsonb, int, boolean) to authenticated;
