-- Buying a shopping item files its expense under the item's category when that names one of the user's expense
-- categories (any letter case), so "Clothes" lands in Clothes; anything else still goes under Shopping.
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
              (select id from public.categories where type = 'expense' and lower(name) = lower(btrim(it.category)) order by sort_order limit 1),
              (select id from public.categories where type = 'expense' and name = 'Shopping' order by sort_order limit 1)),
            bought_on, it.name, 'shopping', it.id, 'completed', p_wallet_id, it.person_id)
    returning id into tx_id;
  end if;

  update public.shopping_items
  set purchased = true, purchased_at = bought_on, actual_price = price, expense_transaction_id = tx_id
  where id = item_id;
  return tx_id;
end $$;
