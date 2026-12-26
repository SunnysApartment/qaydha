-- Wallets: where the money is (bank, mobile wallet, card, cash), transfers between them, and fees.
-- A fee is an ordinary expense in the "Fees" category with source_type 'fee'; its source_id is the
-- transfer's or the expense's id. Balances are computed by the app from these rows.

-- ───────── wallets
create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (btrim(name) <> ''),
  kind text not null default 'cash' check (kind in ('bank','wallet','card','cash')),  -- icon only
  opening_balance numeric(14,2) not null default 0,
  opening_date date not null default current_date,
  archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.wallets (user_id, sort_order);

-- ───────── transfers between two wallets of the same user
create table public.transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  from_wallet_id uuid not null references public.wallets on delete restrict,
  to_wallet_id uuid not null references public.wallets on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  date date not null default current_date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_wallet_id <> to_wallet_id)
);
create index on public.transfers (user_id, date);
create index on public.transfers (from_wallet_id);
create index on public.transfers (to_wallet_id);

-- ───────── transactions: the wallet a payment came from / went into, and the 'fee' source
alter table public.transactions add column wallet_id uuid references public.wallets on delete restrict;
create index on public.transactions (wallet_id);
alter table public.transactions drop constraint transactions_source_type_check;
alter table public.transactions add constraint transactions_source_type_check check (source_type in
  ('manual','recurring','salla','freelance','gam3ya','shopping','pharmacy','fee'));
-- one fee row per transfer or expense
create unique index transactions_one_fee_per_source on public.transactions (source_id) where source_type = 'fee';

-- ───────── triggers, RLS
create trigger wallets_updated_at before update on public.wallets
  for each row execute function public.set_updated_at();
create trigger transfers_updated_at before update on public.transfers
  for each row execute function public.set_updated_at();

alter table public.wallets enable row level security;
create policy "owner access" on public.wallets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter table public.transfers enable row level security;
create policy "owner access" on public.transfers for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ───────── default "Fees" category: existing users get it now, new users via handle_new_user
insert into public.categories (user_id, name, type, sort_order)
select u.id, 'Fees', 'expense', 14 from auth.users u
where not exists (select 1 from public.categories c where c.user_id = u.id and c.type = 'expense' and c.name = 'Fees');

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
    ('Gam3ya','expense',13), ('Fees','expense',14), ('Other','expense',99),
    ('Salary','income',1), ('Salla','income',2), ('Freelance','income',3), ('Gam3ya','income',4), ('Other','income',99)
  ) as c(name, type, ord);
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ───────── a fee follows its transfer or expense: delete the fee row when the parent goes
create or replace function public.delete_fee_rows()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions where source_type = 'fee' and source_id = old.id;
  return old;
end $$;
create trigger transfers_delete_fee before delete on public.transfers
  for each row execute function public.delete_fee_rows();
create trigger transactions_delete_fee before delete on public.transactions
  for each row execute function public.delete_fee_rows();
revoke execute on function public.delete_fee_rows() from public, anon, authenticated;

-- ───────── a wallet passed to a function must be the caller's (RLS hides other users' wallets)
create or replace function public.check_wallet_owned(wid uuid)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if wid is not null and not exists (select 1 from public.wallets where id = wid) then
    raise exception 'wallet not found';
  end if;
end $$;
revoke execute on function public.check_wallet_owned(uuid) from public, anon;
grant execute on function public.check_wallet_owned(uuid) to authenticated;

-- direct writes too: RLS checks user_id only and foreign keys ignore RLS, so a row could point at another user's wallet
create or replace function public.check_row_wallets()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if tg_table_name = 'transfers' then
    perform public.check_wallet_owned(new.from_wallet_id);
    perform public.check_wallet_owned(new.to_wallet_id);
  else
    perform public.check_wallet_owned(new.wallet_id);
  end if;
  return new;
end $$;
create trigger transactions_wallet_owned before insert or update of wallet_id on public.transactions
  for each row execute function public.check_row_wallets();
create trigger transfers_wallets_owned before insert or update of from_wallet_id, to_wallet_id on public.transfers
  for each row execute function public.check_row_wallets();
revoke execute on function public.check_row_wallets() from public, anon, authenticated;

