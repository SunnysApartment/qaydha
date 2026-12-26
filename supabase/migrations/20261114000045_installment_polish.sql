-- Installments, small fixes after the merge (as in 20261114000044_installment_fixes.sql, with these changes):
-- - paying a later payment first settles the oldest one: the payments are put in order as soon as one is paid or undone;
-- - changing the date of a payoff ("Pay the rest") moves the day the installment was paid off;
-- - a down payment in another currency keeps what it took from its wallet (wallet_amount);
-- - one down payment per installment per account, so another account can't block it by using the id first.
-- Existing rows aren't changed until their installment is saved or paid again.

drop index public.transactions_one_installment_down;
create unique index transactions_one_installment_down on public.transactions (user_id, source_id) where source_type = 'installment_down';

-- Puts a plan's payment lines in step with it. Paid payments come first, numbered after the ones paid before the app;
-- the unpaid rows there are become the payments still to come (none once paid off), each on its date and at the monthly
-- amount, and missing ones are added. Rows are reused, never remade, so saving the same plan again changes nothing.
-- The loan the unpaid payments pay back is what's left of it after the payments made, so the shares always add up to
-- the loan, even after the number of payments or the loan amount changes. Once paid off early, the day it was paid off
-- follows the date of the payoff (its last payment).
create or replace function public.installment_lines(pid uuid)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  p public.installments;
  made int;
  paid_back numeric;
  loan_left numeric;
  open_rows int;
