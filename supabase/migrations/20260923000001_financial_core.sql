-- Phase 2: financial core.
-- Every user-owned table has user_id + RLS restricted to auth.uid().

create extension if not exists pgcrypto;

-- Shared updated_at trigger
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ───────────────────────── settings (one row per user)
create table public.settings (
  user_id uuid primary key references auth.users on delete cascade default auth.uid(),
  base_currency text not null default 'EGP' check (base_currency in ('EGP','SAR','USD','EUR')),
  starting_balance numeric(14,2) not null default 0,
  starting_balance_date date not null default current_date,
  updated_at timestamptz not null default now()
);

-- ───────────────────────── exchange_rates: 1 <currency> = rate × base_currency
create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  currency text not null check (currency in ('EGP','SAR','USD','EUR')),
  rate numeric(14,6) not null check (rate > 0),
  updated_at timestamptz not null default now(),
  unique (user_id, currency)
);

-- ───────────────────────── categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  type text not null check (type in ('expense','income','task','shopping','pharmacy','work')),
  icon text,
  color text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.categories (user_id, type);

-- ───────────────────────── recurring_items
-- Replaces the spec's separate subscriptions / work_tools / recurring_items tables.
-- kind splits personal vs work; cycle = interval × frequency (quarterly = 3 × monthly).
create table public.recurring_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  kind text not null default 'personal' check (kind in ('personal','work')),
  name text not null check (length(trim(name)) > 0),
  provider text,
  plan text,
  description text,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  category_id uuid references public.categories on delete set null,
  frequency text not null default 'monthly' check (frequency in ('daily','weekly','monthly','yearly')),
  "interval" int not null default 1 check ("interval" between 1 and 120),
  start_date date not null,
  next_due_date date not null,
  end_date date,
  status text not null default 'active' check (status in ('active','paused','cancelled','expired')),
  account_identifier text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (next_due_date >= start_date),
  check (end_date is null or end_date >= start_date)
);
create index on public.recurring_items (user_id, status, next_due_date);

-- ───────────────────────── transactions
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  type text not null check (type in ('income','expense')),
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  category_id uuid references public.categories on delete set null,
  date date not null default current_date,
  description text,
  payment_method text,
  source_type text not null default 'manual' check (source_type in
    ('manual','recurring','salla','freelance','gam3ya','shopping','pharmacy')),
  source_id uuid,
  status text not null default 'completed' check (status in ('planned','pending','completed','cancelled')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.transactions (user_id, date);

create trigger settings_updated_at before update on public.settings
  for each row execute function public.set_updated_at();
create trigger exchange_rates_updated_at before update on public.exchange_rates
  for each row execute function public.set_updated_at();
create trigger recurring_items_updated_at before update on public.recurring_items
  for each row execute function public.set_updated_at();
create trigger transactions_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();

-- ───────────────────────── RLS: owner-only access on every table
do $$
declare t text;
begin
  foreach t in array array['settings','exchange_rates','categories','recurring_items','transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "owner access" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- ───────────────────────── Mark a recurring item paid, atomically:
-- inserts a completed expense and advances next_due_date by one cycle.
-- Runs as the caller (security invoker), so RLS still applies.
create or replace function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  tx_id uuid;
  step int;
  k int := 1;
  nxt date;
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  values ('expense', paid_amount, r.currency, r.category_id, paid_on, r.name, 'recurring', r.id, 'completed')
  returning id into tx_id;

  -- Next occurrence is computed from start_date so month-end days don't drift (Jan 31 → Feb 28 → Mar 31).
  if r.frequency in ('monthly','yearly') then
    step := r."interval" * (case r.frequency when 'yearly' then 12 else 1 end);
    loop
      nxt := (r.start_date + make_interval(months => step * k))::date;
      exit when nxt > r.next_due_date;
      k := k + 1;
    end loop;
  else
    nxt := r.next_due_date + r."interval" * (case r.frequency when 'weekly' then 7 else 1 end);
  end if;

  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;

  return tx_id;
end $$;

-- ───────────────────────── New user bootstrap: settings row + default categories
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.settings (user_id) values (new.id);
  insert into public.categories (user_id, name, type, sort_order)
  select new.id, c.name, c.type, c.ord
  from (values
    ('Home','expense',1), ('Groceries','expense',2), ('Utilities','expense',3), ('Internet','expense',4),
    ('Transportation','expense',5), ('Food','expense',6), ('Pharmacy','expense',7), ('Personal','expense',8),
    ('Shopping','expense',9), ('Maintenance','expense',10), ('Work','expense',11), ('Subscriptions','expense',12),
    ('Gam3ya','expense',13), ('Other','expense',99),
    ('Salary','income',1), ('Salla','income',2), ('Freelance','income',3), ('Gam3ya','income',4), ('Other','income',99)
  ) as c(name, type, ord);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