-- ───────── transfer between wallets, with an optional fee taken from the From wallet
create or replace function public.save_transfer(p_id uuid, p_from uuid, p_to uuid, p_amount numeric, p_fee numeric, p_date date, p_note text)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  tr public.transfers;
  fee_id uuid;
begin
  if p_from is null or p_to is null or p_from = p_to then raise exception 'choose two different wallets'; end if;
  perform public.check_wallet_owned(p_from);
  perform public.check_wallet_owned(p_to);
  if coalesce(p_fee, 0) < 0 then raise exception 'fee can''t be negative'; end if;

  if p_id is null then
    insert into public.transfers (from_wallet_id, to_wallet_id, amount, date, note)
    values (p_from, p_to, p_amount, coalesce(p_date, current_date), nullif(trim(p_note), ''))
    returning * into tr;
  else
    update public.transfers set from_wallet_id = p_from, to_wallet_id = p_to, amount = p_amount,
      date = coalesce(p_date, date), note = nullif(trim(p_note), '')
    where id = p_id
    returning * into tr;
    if not found then raise exception 'transfer not found'; end if;
  end if;

  select id into fee_id from public.transactions where source_type = 'fee' and source_id = tr.id;
  if coalesce(p_fee, 0) > 0 then
    if fee_id is null then
      insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
      values ('expense', p_fee, 'EGP',
              (select c.id from public.categories c where c.type = 'expense' and c.name = 'Fees' order by c.sort_order limit 1),
              tr.date, 'Fee: ' || coalesce(tr.note, 'transfer'), 'fee', tr.id, 'completed', tr.from_wallet_id);
    else
      update public.transactions set amount = p_fee, date = tr.date, wallet_id = tr.from_wallet_id,
        description = 'Fee: ' || coalesce(tr.note, 'transfer')
      where id = fee_id;
    end if;
  elsif fee_id is not null then
    delete from public.transactions where id = fee_id;
  end if;

  return tr.id;
end $$;
revoke execute on function public.save_transfer(uuid, uuid, uuid, numeric, numeric, date, text) from public, anon;
grant execute on function public.save_transfer(uuid, uuid, uuid, numeric, numeric, date, text) to authenticated;

-- ───────── manual income / expense from the Expense and Income forms, with its fee row, in one step
-- Writes only the fields the form sends (plus wallet_id). Fees are for expenses only.
create or replace function public.save_transaction(p jsonb, p_fee numeric default 0)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  tid uuid := nullif(p->>'id', '')::uuid;
  tx_type text := p->>'type';
  wid uuid := nullif(p->>'wallet_id', '')::uuid;
  fee_amount numeric := coalesce(p_fee, 0);
  tx public.transactions;
  fee_id uuid;
begin
  if tx_type not in ('income','expense') then raise exception 'type must be income or expense'; end if;
  if fee_amount < 0 then raise exception 'fee can''t be negative'; end if;
  if fee_amount > 0 and tx_type <> 'expense' then raise exception 'only an expense can have a fee'; end if;
  perform public.check_wallet_owned(wid);

  if tid is null then
    insert into public.transactions (type, amount, currency, category_id, date, description, payment_method, status, notes, wallet_id)
    values (tx_type, (p->>'amount')::numeric, p->>'currency', nullif(p->>'category_id', '')::uuid, (p->>'date')::date,
            nullif(trim(p->>'description'), ''), nullif(trim(p->>'payment_method'), ''),
            coalesce(nullif(p->>'status', ''), 'completed'), nullif(trim(p->>'notes'), ''), wid)
    returning * into tx;
  else
    update public.transactions set type = tx_type, amount = (p->>'amount')::numeric, currency = p->>'currency',
      category_id = nullif(p->>'category_id', '')::uuid, date = (p->>'date')::date,
      description = nullif(trim(p->>'description'), ''), payment_method = nullif(trim(p->>'payment_method'), ''),
      status = coalesce(nullif(p->>'status', ''), status), notes = nullif(trim(p->>'notes'), ''), wallet_id = wid
    where id = tid
    returning * into tx;
    if not found then raise exception 'transaction not found'; end if;
  end if;

  -- the fee row mirrors its expense: same date, wallet and status
  select id into fee_id from public.transactions where source_type = 'fee' and source_id = tx.id;
  if fee_amount > 0 then
    if fee_id is null then
      insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
      values ('expense', fee_amount, tx.currency,
              (select c.id from public.categories c where c.type = 'expense' and c.name = 'Fees' order by c.sort_order limit 1),
              tx.date, 'Fee: ' || coalesce(tx.description, 'payment'), 'fee', tx.id, tx.status, tx.wallet_id);
    else
      update public.transactions set amount = fee_amount, date = tx.date, status = tx.status, wallet_id = tx.wallet_id,
        description = 'Fee: ' || coalesce(tx.description, 'payment')
      where id = fee_id;
    end if;
  elsif fee_id is not null then
    delete from public.transactions where id = fee_id;
  end if;

  return tx.id;
