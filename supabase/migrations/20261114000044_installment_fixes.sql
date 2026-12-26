-- Installments, after the final review (as in 20261113000043_installments.sql, with three changes):
-- - a retried first save (its answer lost) still puts the installment in "Installments";
-- - "Pay the rest" puts payments paid out of order first, so Undo undoes the payoff, not another payment;
-- - the unpaid payments' loan shares are what's left of the loan, so they add up to it after an edit.
-- Existing rows aren't changed until their installment is saved or paid again.

-- Puts a plan's payment lines in step with it. Paid payments come first, numbered after the ones paid before the app;
-- the unpaid rows there are become the payments still to come (none once paid off), each on its date and at the monthly
-- amount, and missing ones are added. Rows are reused, never remade, so saving the same plan again changes nothing.
-- The loan the unpaid payments pay back is what's left of it after the payments made, so the shares always add up to
-- the loan, even after the number of payments or the loan amount changes.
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
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', v_down, v_currency, v_category, v_started,
            v_name || ' · ' || coalesce(nullif(btrim(p->>'down_label'), ''), 'Down payment'), 'installment_down', pid, 'completed',
            v_down_wallet)
    on conflict (source_id) where source_type = 'installment_down' do update set
      amount = excluded.amount, currency = excluded.currency, category_id = excluded.category_id, date = excluded.date,
      description = excluded.description, wallet_id = excluded.wallet_id;
  else
    delete from public.transactions where source_type = 'installment_down' and source_id = pid;
  end if;

  perform public.installment_lines(pid);
  return pid;
end $$;

-- "Pay the rest": one payment for what was really paid, which pays back what's left of the loan. The payments that were
-- left go, and the installment is paid off that day. Undoing that payment brings them back.
create or replace function public.pay_installment_rest(p_id uuid, p_amount numeric, p_date date, p_wallet_id uuid default null,
                                                       p_wallet_amount numeric default null)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  p public.installments;
  first_open uuid;
  loan_left numeric;
begin
  select * into p from public.installments where id = p_id for update;
  if not found then raise exception 'installment not found'; end if;
  if p.paid_off_on is not null then raise exception 'already paid off'; end if;
  -- payments paid out of order come first, so the payoff is the next payment and Undo finds it as the last one
  perform public.installment_lines(p_id);
  select id into first_open from public.transactions
  where source_type = 'installment_payment' and source_id = p_id and status = 'planned' order by plan_seq limit 1;
  if first_open is null then raise exception 'nothing left to pay'; end if;
  perform public.check_wallet_owned(p_wallet_id);

  select sum(loan_part) into loan_left from public.transactions
  where source_type = 'installment_payment' and source_id = p_id and status = 'planned';
  update public.transactions set status = 'completed', amount = p_amount, date = p_date, wallet_id = p_wallet_id,
    wallet_amount = p_wallet_amount, loan_part = loan_left
  where id = first_open;
  update public.installments set paid_off_on = p_date where id = p_id;
  perform public.installment_lines(p_id);
end $$;
