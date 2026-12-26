-- Salary advances (سلفة من المرتب): part of a salary taken before payday, or money work lent that comes off several
-- salaries. An advance is an "I borrowed" loan tied to a salary (a recurring income), with what comes off each payday
-- (empty: all that's left, at the next one). Receiving that salary pays it back from the same wallet in the same step,
-- as repayments tied to the salary's income line (deleting that line gives them back). The salary still counts once, in
-- full, as income; the advance is never income, as in Loans.

-- ───────── the loan's salary, and what comes off each payday
alter table public.loans
  add column recurring_item_id uuid references public.recurring_items on delete set null,
  add column take_off numeric(14,2) check (take_off > 0);
alter table public.loans add constraint loans_advance_borrowed check (recurring_item_id is null or direction = 'borrowed');
create index on public.loans (recurring_item_id);

-- the salary named on a loan is the caller's own, a salary, in the base currency (loans have no currency of their own);
-- RLS checks user_id only and foreign keys ignore it
create function public.check_row_loan_salary()
returns trigger
language plpgsql security invoker set search_path = public as $$
declare
  cur text;
begin
  if new.recurring_item_id is null then return new; end if;
  select currency into cur from public.recurring_items where id = new.recurring_item_id and type = 'income';
  if not found then raise exception 'salary not found'; end if;
  if cur <> coalesce((select base_currency from public.settings limit 1), 'EGP') then
    raise exception 'an advance needs a salary in the base currency';
  end if;
  return new;
end $$;
create trigger loans_salary_owned before insert or update of recurring_item_id on public.loans
  for each row execute function public.check_row_loan_salary();
revoke execute on function public.check_row_loan_salary() from public, anon, authenticated;

-- ───────── a repayment taken off a salary: tied to the salary's income line, and gone with it
alter table public.loan_payments add column transaction_id uuid references public.transactions on delete cascade;
create index on public.loan_payments (transaction_id);

create function public.check_row_loan_payment_tx()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.transaction_id is not null and not exists (select 1 from public.transactions where id = new.transaction_id) then
    raise exception 'transaction not found';
  end if;
  return new;
end $$;
create trigger loan_payments_tx_owned before insert or update of transaction_id on public.loan_payments
  for each row execute function public.check_row_loan_payment_tx();
revoke execute on function public.check_row_loan_payment_tx() from public, anon, authenticated;

-- ───────── as in 20261111000041_wallet_amount.sql, and receiving a salary takes `p_take_off` off its advances taken by
-- the day it's received: first each one's "each payday" amount (all it owes when empty), oldest first, as the app
-- works out its default (takeOffs in src/lib/loans.ts); anything more typed goes to the oldest still owing. Never more
-- than they owe or than the salary. (A new last parameter, so the old one goes; a caller that sends none takes nothing off.)
drop function public.pay_recurring(uuid, numeric, date, uuid, numeric);
create function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                      p_wallet_amount numeric default null, p_take_off numeric default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  tx_id uuid;
  nxt date;
  a record;
  left_over numeric := round(coalesce(p_take_off, 0), 2);
  part numeric;
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  perform public.check_wallet_owned(p_wallet_id);
  if left_over < 0 then raise exception 'take off below zero'; end if;
  if left_over > 0 then
    if r.type <> 'income' then raise exception 'only a salary has advances'; end if;
    if r.currency <> coalesce((select base_currency from public.settings limit 1), 'EGP') then
      raise exception 'an advance needs a salary in the base currency';
    end if;
    if left_over > paid_amount then raise exception 'more than the salary'; end if;
  end if;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id,
                                   wallet_amount)
  values (r.type, paid_amount, r.currency, r.category_id, paid_on,  -- a bill's payment, or a salary received
          -- an item of a group reads "SpaceMail · domain2"; the item named like its group, or a bill on its own, its name
          case when r.group_name is null or lower(btrim(r.group_name)) = lower(btrim(r.name)) then r.name
               else r.group_name || ' · ' || r.name end,
          'recurring', r.id, 'completed', p_wallet_id, r.person_id, p_wallet_amount)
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
revoke execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric, numeric) to authenticated;
