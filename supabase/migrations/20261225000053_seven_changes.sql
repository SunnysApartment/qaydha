-- Seven changes the owner asked for: internet in Home Bills, a fee while paying, renaming a category, Home as someone an
-- expense is for, a project that was lost, and what a service taken off a bill still owes on it.

-- ───────── internet: a home bill that can be paid several times a month
alter table public.transactions drop constraint transactions_bill_kind_check;
alter table public.transactions add constraint transactions_bill_kind_check check (bill_kind in ('electricity','water','gas','internet'));
drop index public.transactions_one_home_bill;
create unique index transactions_one_home_bill on public.transactions (user_id, bill_kind, bill_month)
  where source_type = 'home_bill' and bill_kind <> 'internet';

-- ───────── Home: one row per account beside the family, so "For" can say Home
alter table public.people add column is_home boolean not null default false;
create unique index people_one_home on public.people (user_id) where is_home;
insert into public.people (user_id, name, emoji, color, sort_order, is_home)
select id, 'Home', '🏠', 'sky', -1, true from auth.users;
-- Deleting it would turn everything for Home back into Me. A policy, not a trigger: deleting the account still works.
create policy "home stays" on public.people as restrictive for delete to authenticated using (not is_home);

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
  insert into public.profiles (user_id, full_name)
  values (new.id, left(nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name')), ''), 80));
  insert into public.people (user_id, name, emoji, color, sort_order, is_home) values (new.id, 'Home', '🏠', 'sky', -1, true);
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Moves expenses and bills from one person to another, in the categories picked (null = Me; p_none: those with no category).
create function public.move_person_money(p_from uuid, p_to uuid, p_categories uuid[], p_none boolean default false)
returns integer
language plpgsql security invoker set search_path = public as $$
declare
  n integer;
begin
  update public.transactions set person_id = p_to
  where type = 'expense' and person_id is not distinct from p_from
    and (category_id = any(p_categories) or (p_none and category_id is null));
  get diagnostics n = row_count;
  -- the bills too, or their next payments would be for the old person again
  update public.recurring_items set person_id = p_to
  where type = 'expense' and person_id is not distinct from p_from
    and (category_id = any(p_categories) or (p_none and category_id is null));
  return n;
end $$;
revoke execute on function public.move_person_money(uuid, uuid, uuid[], boolean) from public, anon;
grant execute on function public.move_person_money(uuid, uuid, uuid[], boolean) to authenticated;

-- ───────── the name you give a category. `name` stays the one the app files by (a transfer fee in "Fees", a fill-up in
-- "Fuel"), so a renamed category keeps getting them. Screens show label, or name when there is none.
alter table public.categories add column label text check (btrim(label) <> '');

create function public.rename_category(cat_id uuid, new_name text)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  cat public.categories;
  v_name text := btrim(new_name);
begin
  if coalesce(v_name, '') = '' then raise exception 'category name missing'; end if;
  select * into cat from public.categories where id = cat_id for update;
  if not found then raise exception 'category not found'; end if;
  if exists (select 1 from public.categories where type = cat.type and id <> cat_id
             and lower(btrim(coalesce(label, name))) = lower(v_name)) then
    raise exception 'a category with this name already exists';
  end if;
  update public.categories set label = v_name where id = cat_id;
  if cat.type = 'expense' then  -- shopping items keep their category as text
    update public.shopping_items set category = v_name
    where lower(btrim(category)) = lower(btrim(coalesce(cat.label, cat.name)));
  end if;
end $$;
revoke execute on function public.rename_category(uuid, text) from public, anon;
grant execute on function public.rename_category(uuid, text) to authenticated;

-- As in 20261031000020_shopping.sql, finding the category by the name it shows too.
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
            coalesce(
              (select id from public.categories where type = 'expense' and lower(btrim(it.category)) in (lower(btrim(label)), lower(name))
               order by (lower(btrim(coalesce(label, name))) = lower(btrim(it.category))) desc, sort_order limit 1),
              (select id from public.categories where type = 'expense' and name = 'Shopping' order by sort_order limit 1)),
            bought_on, it.name, 'shopping', it.id, 'completed', p_wallet_id, it.person_id)
    returning id into tx_id;
  end if;

  update public.shopping_items
  set purchased = true, purchased_at = bought_on, actual_price = price, expense_transaction_id = tx_id
  where id = item_id;
  return tx_id;
end $$;

-- ───────── a project that was lost: what was received stays, what wasn't is no longer expected
alter table public.projects add column stop_reason text
  check (stop_reason in ('client_stopped','not_paid','disagreement','i_stopped','other'));

create function public.stop_project(p_id uuid, p_reason text, p_notes text default null)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  update public.projects set status = 'cancelled', stop_reason = p_reason, notes = nullif(btrim(p_notes), '') where id = p_id;
  if not found then raise exception 'project not found'; end if;
  delete from public.transactions
  where source_id = p_id and source_type in ('salla','freelance') and status in ('planned','pending');
end $$;
revoke execute on function public.stop_project(uuid, text, text) from public, anon;
grant execute on function public.stop_project(uuid, text, text) to authenticated;

-- ───────── still owed on a bill: a service taken off the phone bill can have one more charge coming on it. It waits as a
-- planned expense of the service, dated with the phone bill and paid with it.
alter table public.transactions
  add column on_bill uuid references public.recurring_items on delete set null,
  add constraint transactions_on_bill_expense check (on_bill is null or (type = 'expense' and source_type = 'recurring'));
create index transactions_on_bill_idx on public.transactions (on_bill) where on_bill is not null;

-- Foreign keys ignore RLS: this stops a row pointing at another user's bill.
create function public.check_row_on_bill()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.on_bill is not null and not exists (select 1 from public.recurring_items where id = new.on_bill and type = 'expense') then
    raise exception 'bill not found';
  end if;
  return new;
end $$;
create trigger transactions_on_bill_owned before insert or update of on_bill on public.transactions
  for each row execute function public.check_row_on_bill();
revoke execute on function public.check_row_on_bill() from public, anon, authenticated;

-- Sets what `p_item` still owes on `p_bill` (one at a time per service); no bill or no amount clears it.
create function public.set_owed_on_bill(p_item uuid, p_bill uuid default null, p_amount numeric default null, p_label text default null)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  h public.recurring_items;
begin
  select * into r from public.recurring_items where id = p_item and type = 'expense' for update;
  if not found then raise exception 'recurring item not found'; end if;
  if p_bill is null or coalesce(p_amount, 0) = 0 then
    delete from public.transactions
    where source_type = 'recurring' and source_id = p_item and on_bill is not null and status = 'planned';
    return;
  end if;
  if p_amount < 0 then raise exception 'charge below zero'; end if;
  select * into h from public.recurring_items where id = p_bill and id <> p_item and type = 'expense' and charged_to is null;
  if not found then raise exception 'bill not found'; end if;
  update public.transactions set amount = p_amount, currency = h.currency, date = h.next_due_date, on_bill = h.id
  where source_type = 'recurring' and source_id = p_item and on_bill is not null and status = 'planned';
  if not found then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, person_id, on_bill)
    values ('expense', p_amount, h.currency, r.category_id, h.next_due_date, coalesce(nullif(btrim(p_label), ''), r.name),
            'recurring', r.id, 'planned', r.person_id, h.id);
  end if;
