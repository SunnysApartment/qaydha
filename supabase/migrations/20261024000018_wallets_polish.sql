-- Polish for wallets:
-- * one fee row per payment PER USER: a row another user creates with the same source id can't block this user's fee
--   (RLS already hides it from save_transaction and the delete trigger);
-- * a transfer's fee is in the base currency (transfers are base-currency amounts), not always EGP. The rest of
--   save_transfer is unchanged from 20261023000011_wallets.sql; settings RLS returns the caller's own row.
drop index public.transactions_one_fee_per_source;
create unique index transactions_one_fee_per_source on public.transactions (user_id, source_id) where source_type = 'fee';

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
      values ('expense', p_fee, coalesce((select st.base_currency from public.settings st limit 1), 'EGP'),
              (select c.id from public.categories c where c.type = 'expense' and c.name = 'Fees' order by c.sort_order limit 1),
              tr.date, 'Fee: ' || coalesce(tr.note, 'transfer'), 'fee', tr.id, 'completed', tr.from_wallet_id);
    else
      update public.transactions set amount = p_fee, date = tr.date, wallet_id = tr.from_wallet_id,
        currency = coalesce((select st.base_currency from public.settings st limit 1), 'EGP'),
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
