-- A bill paid outside the wallets: "No wallet (paid another way)", or with money borrowed from someone ("Paid with a
-- loan"). It's spending like any payment, but no wallet moves and the total doesn't change: the money left the wallets
-- when the loan was paid back, or never went through one. Without the mark, a payment with no wallet counts under
-- "Not in a wallet" and lowers the total.

alter table public.transactions
  add column off_wallet boolean not null default false,
  -- set null: deleting the loan (or the demo clean-up) keeps the payment, as "No wallet"
  add column loan_id uuid references public.loans on delete set null,
  add constraint transactions_off_wallet_no_wallet check (not off_wallet or wallet_id is null),
  add constraint transactions_loan_off_wallet check (loan_id is null or off_wallet);
create index transactions_loan_id_idx on public.transactions (loan_id) where loan_id is not null;

-- direct writes too: foreign keys ignore RLS, so a payment could point at another user's loan. Only money you borrowed,
-- and not a salary advance (that lives on its salary).
create function public.check_row_tx_loan()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.loan_id is not null and not exists (
    select 1 from public.loans where id = new.loan_id and direction = 'borrowed' and recurring_item_id is null
  ) then
    raise exception 'borrowed loan not found';
  end if;
  return new;
end $$;
create trigger transactions_loan_owned before insert or update of loan_id on public.transactions
  for each row execute function public.check_row_tx_loan();
revoke execute on function public.check_row_tx_loan() from public, anon, authenticated;

-- ───────── as in 20261216000046_salary_advance.sql, with p_off_wallet and p_loan_id (new last parameters, so the old one goes)
drop function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric);
create function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                      p_wallet_amount numeric default null, p_take_off numeric default null,
                                      p_off_wallet boolean default false, p_loan_id uuid default null)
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
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  perform public.check_wallet_owned(p_wallet_id);
  if outside and r.type <> 'expense' then raise exception 'only a bill can be paid outside the wallets'; end if;
  if outside and p_wallet_id is not null then raise exception 'paid outside the wallets: no wallet'; end if;
  if left_over < 0 then raise exception 'take off below zero'; end if;
  if left_over > 0 then
    if r.type <> 'income' then raise exception 'only a salary has advances'; end if;
    if r.currency <> coalesce((select base_currency from public.settings limit 1), 'EGP') then
      raise exception 'an advance needs a salary in the base currency';
    end if;
    if left_over > paid_amount then raise exception 'more than the salary'; end if;
  end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id,
                                   wallet_amount, off_wallet, loan_id)
  values (r.type, paid_amount, r.currency, r.category_id, paid_on,  -- a bill's payment, or a salary received
          -- an item of a group reads "SpaceMail · domain2"; the item named like its group, or a bill on its own, its name
          case when r.group_name is null or lower(btrim(r.group_name)) = lower(btrim(r.name)) then r.name
               else r.group_name || ' · ' || r.name end,
          'recurring', r.id, 'completed', p_wallet_id, r.person_id,
          case when outside then null else p_wallet_amount end, outside, p_loan_id)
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
revoke execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric, boolean, uuid) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric, boolean, uuid) to authenticated;