end $$;
revoke execute on function public.save_transaction(jsonb, numeric) from public, anon;
grant execute on function public.save_transaction(jsonb, numeric) to authenticated;

-- ───────── completion functions gain p_wallet_id (drop the old signature so PostgREST sees one function)

drop function if exists public.pay_recurring(uuid, numeric, date);
create function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null)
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

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
  values ('expense', paid_amount, r.currency, r.category_id, paid_on, r.name, 'recurring', r.id, 'completed', p_wallet_id)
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

drop function if exists public.receive_transaction(uuid, numeric, date);
create function public.receive_transaction(tx_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  tx public.transactions;
begin
  select * into tx from public.transactions where id = tx_id for update;
  if not found then raise exception 'transaction not found'; end if;
  if tx.status not in ('planned','pending') then raise exception 'already %', tx.status; end if;
  perform public.check_wallet_owned(p_wallet_id);

  update public.transactions set status = 'completed', amount = paid_amount, date = paid_on,
    wallet_id = coalesce(p_wallet_id, wallet_id) where id = tx_id;

  -- the fee of a planned expense completes with it, from the same wallet
  update public.transactions f set status = 'completed', date = paid_on, wallet_id = p.wallet_id
  from public.transactions p
  where p.id = tx_id and f.source_type = 'fee' and f.source_id = tx_id and f.status in ('planned','pending');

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
revoke execute on function public.receive_transaction(uuid, numeric, date, uuid) from public, anon;
grant execute on function public.receive_transaction(uuid, numeric, date, uuid) to authenticated;

drop function if exists public.purchase_shopping_item(uuid, numeric, date, boolean);
create function public.purchase_shopping_item(item_id uuid, price numeric, bought_on date, create_expense boolean, p_wallet_id uuid default null)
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
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', price, it.currency,
            (select id from public.categories where type = 'expense' and name = 'Shopping' order by sort_order limit 1),
            bought_on, it.name, 'shopping', it.id, 'completed', p_wallet_id)
    returning id into tx_id;
  end if;

  update public.shopping_items
  set purchased = true, purchased_at = bought_on, actual_price = price, expense_transaction_id = tx_id
  where id = item_id;
  return tx_id;
end $$;
revoke execute on function public.purchase_shopping_item(uuid, numeric, date, boolean, uuid) from public, anon;
grant execute on function public.purchase_shopping_item(uuid, numeric, date, boolean, uuid) to authenticated;

drop function if exists public.purchase_pharmacy_item(uuid, numeric, date, boolean);
create function public.purchase_pharmacy_item(item_id uuid, price numeric, bought_on date, create_expense boolean, p_wallet_id uuid default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  it public.pharmacy_items;
  tx_id uuid;
begin
  select * into it from public.pharmacy_items where id = item_id for update;
  if not found then raise exception 'item not found'; end if;
  if it.purchased then raise exception 'item already purchased'; end if;
  perform public.check_wallet_owned(p_wallet_id);

  if create_expense and price > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', price, it.currency,
            (select id from public.categories where type = 'expense' and name = 'Pharmacy' order by sort_order limit 1),
            bought_on, it.name, 'pharmacy', it.id, 'completed', p_wallet_id)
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
revoke execute on function public.purchase_pharmacy_item(uuid, numeric, date, boolean, uuid) from public, anon;
grant execute on function public.purchase_pharmacy_item(uuid, numeric, date, boolean, uuid) to authenticated;
