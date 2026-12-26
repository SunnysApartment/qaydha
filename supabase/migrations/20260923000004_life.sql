-- Phase 4: tasks, shopping, pharmacy, notes.

-- ───────── Shared schedule math (also used by pay_recurring)
-- First occurrence after `after`. Monthly/yearly are anchored so Jan 31 → Feb 28 → Mar 31.
create or replace function public.next_occurrence(anchor date, after date, frequency text, step int)
returns date
language plpgsql immutable set search_path = public as $$
declare
  months int;
  k int := 1;
  nxt date;
begin
  if frequency in ('monthly','yearly') then
    months := step * (case frequency when 'yearly' then 12 else 1 end);
    loop
      nxt := (anchor + make_interval(months => months * k))::date;
      exit when nxt > after;
      k := k + 1;
    end loop;
    return nxt;
  end if;
  return after + step * (case frequency when 'weekly' then 7 else 1 end);
end $$;

create or replace function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  tx_id uuid;
  nxt date;
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
  values ('expense', paid_amount, r.currency, r.category_id, paid_on, r.name, 'recurring', r.id, 'completed')
  returning id into tx_id;

  nxt := public.next_occurrence(r.start_date, r.next_due_date, r.frequency, r."interval");
  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;

  return tx_id;
end $$;

-- ───────── tasks
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  title text not null check (length(trim(title)) > 0),
  description text,
  category text,
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  frequency text not null default 'once' check (frequency in ('once','daily','weekly','monthly','yearly')),
  "interval" int not null default 1 check ("interval" between 1 and 365),
  due_date date,
  anchor_date date, -- schedule anchor carried to each generated instance
  completed boolean not null default false,
  completed_at timestamptz,
  parent_task_id uuid references public.tasks on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (frequency = 'once' or due_date is not null)
);
create index on public.tasks (user_id, completed, due_date);
create index on public.tasks (parent_task_id);

-- Complete a task; a repeating task spawns its next instance exactly once (re-completing is a no-op).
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
    insert into public.tasks (title, description, category, priority, frequency, "interval", due_date, anchor_date, parent_task_id, notes)
    values (t.title, t.description, t.category, t.priority, t.frequency, t."interval",
            public.next_occurrence(anchor, t.due_date, t.frequency, t."interval"), anchor, t.id, t.notes)
    returning id into next_id;
  end if;
  return next_id;
end $$;

-- ───────── shopping
create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  category text,
  quantity numeric(10,2) not null default 1 check (quantity > 0),
  estimated_price numeric(14,2) check (estimated_price >= 0),
  actual_price numeric(14,2) check (actual_price >= 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  due_date date,
  purchased boolean not null default false,
  purchased_at date,
  expense_transaction_id uuid references public.transactions on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.shopping_items (user_id, purchased);

-- ───────── pharmacy (repeat_interval_days null = one-off)
create table public.pharmacy_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  quantity numeric(10,2) not null default 1 check (quantity > 0),
  estimated_price numeric(14,2) check (estimated_price >= 0),
  actual_price numeric(14,2) check (actual_price >= 0),
  currency text not null default 'EGP' check (currency in ('EGP','SAR','USD','EUR')),
  purchase_date date,
  repeat_interval_days int check (repeat_interval_days between 1 and 365),
  next_reminder date,
  purchased boolean not null default false,
  expense_transaction_id uuid references public.transactions on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.pharmacy_items (user_id, purchased, next_reminder);

-- Buying: optional completed expense (Shopping / Pharmacy category) linked back to the item.
create or replace function public.purchase_shopping_item(item_id uuid, price numeric, bought_on date, create_expense boolean)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  it public.shopping_items;
  tx_id uuid;
begin
  select * into it from public.shopping_items where id = item_id for update;
  if not found then raise exception 'item not found'; end if;
  if it.purchased then raise exception 'item already purchased'; end if;

  if create_expense and price > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
    values ('expense', price, it.currency,
            (select id from public.categories where type = 'expense' and name = 'Shopping' order by sort_order limit 1),
            bought_on, it.name, 'shopping', it.id, 'completed')
    returning id into tx_id;
  end if;

  update public.shopping_items
  set purchased = true, purchased_at = bought_on, actual_price = price, expense_transaction_id = tx_id
  where id = item_id;
  return tx_id;
end $$;

create or replace function public.purchase_pharmacy_item(item_id uuid, price numeric, bought_on date, create_expense boolean)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  it public.pharmacy_items;
  tx_id uuid;
begin
  select * into it from public.pharmacy_items where id = item_id for update;
  if not found then raise exception 'item not found'; end if;
  if it.purchased then raise exception 'item already purchased'; end if;

  if create_expense and price > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status)
    values ('expense', price, it.currency,
            (select id from public.categories where type = 'expense' and name = 'Pharmacy' order by sort_order limit 1),
            bought_on, it.name, 'pharmacy', it.id, 'completed')
    returning id into tx_id;
  end if;

  -- Repeating items stay on the list and come due again; one-offs are done.
  update public.pharmacy_items set
    purchase_date = bought_on,
    actual_price = price,
    expense_transaction_id = coalesce(tx_id, expense_transaction_id),
    purchased = repeat_interval_days is null,
    next_reminder = case when repeat_interval_days is null then null else bought_on + repeat_interval_days end
  where id = item_id;
  return tx_id;
end $$;

-- ───────── notes
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  title text not null check (length(trim(title)) > 0),
  content text,
  category text,
  reminder_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.notes (user_id, updated_at desc);

-- ───────── triggers, RLS, grants
do $$
declare t text;
begin
  foreach t in array array['tasks','shopping_items','pharmacy_items','notes'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "owner access" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

revoke execute on function public.complete_task(uuid) from public, anon;
revoke execute on function public.purchase_shopping_item(uuid, numeric, date, boolean) from public, anon;
revoke execute on function public.purchase_pharmacy_item(uuid, numeric, date, boolean) from public, anon;
revoke execute on function public.next_occurrence(date, date, text, int) from public, anon;
grant execute on function public.complete_task(uuid) to authenticated;
grant execute on function public.purchase_shopping_item(uuid, numeric, date, boolean) to authenticated;
grant execute on function public.purchase_pharmacy_item(uuid, numeric, date, boolean) to authenticated;
grant execute on function public.next_occurrence(date, date, text, int) to authenticated;
