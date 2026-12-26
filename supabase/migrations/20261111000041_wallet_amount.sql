-- Wallet amounts: a line in another currency (a $6.40 VPS paid from a pounds card) keeps what it really took from, or put
-- into, its wallet, in the base currency. Without it the wallet converted the line at each day's rate, so its balance moved
-- by itself. Add expense sends it in its payload; Mark paid and Receive take it as a last parameter, which apps that
-- don't send it can leave out.

alter table public.transactions add column wallet_amount numeric(14,2) check (wallet_amount > 0);

-- ───────── as in 20261101000022_fee_in_expense.sql, with wallet_amount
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
begin
  if tx_type not in ('income','expense') then raise exception 'type must be income or expense'; end if;
  if fee_amount < 0 then raise exception 'fee can''t be negative'; end if;
  if fee_amount > 0 and tx_type <> 'expense' then raise exception 'only an expense can have a fee'; end if;
  perform public.check_wallet_owned(wid);
  perform public.check_person_owned(pid);

  if tid is null then
    insert into public.transactions (type, amount, fee, currency, category_id, date, description, payment_method, status, notes, wallet_id, person_id,
                                     wallet_amount)
    values (tx_type, (p->>'amount')::numeric + fee_amount, fee_amount, p->>'currency', nullif(p->>'category_id', '')::uuid, (p->>'date')::date,
            nullif(trim(p->>'description'), ''), nullif(trim(p->>'payment_method'), ''),
            coalesce(nullif(p->>'status', ''), 'completed'), nullif(trim(p->>'notes'), ''), wid, pid, nullif(p->>'wallet_amount', '')::numeric)
    returning * into tx;
  else
    update public.transactions set type = tx_type, amount = (p->>'amount')::numeric + fee_amount, fee = fee_amount, currency = p->>'currency',
      category_id = nullif(p->>'category_id', '')::uuid, date = (p->>'date')::date,
      description = nullif(trim(p->>'description'), ''), payment_method = nullif(trim(p->>'payment_method'), ''),
      status = coalesce(nullif(p->>'status', ''), status), notes = nullif(trim(p->>'notes'), ''),
      wallet_id = wid, person_id = pid,
      -- an edit from an app that doesn't send it keeps what the line took from its wallet
      wallet_amount = case when p ? 'wallet_amount' then nullif(p->>'wallet_amount', '')::numeric else wallet_amount end
    where id = tid
    returning * into tx;
    if not found then raise exception 'transaction not found'; end if;
  end if;

  return tx.id;
end $$;
revoke execute on function public.save_transaction(jsonb, numeric) from public, anon;
grant execute on function public.save_transaction(jsonb, numeric) to authenticated;

-- ───────── as in 20261104000038_recurring_income.sql, with wallet_amount (a new last parameter, so the old one goes)
drop function public.pay_recurring(uuid, numeric, date, uuid);
create function public.pay_recurring(item_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                      p_wallet_amount numeric default null)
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

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id, person_id,
                                   wallet_amount)
  values (r.type, paid_amount, r.currency, r.category_id, paid_on,  -- a bill's payment, or a salary received
          -- an item of a group reads "SpaceMail · domain2"; the item named like its group, or a bill on its own, its name
          case when r.group_name is null or lower(btrim(r.group_name)) = lower(btrim(r.name)) then r.name
               else r.group_name || ' · ' || r.name end,
          'recurring', r.id, 'completed', p_wallet_id, r.person_id, p_wallet_amount)
  returning id into tx_id;

  nxt := public.next_occurrence(r.start_date, r.next_due_date, r.frequency, r."interval");
  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;

  return tx_id;
end $$;
revoke execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date, uuid, numeric) to authenticated;

-- ───────── as in 20261023000011_wallets.sql, with wallet_amount (a new last parameter, so the old one goes)
drop function public.receive_transaction(uuid, numeric, date, uuid);
create function public.receive_transaction(tx_id uuid, paid_amount numeric, paid_on date, p_wallet_id uuid default null,
                                            p_wallet_amount numeric default null)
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
revoke execute on function public.receive_transaction(uuid, numeric, date, uuid, numeric) from public, anon;
grant execute on function public.receive_transaction(uuid, numeric, date, uuid, numeric) to authenticated;