begin
  select * into p from public.installments where id = pid for update;
  if not found then raise exception 'installment not found'; end if;

  with c as (
    select id, p.already_paid + row_number() over (order by plan_seq, date, id) as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'completed')
  update public.transactions t set plan_seq = c.seq from c where t.id = c.id and t.plan_seq <> c.seq;
  if p.paid_off_on is not null then
    update public.installments i set paid_off_on = t.date
    from (select date from public.transactions
          where source_type = 'installment_payment' and source_id = pid and status = 'completed' order by plan_seq desc limit 1) t
    where i.id = pid and i.paid_off_on is distinct from t.date;
  end if;
  select p.already_paid + count(*), coalesce(sum(loan_part), 0) into made, paid_back
  from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'completed';
  -- what the payments still to pay pay back: the loan less the shares of those paid before the app and in it
  loan_left := case when p.loan_amount is not null
    then greatest(0, p.loan_amount - p.already_paid * round(p.loan_amount / p.payments, 2) - paid_back) end;

  with u as (
    select id, made + row_number() over (order by plan_seq, date, id) as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned')
  delete from public.transactions t using u where t.id = u.id and (p.paid_off_on is not null or u.seq > p.payments);

  with u as (
    select id, (made + row_number() over (order by plan_seq, date, id))::int as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned'),
  w as (
    select u.id, u.seq, (p.first_date + make_interval(months => u.seq - p.already_paid - 1))::date as d,
           public.installment_share(loan_left, p.payments - made, u.seq - made) as share
    from u)
  update public.transactions t set plan_seq = w.seq, amount = p.monthly_amount, currency = p.currency, date = w.d, loan_part = w.share
  from w
  where t.id = w.id and (t.plan_seq, t.amount, t.currency, t.date, t.loan_part) is distinct from (w.seq, p.monthly_amount, p.currency, w.d, w.share);

  if p.paid_off_on is null then
    select count(*) into open_rows
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned';
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status,
                                     plan_seq, loan_part)
    select 'expense', p.monthly_amount, p.currency, p.category_id, (p.first_date + make_interval(months => s - p.already_paid - 1))::date,
           p.name || ' · ' || s || '/' || p.payments, 'installment_payment', pid, 'planned', s,
           public.installment_share(loan_left, p.payments - made, s - made)
    from generate_series(made + open_rows + 1, p.payments) s;
  end if;

  update public.transactions set description = p.name || ' · ' || plan_seq || '/' || p.payments, category_id = p.category_id
  where source_type = 'installment_payment' and source_id = pid
    and (description, category_id) is distinct from (p.name || ' · ' || plan_seq || '/' || p.payments, p.category_id);
end $$;

-- Saves an installment (new or changed) with its down payment line and its payments. A new one goes in "Installments"
-- unless a category is given; a changed one keeps the category given, even none. The down payment's label comes from
-- the app, in the user's language.
create or replace function public.save_installment(p jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  pid uuid := nullif(p->>'id', '')::uuid;
  v_name text := btrim(p->>'name');
  v_base text := coalesce((select base_currency from public.settings limit 1), 'EGP');
  v_currency text := coalesce(nullif(p->>'currency', ''), v_base);
  v_loan_wallet uuid := nullif(p->>'loan_wallet_id', '')::uuid;
  v_down numeric := nullif(p->>'down_payment', '')::numeric;
  v_down_wallet uuid := nullif(p->>'down_wallet_id', '')::uuid;
  v_down_wallet_amount numeric := nullif(p->>'down_wallet_amount', '')::numeric;  -- in the base currency, for a payment in another
  v_category uuid := nullif(p->>'category_id', '')::uuid;
  v_started date := coalesce(nullif(p->>'started_on', '')::date, current_date);
begin
  if pid is null then raise exception 'installment id missing'; end if;
  -- wallet moves are in the base currency, so loan money goes into a wallet only in it
  if v_loan_wallet is not null and v_currency <> v_base then raise exception 'loan money needs the base currency'; end if;
  perform 1 from public.installments where id = pid for update;
  -- "new" from the app too: a retry after a lost answer finds the row, but is still the first save
  if not found or coalesce((p->>'new')::boolean, false) then v_category := coalesce(v_category, public.installments_category()); end if;

  insert into public.installments (id, name, kind, paid_to, monthly_amount, currency, payments, first_date, already_paid,
                                   down_payment, cash_price, loan_amount, loan_wallet_id, started_on, category_id, notes)
  values (pid, v_name, p->>'kind', nullif(btrim(p->>'paid_to'), ''), (p->>'monthly_amount')::numeric, v_currency,
          (p->>'payments')::int, (p->>'first_date')::date, coalesce(nullif(p->>'already_paid', '')::int, 0), v_down,
          nullif(p->>'cash_price', '')::numeric, nullif(p->>'loan_amount', '')::numeric, v_loan_wallet, v_started, v_category,
          nullif(btrim(p->>'notes'), ''))
  on conflict (id) do update set
    name = excluded.name, kind = excluded.kind, paid_to = excluded.paid_to, monthly_amount = excluded.monthly_amount,
    currency = excluded.currency, payments = excluded.payments, first_date = excluded.first_date,
    already_paid = excluded.already_paid, down_payment = excluded.down_payment, cash_price = excluded.cash_price,
    loan_amount = excluded.loan_amount, loan_wallet_id = excluded.loan_wallet_id, started_on = excluded.started_on,
    category_id = excluded.category_id, notes = excluded.notes;

  if (select payments < already_paid + (select count(*) from public.transactions
                                         where source_type = 'installment_payment' and source_id = pid and status = 'completed')
      from public.installments where id = pid) then
    raise exception 'fewer payments than paid';
  end if;

  if v_down is not null and v_down_wallet is not null then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id,
                                     wallet_amount)
    values ('expense', v_down, v_currency, v_category, v_started,
            v_name || ' · ' || coalesce(nullif(btrim(p->>'down_label'), ''), 'Down payment'), 'installment_down', pid, 'completed',
            v_down_wallet, v_down_wallet_amount)
    on conflict (user_id, source_id) where source_type = 'installment_down' do update set
      amount = excluded.amount, currency = excluded.currency, category_id = excluded.category_id, date = excluded.date,
      description = excluded.description, wallet_id = excluded.wallet_id, wallet_amount = excluded.wallet_amount;
  else
    delete from public.transactions where source_type = 'installment_down' and source_id = pid;
  end if;

  perform public.installment_lines(pid);
  return pid;
end $$;

-- A payment paid or undone anywhere (Mark paid, the Calendar, Expenses), or a paid one given a new date: put the
-- installment's payments back in order. Only at the top level, so the reordering itself doesn't set it off again.
create or replace function public.installment_line_changed()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if exists (select 1 from public.installments where id = new.source_id) then
    perform public.installment_lines(new.source_id);
  end if;
  return null;
end $$;
create trigger transactions_installment_changed after update of status, date on public.transactions
  for each row when (new.source_type = 'installment_payment' and pg_trigger_depth() = 0
                     and (old.status is distinct from new.status or (new.status = 'completed' and old.date is distinct from new.date)))
  execute function public.installment_line_changed();
revoke execute on function public.installment_line_changed() from public, anon, authenticated;
