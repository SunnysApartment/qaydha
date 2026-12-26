-- An expense's fee is part of the expense: one line whose amount includes the fee, with the fee kept in `fee` so the
-- app can show "incl. X fee". It counts in the expense's own category. A transfer's fee stays its own expense line
-- (there is no payment to fold it into), so save_transfer and the fee-row trigger and index are unchanged.
alter table public.transactions add column fee numeric(14,2) not null default 0 check (fee >= 0);

-- fees saved the old way (their own row, source = the expense) fold into their expense
update public.transactions p set amount = p.amount + f.amount, fee = p.fee + f.amount
from public.transactions f where f.source_type = 'fee' and f.source_id = p.id;
delete from public.transactions f using public.transactions p where f.source_type = 'fee' and f.source_id = p.id;

-- manual income / expense: `p.amount` is what was paid before the fee; the row stores amount + fee and the fee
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
    insert into public.transactions (type, amount, fee, currency, category_id, date, description, payment_method, status, notes, wallet_id, person_id)
    values (tx_type, (p->>'amount')::numeric + fee_amount, fee_amount, p->>'currency', nullif(p->>'category_id', '')::uuid, (p->>'date')::date,
            nullif(trim(p->>'description'), ''), nullif(trim(p->>'payment_method'), ''),
            coalesce(nullif(p->>'status', ''), 'completed'), nullif(trim(p->>'notes'), ''), wid, pid)
    returning * into tx;
  else
    update public.transactions set type = tx_type, amount = (p->>'amount')::numeric + fee_amount, fee = fee_amount, currency = p->>'currency',
      category_id = nullif(p->>'category_id', '')::uuid, date = (p->>'date')::date,
      description = nullif(trim(p->>'description'), ''), payment_method = nullif(trim(p->>'payment_method'), ''),
      status = coalesce(nullif(p->>'status', ''), status), notes = nullif(trim(p->>'notes'), ''),
      wallet_id = wid, person_id = pid
    where id = tid
    returning * into tx;
    if not found then raise exception 'transaction not found'; end if;
  end if;

  return tx.id;
end $$;
revoke execute on function public.save_transaction(jsonb, numeric) from public, anon;
grant execute on function public.save_transaction(jsonb, numeric) to authenticated;