end $$;
revoke execute on function public.set_owed_on_bill(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.set_owed_on_bill(uuid, uuid, numeric, text) to authenticated;

-- As in 20261222000052_charged_to.sql, also moving what's still owed on the bill.
create or replace function public.move_charged_bills()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  update public.recurring_items set
    status = case when end_date < new.next_due_date then 'expired' else status end,
    next_due_date = case when end_date < new.next_due_date then next_due_date else new.next_due_date end
  where charged_to = new.id and status = 'active';
  -- what's still owed on this bill comes with its next one
  update public.transactions set date = new.next_due_date where on_bill = new.id and status = 'planned';
  return null;
end $$;
revoke execute on function public.move_charged_bills() from public, anon, authenticated;

-- ───────── a fee while paying: the amount saved is what was typed plus the fee, as in an expense's form
-- As in 20261107000040_home_bill_rules.sql, with the fee, internet, and new bills for Home.
create or replace function public.save_home_bill(b jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  bid uuid := nullif(b->>'id', '')::uuid;
  v_kind text := b->>'bill_kind';
  v_month date := date_trunc('month', (b->>'bill_month')::date)::date;
  v_paid boolean := coalesce((b->>'paid')::boolean, false);
  v_wallet uuid := case when v_paid then nullif(b->>'wallet_id', '')::uuid end;
  v_category uuid;
  -- null: an app from before the Fee box saved it, so a bill's fee stays as it was
  v_fee numeric := case when not v_paid then 0 when b ? 'fee' then round(coalesce(nullif(b->>'fee', '')::numeric, 0), 2) end;
  saved uuid;
begin
  if bid is null then raise exception 'bill id missing'; end if;
  if v_fee < 0 then raise exception 'fee can''t be negative'; end if;
  -- internet is topped up more than once in a month; the others come once
  if v_kind <> 'internet' and exists (select 1 from public.transactions
             where source_type = 'home_bill' and bill_kind = v_kind and bill_month = v_month and id <> bid) then
    raise exception 'a bill for this month already exists';
  end if;
  -- only a new bill needs it: editing one must not remake a category that was renamed or deleted
  if not exists (select 1 from public.transactions where id = bid) then
    if v_kind = 'internet' then
      select id into v_category from public.categories
      where type = 'expense' and (name ilike '%internet%' or name like '%نترنت%') order by sort_order limit 1;
    end if;
    v_category := coalesce(v_category, public.utilities_category());
  end if;

  insert into public.transactions (id, type, amount, currency, category_id, date, description, source_type, status, wallet_id,
                                   notes, bill_kind, bill_month, meter_reading, fee, person_id)
  values (bid, 'expense', (b->>'amount')::numeric + coalesce(v_fee, 0), coalesce((select base_currency from public.settings limit 1), 'EGP'),
          v_category, (b->>'date')::date, b->>'label', 'home_bill',
          case when v_paid then 'completed' else 'planned' end, v_wallet, nullif(btrim(b->>'notes'), ''),
          v_kind, v_month, nullif(b->>'meter_reading', '')::numeric, coalesce(v_fee, 0),
          (select id from public.people where is_home limit 1))
  on conflict (id) do update set
    amount = excluded.amount, date = excluded.date, description = excluded.description, status = excluded.status,
    wallet_id = excluded.wallet_id, notes = excluded.notes, bill_kind = excluded.bill_kind, bill_month = excluded.bill_month,
    meter_reading = excluded.meter_reading, fee = coalesce(v_fee, public.transactions.fee)
  where public.transactions.source_type = 'home_bill'
  returning id into saved;

  if saved is null then raise exception 'bill not found'; end if;
  return saved;
end $$;

-- As in 20261221000050_pay_off_wallet.sql, with p_fee (a new last parameter, so the old one goes).
drop function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric, boolean, uuid);
create function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                      p_wallet_amount numeric default null, p_take_off numeric default null,
                                      p_off_wallet boolean default false, p_loan_id uuid default null,
                                      p_fee numeric default 0)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  tx_id uuid;
  nxt date;
  a record;
  left_over numeric := round(coalesce(p_take_off, 0), 2);
  part numeric;
  outside boolean := coalesce(p_off_wallet, false) or p_loan_id is not null;
  v_fee numeric := round(coalesce(p_fee, 0), 2);
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  perform public.check_wallet_owned(p_wallet_id);
  if outside and r.type <> 'expense' then raise exception 'only a bill can be paid outside the wallets'; end if;
  if outside and p_wallet_id is not null then raise exception 'paid outside the wallets: no wallet'; end if;
  if v_fee < 0 then raise exception 'fee can''t be negative'; end if;
  if v_fee > 0 and (outside or r.type <> 'expense') then raise exception 'only a bill paid from a wallet can have a fee'; end if;
  if left_over < 0 then raise exception 'take off below zero'; end if;
  if left_over > 0 then
    if r.type <> 'income' then raise exception 'only a salary has advances'; end if;
    if r.currency <> coalesce((select base_currency from public.settings limit 1), 'EGP') then
      raise exception 'an advance needs a salary in the base currency';
    end if;
    if left_over > paid_amount then raise exception 'more than the salary'; end if;
  end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id,
                                   wallet_amount, off_wallet, loan_id, fee)
  values (r.type, paid_amount + v_fee, r.currency, r.category_id, paid_on,  -- a bill's payment, or a salary received
          -- an item of a group reads "SpaceMail · domain2"; the item named like its group, or a bill on its own, its name
          case when r.group_name is null or lower(btrim(r.group_name)) = lower(btrim(r.name)) then r.name
               else r.group_name || ' · ' || r.name end,
          'recurring', r.id, 'completed', p_wallet_id, r.person_id,
          case when outside then null else p_wallet_amount end, outside, p_loan_id, v_fee)
  returning id into tx_id;

  if left_over > 0 then
    perform 1 from public.loans where recurring_item_id = item_id for update;  -- a repayment saved meanwhile can't overpay one
    for pass in 1..2 loop
      for a in
        select l.id, l.take_off,
               l.amount - coalesce((select sum(p.amount) from public.loan_payments p where p.loan_id = l.id), 0) as owed
        from public.loans l
        where l.recurring_item_id = item_id and l.forgiven_on is null and l.date <= paid_on
        order by l.date, l.id
      loop
        exit when left_over <= 0;
        part := least(a.owed, left_over, case when pass = 1 then coalesce(a.take_off, a.owed) else a.owed end);
        continue when part <= 0;
        insert into public.loan_payments (loan_id, amount, date, wallet_id, transaction_id)
        values (a.id, part, paid_on, p_wallet_id, tx_id);
        left_over := left_over - part;
      end loop;
    end loop;
    if left_over > 0 then raise exception 'more than the advances owe'; end if;
  end if;

  nxt := public.next_occurrence(r.start_date, r.next_due_date, r.frequency, r."interval");
  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;

  return tx_id;
