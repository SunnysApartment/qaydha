-- Gam3ya rows remember their month, so a rebuild knows exactly which months are paid,
-- even when they were paid out of order (Pay on the Expenses page).

alter table public.transactions add column month_no int check (month_no > 0);

-- Existing contribution rows: "<label> i/N · <name>" in any language.
update public.transactions set month_no = substring(description from ' (\d+)/\d+ · ')::int
where source_type = 'gam3ya' and type = 'expense' and month_no is null and description ~ ' \d+/\d+ · ';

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
  sched int[];    -- the months you pay, in order
  done int;       -- contributions already paid before this save
  paid_in int[];  -- scheduled months that already have a paid row
  open_m int[];   -- scheduled months still to pay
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

  -- A paid row covers its own month. One whose month left the schedule (fewer months, or your share now
  -- deducted in that month) still counts as a payment and covers the earliest month still open.
  select count(*), coalesce(array_agg(distinct t.month_no) filter (where t.month_no = any(sched)), '{}')
    into done, paid_in
  from public.transactions t
  where t.source_type = 'gam3ya' and t.source_id = rec.id and t.type = 'expense' and t.status = 'completed';
  if done > cardinality(sched) then
    raise exception 'already paid % months; number of months can''t be less', done;
  end if;
  open_m := array(
    select m from unnest(sched) m where m <> all(paid_in) order by m
    offset done - cardinality(paid_in)
  );

  if gid is null then
    if paid_months is null or paid_months not between 0 and cardinality(sched) then
      raise exception 'months already paid must be between 0 and %', cardinality(sched);
    end if;
  end if;

  select c.id into exp_cat from public.categories c
  where c.type = 'expense' and lower(c.name) = 'gam3ya' order by c.sort_order limit 1;
  select c.id into inc_cat from public.categories c
  where c.type = 'income' and lower(c.name) = 'gam3ya' order by c.sort_order limit 1;

  -- The open months; on a new gam3ya the first `paid_months` are recorded as paid on their due dates.
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id,
                                   status, month_no)
  select 'expense', rec.monthly_amount, rec.currency, exp_cat, (rec.start_date + make_interval(months => x.m - 1))::date,
    month_label || ' ' || x.m || '/' || n || ' · ' || rec.name, 'gam3ya', rec.id,
    case when gid is null and x.k <= paid_months then 'completed' else 'planned' end, x.m
  from unnest(open_m) with ordinality as x(m, k);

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
