-- An expense's fee row follows it into another currency when the expense is edited (it already followed date, status
-- and wallet). The rest of save_transaction is unchanged from 20261023000011_wallets.sql.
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
      update public.transactions set amount = fee_amount, currency = tx.currency, date = tx.date, status = tx.status, wallet_id = tx.wallet_id,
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
