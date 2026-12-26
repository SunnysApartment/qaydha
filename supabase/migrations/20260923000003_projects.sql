-- Phase 3: Salla + freelance projects.
-- A project is an income commitment; receiving payment creates the actual income transaction.

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  type text not null check (type in ('salla','freelance')),
  client text,
  store text, -- Salla store name
  title text not null check (length(trim(title)) > 0),
  description text,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  start_date date,
  due_date date,
  expected_payment_date date,
  actual_payment_date date,
  -- lead = not committed yet, so it never counts as expected income
  status text not null default 'in_progress'
    check (status in ('lead','in_progress','waiting_payment','paid','cancelled')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.projects (user_id, type, status);

create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

alter table public.projects enable row level security;
create policy "owner access" on public.projects for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Record payment atomically: completed income transaction + project marked paid.
create or replace function public.receive_project_payment(project_id uuid, paid_amount numeric, paid_on date)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  p public.projects;
  tx_id uuid;
begin
  select * into p from public.projects where id = project_id for update;
  if not found then raise exception 'project not found'; end if;
  if p.status in ('paid','cancelled') then raise exception 'project is already %', p.status; end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  values (
    'income', paid_amount, p.currency,
    -- default income category named after the project type (Salla / Freelance), if the user still has it
    (select id from public.categories where type = 'income' and lower(name) = p.type order by sort_order limit 1),
    paid_on, p.title, p.type, p.id, 'completed'
  )
  returning id into tx_id;

  update public.projects set status = 'paid', actual_payment_date = paid_on where id = project_id;
  return tx_id;
end $$;

revoke execute on function public.receive_project_payment(uuid, numeric, date) from public, anon;
grant execute on function public.receive_project_payment(uuid, numeric, date) to authenticated;
