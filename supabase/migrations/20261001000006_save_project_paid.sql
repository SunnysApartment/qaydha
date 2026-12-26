-- A project whose total was received early (no rows left to schedule) becomes paid on save.
-- Same function as in 20261001000005_clients.sql plus that one guard; grants are kept by create or replace.
create or replace function public.save_project(p jsonb, installments jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  pid uuid := nullif(p->>'id', '')::uuid;
  sched jsonb := coalesce(installments, '[]'::jsonb);
  prj public.projects;
  received numeric;
  scheduled numeric;
begin
  if pid is null then
    insert into public.projects (type, client_id, title, description, amount, currency, start_date, due_date, status, store, notes)
    values (p->>'type', nullif(p->>'client_id', '')::uuid, p->>'title', nullif(p->>'description', ''),
            (p->>'amount')::numeric, coalesce(nullif(p->>'currency', ''), 'EGP'), nullif(p->>'start_date', '')::date,
            nullif(p->>'due_date', '')::date, coalesce(nullif(p->>'status', ''), 'in_progress'),
            nullif(p->>'store', ''), nullif(p->>'notes', ''))
    returning * into prj;
  else
    select * into prj from public.projects where id = pid for update;
    if not found then raise exception 'project not found'; end if;
    if prj.currency <> p->>'currency' and exists (
      select 1 from public.transactions where source_id = pid and status = 'completed'
    ) then
      raise exception 'currency can''t change after a payment was received';
    end if;
    update public.projects set
      type = p->>'type', client_id = nullif(p->>'client_id', '')::uuid, title = p->>'title',
      description = nullif(p->>'description', ''), amount = (p->>'amount')::numeric, currency = p->>'currency',
      start_date = nullif(p->>'start_date', '')::date, due_date = nullif(p->>'due_date', '')::date,
      status = p->>'status', store = nullif(p->>'store', ''), notes = nullif(p->>'notes', '')
    where id = pid
    returning * into prj;
  end if;

  -- Unreceived installments are always rebuilt; received money is never touched.
  delete from public.transactions
  where source_id = prj.id and source_type in ('salla','freelance') and status in ('planned','pending');

  -- Leads aren't committed yet; paid and cancelled projects expect nothing more.
  if prj.status not in ('in_progress','waiting_payment') then
    return prj.id;
  end if;

  if exists (
    select 1 from jsonb_array_elements(sched) x
    where coalesce((x->>'amount')::numeric, 0) <= 0 or nullif(x->>'due_date', '') is null
  ) then
    raise exception 'each installment needs an amount above zero and a due date';
  end if;

  select coalesce(sum(t.amount), 0) into received
  from public.transactions t where t.source_id = prj.id and t.type = 'income' and t.status = 'completed';
  select coalesce(sum((x->>'amount')::numeric), 0) into scheduled from jsonb_array_elements(sched) x;
  if received + scheduled <> prj.amount then
    raise exception 'installments must add up to the total (difference %)', prj.amount - received - scheduled;
  end if;

  -- Nothing left to schedule and the total is fully received → the project is paid.
  if jsonb_array_length(sched) = 0 then
    update public.projects set status = 'paid',
      actual_payment_date = (select max(t.date) from public.transactions t where t.source_id = prj.id and t.status = 'completed')
    where id = prj.id;
    return prj.id;
  end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  select 'income', (x->>'amount')::numeric, prj.currency,
    (select c.id from public.categories c where c.type = 'income' and lower(c.name) = prj.type order by c.sort_order limit 1),
    (x->>'due_date')::date, coalesce(nullif(trim(x->>'label'), ''), 'Payment') || ' · ' || prj.title,
    prj.type, prj.id, 'planned'
  from jsonb_array_elements(sched) x;

  return prj.id;
end $$;
