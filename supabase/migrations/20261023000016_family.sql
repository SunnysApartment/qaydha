-- Family: a page per person (starting with Layla). Money for a person stays Khaled's money: the
-- person_id only says whom an expense is for, or whom an income is for. Transfers carry no person,
-- so their fee rows have none either.

-- ───────── people
create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (btrim(name) <> ''),
  emoji text not null default '🎀',
  color text not null default 'rose' check (color in ('rose','lavender','peach','mint','sky')),
  birthday date,
  clothes_size text,
  shoe_size text,
  notes text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.people (user_id, sort_order);

create trigger people_updated_at before update on public.people
  for each row execute function public.set_updated_at();
alter table public.people enable row level security;
create policy "owner access" on public.people for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ───────── person_id on the rows that can be for someone
alter table public.transactions add column person_id uuid references public.people on delete set null;
alter table public.shopping_items add column person_id uuid references public.people on delete set null;
alter table public.recurring_items add column person_id uuid references public.people on delete set null;
create index on public.transactions (person_id);
create index on public.shopping_items (person_id);
create index on public.recurring_items (person_id);

-- ───────── a person passed to a function must be the caller's (RLS hides other users' people)
create or replace function public.check_person_owned(pid uuid)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if pid is not null and not exists (select 1 from public.people where id = pid) then
    raise exception 'person not found';
  end if;
end $$;
revoke execute on function public.check_person_owned(uuid) from public, anon;
grant execute on function public.check_person_owned(uuid) to authenticated;

-- direct writes too: RLS checks user_id only and foreign keys ignore RLS, so a row could point at another user's person
create or replace function public.check_row_person()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  perform public.check_person_owned(new.person_id);
  return new;
end $$;
create trigger transactions_person_owned before insert or update of person_id on public.transactions
  for each row execute function public.check_row_person();
create trigger shopping_items_person_owned before insert or update of person_id on public.shopping_items
  for each row execute function public.check_row_person();
create trigger recurring_items_person_owned before insert or update of person_id on public.recurring_items
  for each row execute function public.check_row_person();
revoke execute on function public.check_row_person() from public, anon, authenticated;

-- ───────── manual income / expense: now also carries person_id; its fee row copies it (and, as in
-- 20261023000015_wallets_fee_currency.sql, follows the expense's currency)
create or replace function public.save_transaction(p jsonb, p_fee numeric default 0)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  tid uuid := nullif(p->>'id', '')::uuid;
  tx_type text := p->>'type';
  wid uuid := nullif(p->>'wallet_id', '')::uuid;
  pid uuid := nullif(p->>'person_id', '')::uuid;
  fee_amount numeric := coalesce(p_fee, 0);
  tx public.transactions;
  fee_id uuid;
begin
  if tx_type not in ('income','expense') then raise exception 'type must be income or expense'; end if;
  if fee_amount < 0 then raise exception 'fee can''t be negative'; end if;
  if fee_amount > 0 and tx_type <> 'expense' then raise exception 'only an expense can have a fee'; end if;
  perform public.check_wallet_owned(wid);
  perform public.check_person_owned(pid);

  if tid is null then
    insert into public.transactions (type, amount, currency, category_id, date, description, payment_method, status, notes, wallet_id, person_id)
    values (tx_type, (p->>'amount')::numeric, p->>'currency', nullif(p->>'category_id', '')::uuid, (p->>'date')::date,
            nullif(trim(p->>'description'), ''), nullif(trim(p->>'payment_method'), ''),
            coalesce(nullif(p->>'status', ''), 'completed'), nullif(trim(p->>'notes'), ''), wid, pid)
    returning * into tx;
  else
    update public.transactions set type = tx_type, amount = (p->>'amount')::numeric, currency = p->>'currency',
      category_id = nullif(p->>'category_id', '')::uuid, date = (p->>'date')::date,
      description = nullif(trim(p->>'description'), ''), payment_method = nullif(trim(p->>'payment_method'), ''),
      status = coalesce(nullif(p->>'status', ''), status), notes = nullif(trim(p->>'notes'), ''),
      wallet_id = wid, person_id = pid
    where id = tid
    returning * into tx;
    if not found then raise exception 'transaction not found'; end if;
  end if;

  -- the fee row mirrors its expense: same date, wallet, status and person
  select id into fee_id from public.transactions where source_type = 'fee' and source_id = tx.id;
  if fee_amount > 0 then
    if fee_id is null then
      insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id)
      values ('expense', fee_amount, tx.currency,
              (select c.id from public.categories c where c.type = 'expense' and c.name = 'Fees' order by c.sort_order limit 1),
              tx.date, 'Fee: ' || coalesce(tx.description, 'payment'), 'fee', tx.id, tx.status, tx.wallet_id, tx.person_id);
    else
      update public.transactions set amount = fee_amount, currency = tx.currency, date = tx.date, status = tx.status,
        wallet_id = tx.wallet_id, person_id = tx.person_id, description = 'Fee: ' || coalesce(tx.description, 'payment')
      where id = fee_id;
    end if;
  elsif fee_id is not null then
    delete from public.transactions where id = fee_id;
  end if;

  return tx.id;
end $$;
revoke execute on function public.save_transaction(jsonb, numeric) from public, anon;
grant execute on function public.save_transaction(jsonb, numeric) to authenticated;

-- ───────── recurring bill paid: the payment is for the bill's person
create or replace function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  tx_id uuid;
  nxt date;
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  perform public.check_wallet_owned(p_wallet_id);

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id)
  values ('expense', paid_amount, r.currency, r.category_id, paid_on, r.name, 'recurring', r.id, 'completed', p_wallet_id, r.person_id)
  returning id into tx_id;

  nxt := public.next_occurrence(r.start_date, r.next_due_date, r.frequency, r."interval");
  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;

  return tx_id;
end $$;
revoke execute on function public.pay_recurring(uuid, numeric, date, uuid) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date, uuid) to authenticated;

-- ───────── shopping item bought: the expense is for the item's person
create or replace function public.purchase_shopping_item(item_id uuid, price numeric, bought_on date, create_expense boolean, p_wallet_id uuid default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  it public.shopping_items;
  tx_id uuid;
begin
  select * into it from public.shopping_items where id = item_id for update;
  if not found then raise exception 'item not found'; end if;
  if it.purchased then raise exception 'item already purchased'; end if;
  perform public.check_wallet_owned(p_wallet_id);

  if create_expense and price > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id)
    values ('expense', price, it.currency,
            (select id from public.categories where type = 'expense' and name = 'Shopping' order by sort_order limit 1),
            bought_on, it.name, 'shopping', it.id, 'completed', p_wallet_id, it.person_id)
    returning id into tx_id;
  end if;

  update public.shopping_items
  set purchased = true, purchased_at = bought_on, actual_price = price, expense_transaction_id = tx_id
  where id = item_id;
  return tx_id;
end $$;
revoke execute on function public.purchase_shopping_item(uuid, numeric, date, boolean, uuid) from public, anon;
grant execute on function public.purchase_shopping_item(uuid, numeric, date, boolean, uuid) to authenticated;
