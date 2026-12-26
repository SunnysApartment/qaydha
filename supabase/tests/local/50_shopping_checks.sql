-- Buying a shopping item files the expense under the item's category when it names one of the user's expense
-- categories (any letter case), else under Shopping as before. Runs after the other checks (user A, wallet w1).
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

with s as (insert into public.shopping_items (name, category) values ('Apples', 'groceries') returning id) select chk.keep('sg1', id) from s;
with s as (insert into public.shopping_items (name, category) values ('Lamp', 'Fun stuff') returning id) select chk.keep('sg2', id) from s;
with s as (insert into public.shopping_items (name) values ('Tea') returning id) select chk.keep('sg3', id) from s;
select chk.keep('sgt1', purchase_shopping_item(chk.id('sg1'), 30, date '2026-10-30', true, chk.id('w1')));
select chk.keep('sgt2', purchase_shopping_item(chk.id('sg2'), 40, date '2026-10-30', true, chk.id('w1')));
select chk.keep('sgt3', purchase_shopping_item(chk.id('sg3'), 10, date '2026-10-30', true, chk.id('w1')));
select chk.eq('an item in an expense category is filed under it (any case)',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('sgt1')), 'Groceries');
select chk.eq('an item in a category with no expense category goes under Shopping',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('sgt2')), 'Shopping');
select chk.eq('an item with no category goes under Shopping',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('sgt3')), 'Shopping');
insert into public.categories (name, type) values ('Side gigs', 'income');
with s as (insert into public.shopping_items (name, category) values ('Mic', 'side gigs') returning id) select chk.keep('sg4', id) from s;
select chk.keep('sgt4', purchase_shopping_item(chk.id('sg4'), 25, date '2026-10-30', true, chk.id('w1')));
select chk.eq('an item named like an income category still goes under Shopping (only expense categories match)',
  (select c.name || '|' || c.type from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('sgt4')), 'Shopping|expense');
reset role;