end $$;
revoke execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric, boolean, uuid, numeric) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric, boolean, uuid, numeric) to authenticated;

-- As in 20261222000052_charged_to.sql, with p_fee (on the bill's own line) and p_owed ({waiting expense id: amount}).
drop function public.pay_bill_with_charges(uuid, numeric, date, jsonb, uuid, numeric, boolean, uuid);
create function public.pay_bill_with_charges(item_id uuid, paid_amount numeric, paid_on date, charges jsonb,
                                              p_wallet_id uuid default null, p_wallet_amount numeric default null,
                                              p_off_wallet boolean default false, p_loan_id uuid default null,
                                              p_fee numeric default 0, p_owed jsonb default '{}')
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  c record;
  o record;
  outside boolean := coalesce(p_off_wallet, false) or p_loan_id is not null;
  part numeric;
  wallet_part numeric;
  rest numeric := paid_amount;
  wallet_rest numeric := p_wallet_amount;
begin
  perform 1 from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  for c in select e.key, e.value, r.id from jsonb_each_text(charges) e
           left join public.recurring_items r on r.id = e.key::uuid and r.charged_to = item_id and r.status = 'active'
           order by r.name, r.id
  loop
    if c.id is null then raise exception 'not charged to this bill'; end if;
    part := round(coalesce(c.value::numeric, 0), 2);
    if part < 0 then raise exception 'charge below zero'; end if;
    continue when part = 0;
    rest := rest - part;
    if rest <= 0 then raise exception 'charges reach the whole bill'; end if;
    wallet_part := round(p_wallet_amount * part / (paid_amount + coalesce(p_fee, 0)), 2);
    wallet_rest := wallet_rest - wallet_part;
    perform public.pay_recurring(c.id, part, paid_on, p_wallet_id, wallet_part, null, p_off_wallet, p_loan_id);
  end loop;
  -- what a service taken off this bill still owed on it: its waiting expense is paid here, the service itself doesn't move
  for o in select e.key, e.value from jsonb_each_text(coalesce(p_owed, '{}')) e order by e.key
  loop
    part := round(coalesce(o.value::numeric, 0), 2);
    if part < 0 then raise exception 'charge below zero'; end if;
    continue when part = 0;  -- not on this bill: it waits for the next one
    rest := rest - part;
    if rest <= 0 then raise exception 'charges reach the whole bill'; end if;
    wallet_part := round(p_wallet_amount * part / (paid_amount + coalesce(p_fee, 0)), 2);
    wallet_rest := wallet_rest - wallet_part;
    update public.transactions set status = 'completed', amount = part, date = paid_on, wallet_id = p_wallet_id,
      wallet_amount = case when outside then null else wallet_part end, off_wallet = outside, loan_id = p_loan_id
    where id = o.key::uuid and on_bill = item_id and status = 'planned';
    if not found then raise exception 'not owed on this bill'; end if;
  end loop;
  return public.pay_recurring(item_id, rest, paid_on, p_wallet_id, wallet_rest, null, p_off_wallet, p_loan_id, p_fee);
end $$;
revoke execute on function public.pay_bill_with_charges(uuid, numeric, date, jsonb, uuid, numeric, boolean, uuid, numeric, jsonb) from public, anon;
grant execute on function public.pay_bill_with_charges(uuid, numeric, date, jsonb, uuid, numeric, boolean, uuid, numeric, jsonb) to authenticated;

-- As in 20261111000041_wallet_amount.sql, with p_fee (a new last parameter, so the old one goes).
drop function public.receive_transaction(uuid, numeric, date, uuid, numeric);
create function public.receive_transaction(tx_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                            p_wallet_amount numeric default null, p_fee numeric default 0)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  tx public.transactions;
  v_fee numeric := round(coalesce(p_fee, 0), 2);
begin
  select * into tx from public.transactions where id = tx_id for update;
  if not found then raise exception 'transaction not found'; end if;
  if tx.status not in ('planned','pending') then raise exception 'already %', tx.status; end if;
  perform public.check_wallet_owned(p_wallet_id);
  if v_fee < 0 then raise exception 'fee can''t be negative'; end if;
  if v_fee > 0 and tx.type <> 'expense' then raise exception 'only an expense can have a fee'; end if;

  update public.transactions set status = 'completed', amount = paid_amount + v_fee, fee = fee + v_fee, date = paid_on,
    wallet_id = coalesce(p_wallet_id, wallet_id), wallet_amount = coalesce(p_wallet_amount, wallet_amount) where id = tx_id;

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
revoke execute on function public.receive_transaction(uuid, numeric, date, uuid, numeric, numeric) from public, anon;
grant execute on function public.receive_transaction(uuid, numeric, date, uuid, numeric, numeric) to authenticated;
