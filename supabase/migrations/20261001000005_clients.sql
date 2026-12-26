-- Client work: clients as records, installment payments as planned income, deliverables per client.

-- ───────── clients
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  phone text,
  email text,
  store_url text,
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  payment_terms text not null default 'deposit' check (payment_terms in ('upfront','deposit','delivery')),
  deposit_percent int not null default 50 check (deposit_percent between 1 and 99),
  notes text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.clients (user_id, archived);
create trigger clients_updated_at before update on public.clients
  for each row execute function public.set_updated_at();
alter table public.clients enable row level security;
create policy "owner access" on public.clients for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ───────── links
alter table public.projects add column client_id uuid references public.clients on delete set null;
alter table public.tasks
  add column client_id uuid references public.clients on delete set null,
  add column project_id uuid references public.projects on delete set null;
create index on public.projects (client_id);
create index on public.tasks (client_id);
create index on public.transactions (source_id);

-- ───────── existing data
-- Free-text client names become client records.
insert into public.clients (user_id, name)
select distinct user_id, trim(client) from public.projects
where client is not null and trim(client) <> '';
update public.projects p set client_id = c.id
from public.clients c
where c.user_id = p.user_id and c.name = trim(p.client) and p.client_id is null;

-- Open projects without installments get one for the full amount.
insert into public.transactions (user_id, type, amount, currency, category_id, date, description, source_type, source_id, status)
select p.user_id, 'income', p.amount, p.currency,
  (select c.id from public.categories c
   where c.user_id = p.user_id and c.type = 'income' and lower(c.name) = p.type order by c.sort_order limit 1),
  coalesce(p.expected_payment_date, p.due_date, current_date), 'Payment · ' || p.title, p.type, p.id, 'planned'
from public.projects p
where p.status in ('in_progress','waiting_payment')
  and not exists (select 1 from public.transactions t where t.source_id = p.id);

-- ───────── save a project and its schedule in one step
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

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  select 'income', (x->>'amount')::numeric, prj.currency,
    (select c.id from public.categories c where c.type = 'income' and lower(c.name) = prj.type order by c.sort_order limit 1),
    (x->>'due_date')::date, coalesce(nullif(trim(x->>'label'), ''), 'Payment') || ' · ' || prj.title,
    prj.type, prj.id, 'planned'
  from jsonb_array_elements(sched) x;

  return prj.id;
end $$;

-- ───────── mark any planned/pending transaction received (or paid)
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
end $$;

-- ───────── deleting a project removes what was still expected, keeps real money
create or replace function public.delete_project_installments()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions
  where source_id = old.id and source_type in ('salla','freelance') and status in ('planned','pending');
  return old;
end $$;
create trigger projects_delete_installments before delete on public.projects
  for each row execute function public.delete_project_installments();

-- ───────── repeating tasks keep their client/project
create or replace function public.complete_task(task_id uuid)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  t public.tasks;
  next_id uuid;
  anchor date;
begin
  select * into t from public.tasks where id = task_id for update;
  if not found then raise exception 'task not found'; end if;

  update public.tasks set completed = true, completed_at = coalesce(completed_at, now()) where id = task_id;

  if t.frequency <> 'once' and not exists (select 1 from public.tasks where parent_task_id = t.id) then
    anchor := coalesce(t.anchor_date, t.due_date);
    insert into public.tasks (title, description, category, priority, frequency, "interval", due_date, anchor_date,
                              parent_task_id, notes, client_id, project_id)
    values (t.title, t.description, t.category, t.priority, t.frequency, t."interval",
            public.next_occurrence(anchor, t.due_date, t.frequency, t."interval"), anchor,
            t.id, t.notes, t.client_id, t.project_id)
    returning id into next_id;
  end if;
  return next_id;
end $$;

revoke execute on function public.save_project(jsonb, jsonb) from public, anon;
revoke execute on function public.receive_transaction(uuid, numeric, date) from public, anon;
revoke execute on function public.delete_project_installments() from public, anon, authenticated;
grant execute on function public.save_project(jsonb, jsonb) to authenticated;
grant execute on function public.receive_transaction(uuid, numeric, date) to authenticated;
