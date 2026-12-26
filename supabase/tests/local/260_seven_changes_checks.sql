-- Internet in Home Bills, fees while paying, category names, Home, lost projects, and what's still owed on a bill.
select chk.fn('public.pay_bill_with_charges(uuid,numeric,date,jsonb,uuid,numeric,boolean,uuid,numeric,jsonb)');
select chk.fn('public.move_person_money(uuid,uuid,uuid[],boolean)');
select chk.fn('public.rename_category(uuid,text)');
select chk.fn('public.stop_project(uuid,text,text)');
select chk.fn('public.set_owed_on_bill(uuid,uuid,numeric,text)');
select chk.fn('public.check_row_on_bill()', false);

reset role;
insert into auth.users (id, email) values
  ('e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7', 'sc@example.test'), ('e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8', 'sc2@example.test');
select chk.eq('every account has one Home, old and new',
  (select count(*)::text from auth.users u where (select count(*) from public.people p where p.user_id = u.id and p.is_home) <> 1), '0');
set role authenticated;
select set_config('request.jwt.claim.sub', 'e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8', false);
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date)
  values ('Other phone', 500, 'EGP', '2026-11-03', '2026-12-03') returning id) select chk.keep('scother', id) from s;
select chk.keep('scotherhome', id) from public.people where is_home;
select chk.keep('scothercat', id) from public.categories where type = 'expense' and name = 'Food';
with p as (insert into public.projects (type, title, amount, currency, status) values ('freelance', 'Not yours', 10, 'EGP', 'in_progress') returning id)
select chk.keep('scotherprj', id) from p;

select set_config('request.jwt.claim.sub', 'e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Cash', 'cash', 50000, '2026-10-01') returning id)
select chk.keep('scw', id) from w;
select chk.keep('schome', id) from public.people where is_home;
select chk.keep('scfood', id) from public.categories where type = 'expense' and name = 'Food';
select chk.keep('scgro', id) from public.categories where type = 'expense' and name = 'Groceries';

-- ───────── Home stays
delete from public.people where is_home;
select chk.eq('Home can''t be deleted', (select count(*)::text from public.people where is_home), '1');
select chk.err('nor made twice', 'insert into public.people (name, is_home) values (''Home 2'', true)', 'people_one_home');
with p as (insert into public.people (name) values ('Mona') returning id) select chk.keep('scmona', id) from p;

-- ───────── internet: several payments a month, each with its fee, for Home
create function pg_temp.bill(k text, amt numeric, extra jsonb default '{}', i uuid default gen_random_uuid()) returns uuid language sql as $$
  select public.save_home_bill(jsonb_build_object('id', i, 'bill_kind', k, 'bill_month', '2026-11-01', 'amount', amt, 'date', '2026-11-04',
    'paid', true, 'wallet_id', chk.id('scw'), 'label', k || ' bill') || extra) $$;
select chk.keep('scnet', pg_temp.bill('internet', 205, '{"fee": "1.60"}'));
select pg_temp.bill('internet', 660), pg_temp.bill('internet', 450);
select chk.eq('three internet payments in one month', (select string_agg(amount || '/' || fee, ' ' order by amount) from public.transactions where bill_kind = 'internet'),
  '206.60/1.60 450.00/0.00 660.00/0.00');
select chk.eq('filed under the internet category, for Home',
  (select string_agg(distinct c.name || ' ' || p.is_home, ',') from public.transactions t join public.categories c on c.id = t.category_id
   join public.people p on p.id = t.person_id where t.bill_kind = 'internet'), 'Internet true');
select chk.keep('scgas', pg_temp.bill('gas', 100));
select chk.err('gas still comes once a month', $q$select pg_temp.bill('gas', 90)$q$, 'already exists');
select chk.err('an internet bill can''t become a second gas bill', $q$select pg_temp.bill('gas', 90, '{}', chk.id('scnet'))$q$, 'already exists');
select pg_temp.bill('internet', 206.60, '{}', chk.id('scnet'));
select chk.eq('an app without the Fee box leaves the fee as it was', (select amount || '/' || fee from public.transactions where id = chk.id('scnet')), '206.60/1.60');
select pg_temp.bill('internet', 220, '{"fee": ""}', chk.id('scnet'));
select chk.eq('an emptied fee is gone', (select amount || '/' || fee from public.transactions where id = chk.id('scnet')), '220.00/0.00');
select pg_temp.bill('internet', 220, '{"fee": "5", "paid": false}', chk.id('scnet'));
select chk.eq('no fee on a bill not paid yet', (select amount || '/' || fee || ' ' || status from public.transactions where id = chk.id('scnet')), '220.00/0.00 planned');
select chk.err('a negative home bill fee', $q$select pg_temp.bill('water', 90, '{"fee": "-1"}')$q$, 'negative');
select public.receive_transaction(tx_id => chk.id('scnet'), paid_amount => 220, paid_on => '2026-11-05', p_wallet_id => chk.id('scw'), p_wallet_amount => null, p_fee => 3);
select chk.eq('a fee while paying what was waiting', (select amount || '/' || fee || ' ' || status from public.transactions where id = chk.id('scnet')), '223.00/3.00 completed');

-- ───────── a fee while paying a daily bill
with s as (insert into public.recurring_items (name, amount, currency, frequency, start_date, next_due_date, category_id)
  values ('Daily dose', 45, 'EGP', 'daily', '2026-11-03', '2026-11-03', chk.id('scfood')) returning id) select chk.keep('scdose', id) from s;
select public.pay_recurring(item_id => chk.id('scdose'), paid_amount => 45, paid_on => '2026-11-03', p_wallet_id => chk.id('scw'),
  p_wallet_amount => null, p_take_off => null, p_off_wallet => false, p_loan_id => null, p_fee => 1);
select chk.eq('the fee is inside the expense, the bill keeps its price and moves a day',
  (select t.amount || '/' || t.fee || ' ' || r.amount || ' ' || r.next_due_date from public.transactions t join public.recurring_items r on r.id = t.source_id
   where r.id = chk.id('scdose')), '46.00/1.00 45.00 2026-11-04');
select chk.err('no fee outside the wallets', $q$select public.pay_recurring(chk.id('scdose'), 45, '2026-11-04', p_off_wallet => true, p_fee => 1)$q$, 'can have a fee');
select chk.err('nor a negative one', $q$select public.pay_recurring(chk.id('scdose'), 45, '2026-11-04', p_fee => -1)$q$, 'negative');
with s as (insert into public.recurring_items (type, name, amount, currency, start_date, next_due_date)
  values ('income', 'Job', 100, 'EGP', '2026-11-03', '2026-11-03') returning id) select chk.keep('scjob', id) from s;
select chk.err('nor on a salary', $q$select public.pay_recurring(chk.id('scjob'), 45, '2026-11-04', p_fee => 1)$q$, 'can have a fee');

-- ───────── still owed on the phone bill
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date)
  values ('Phone', 980, 'EGP', '2026-11-03', '2026-12-03') returning id) select chk.keep('scphone', id) from s;
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date, charged_to)
  values ('Shahid', 160, 'EGP', '2026-11-03', '2026-11-03', chk.id('scphone')) returning id) select chk.keep('scsh', id) from s;
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date, category_id)
  values ('ChatGPT', 20, 'USD', '2026-11-07', '2026-12-07', chk.id('scfood')) returning id) select chk.keep('scgpt', id) from s;
select public.set_owed_on_bill(p_item => chk.id('scgpt'), p_bill => chk.id('scphone'), p_amount => 200, p_label => 'ChatGPT · last charge');
select public.set_owed_on_bill(p_item => chk.id('scgpt'), p_bill => chk.id('scphone'), p_amount => 220, p_label => 'ChatGPT · last charge');
create function pg_temp.owed() returns text language sql as $$
  select coalesce(string_agg(description || ' ' || amount || ' ' || currency || ' ' || date || ' ' || status, ', ' order by date), 'none')
  from public.transactions where source_id = chk.id('scgpt') $$;
select chk.eq('one waiting charge, in the phone bill''s currency and on its date', pg_temp.owed(), 'ChatGPT · last charge 220.00 EGP 2026-12-03 planned');
select chk.keep('scowed', id) from public.transactions where source_id = chk.id('scgpt');
select chk.err('not on another user''s bill', $q$select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scother'), 5)$q$, 'bill not found');
select chk.err('nor written there directly', format('update public.transactions set on_bill = %L where id = %L', chk.id('scother'), chk.id('scowed')), 'bill not found');
select chk.err('nor on itself', $q$select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scgpt'), 5)$q$, 'bill not found');
select chk.err('nor on a bill that is charged itself', $q$select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scsh'), 5)$q$, 'bill not found');
select chk.err('nor for a salary', $q$select public.set_owed_on_bill(chk.id('scjob'), chk.id('scphone'), 5)$q$, 'not found');

select public.pay_bill_with_charges(item_id => chk.id('scphone'), paid_amount => 1140, paid_on => '2026-12-03', charges => jsonb_build_object(chk.id('scsh'), 160),
  p_wallet_id => chk.id('scw'), p_wallet_amount => null, p_off_wallet => false, p_loan_id => null, p_fee => 5, p_owed => jsonb_build_object(chk.id('scowed'), 0));
select chk.eq('0 = not on this bill: it waits for the next one', pg_temp.owed(), 'ChatGPT · last charge 220.00 EGP 2027-01-03 planned');
select chk.eq('the fee is on the phone''s own line only',
  (select string_agg(description || ' ' || amount || '/' || fee, ', ' order by description) from public.transactions where date = '2026-12-03'), 'Phone 985.00/5.00, Shahid 160.00/0.00');
select chk.err('owed reaching the whole bill', $q$select public.pay_bill_with_charges(chk.id('scphone'), 220, '2027-01-03', '{}', p_owed => jsonb_build_object(chk.id('scowed'), 220))$q$, 'whole bill');
select chk.err('owed on another bill', $q$select public.pay_bill_with_charges(chk.id('scdose'), 500, '2027-01-03', '{}', p_owed => jsonb_build_object(chk.id('scowed'), 220))$q$, 'not owed');
-- 1200 + 10 fee took 121 from the wallet: the parts share the 121
select public.pay_bill_with_charges(chk.id('scphone'), 1200, '2027-01-03', '{}', chk.id('scw'), 121, p_fee => 10, p_owed => jsonb_build_object(chk.id('scowed'), 220));
select chk.eq('paid with the phone bill, sharing its wallet amount',
  (select string_agg(description || ' ' || amount || '/' || fee || ' ' || wallet_amount, ', ' order by description) from public.transactions where date = '2027-01-03'),
  'ChatGPT · last charge 220.00/0.00 22.00, Phone 990.00/10.00 99.00');
select chk.eq('the service itself did not move', (select next_due_date || ' ' || status from public.recurring_items where id = chk.id('scgpt')), '2026-12-07 active');
select chk.err('and can''t be paid twice', $q$select public.pay_bill_with_charges(chk.id('scphone'), 1200, '2027-02-03', '{}', p_owed => jsonb_build_object(chk.id('scowed'), 220))$q$, 'not owed');
select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scphone'), 50, 'ChatGPT again');
select public.pay_bill_with_charges(chk.id('scphone'), 1000, '2027-02-04', '{}', p_off_wallet => true,
  p_owed => (select jsonb_build_object(id, 50) from public.transactions where on_bill = chk.id('scphone') and status = 'planned'));
select chk.eq('outside the wallets, every part is', (select string_agg(description || ' ' || off_wallet || ' ' || (wallet_id is null), ', ' order by description)
  from public.transactions where date = '2027-02-04'), 'ChatGPT again true true, Phone true true');
select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scphone'), 70, 'ChatGPT third');
select public.set_owed_on_bill(chk.id('scgpt'));
select chk.eq('taken off again: only what was paid stays', (select count(*) || ' ' || count(*) filter (where status = 'planned') from public.transactions where source_id = chk.id('scgpt')), '2 0');
select public.set_owed_on_bill(chk.id('scgpt'), chk.id('scphone'), 70, 'ChatGPT third');
delete from public.recurring_items where id = chk.id('scphone');
select chk.eq('deleting the phone bill leaves it as an expense to pay',
  (select description || ' ' || status || ' ' || (on_bill is null) from public.transactions where amount = 70), 'ChatGPT third planned true');

-- ───────── moving from Me to Home by category
insert into public.transactions (type, amount, currency, category_id, date, description, person_id) values
  ('expense', 11, 'EGP', chk.id('scgro'), '2026-11-02', 'mine', null), ('expense', 12, 'EGP', chk.id('scgro'), '2026-11-02', 'monas', chk.id('scmona')),
  ('expense', 13, 'EGP', chk.id('scfood'), '2026-11-02', 'other category', null), ('expense', 14, 'EGP', null, '2026-11-02', 'no category', null);
insert into public.recurring_items (name, amount, currency, category_id, start_date, next_due_date) values ('Water bottles', 1, 'EGP', chk.id('scgro'), '2026-11-02', '2026-11-02');
create function pg_temp.forhome() returns text language sql as $$
  select coalesce(string_agg(description, ',' order by amount), '-') from public.transactions where amount between 11 and 14 and person_id = chk.id('schome') $$;
select chk.eq('only my groceries move', public.move_person_money(p_from => null, p_to => chk.id('schome'), p_categories => array[chk.id('scgro')], p_none => false) || ' ' || pg_temp.forhome(), '1 mine');
select chk.eq('and the bill of that category', (select (person_id = chk.id('schome'))::text from public.recurring_items where name = 'Water bottles'), 'true');
select public.move_person_money(null, chk.id('schome'), '{}', true);  -- earlier checks left some with no category too
select chk.eq('those with no category', pg_temp.forhome(), 'mine,no category');
select chk.eq('and back to Me', public.move_person_money(chk.id('schome'), null, array[chk.id('scgro')]) || ' ' || pg_temp.forhome(), '1 no category');
select chk.err('not to another user''s Home', $q$select public.move_person_money(null, chk.id('scotherhome'), array[chk.id('scgro')])$q$, 'person not found');
select chk.eq('nor another user''s expenses', public.move_person_money(null, chk.id('schome'), array[chk.id('scothercat')])::text, '0');

-- ───────── category names
with i as (insert into public.shopping_items (name, category) values ('Rice', 'groceries') returning id) select chk.keep('scrice', id) from i;
with i as (insert into public.shopping_items (name, category) values ('Tea', 'Groceries') returning id) select chk.keep('sctea', id) from i;
select public.rename_category(cat_id => chk.id('scgro'), new_name => '  Supermarket ');
select chk.eq('the shown name changes, the app''s own stays', (select label || '/' || name from public.categories where id = chk.id('scgro')), 'Supermarket/Groceries');
select chk.eq('shopping items follow', (select string_agg(distinct category, ',') from public.shopping_items), 'Supermarket');
select public.purchase_shopping_item(chk.id('scrice'), 21, '2026-11-02', true, chk.id('scw'));
update public.shopping_items set category = 'Groceries' where id = chk.id('sctea');  -- typed on a phone that hasn't seen the new name
select public.purchase_shopping_item(chk.id('sctea'), 22, '2026-11-02', true, chk.id('scw'));
select chk.eq('bought items are filed under it by either name', (select count(*)::text from public.transactions where source_type = 'shopping' and category_id = chk.id('scgro')), '2');
select chk.err('a name in use', $q$select public.rename_category(chk.id('scgro'), 'food')$q$, 'already exists');
select chk.err('an empty name', $q$select public.rename_category(chk.id('scgro'), '  ')$q$, 'missing');
select chk.err('another user''s category', $q$select public.rename_category(chk.id('scothercat'), 'Mine')$q$, 'not found');

-- ───────── a lost project
select chk.keep('scprj', public.save_project(p => '{"type":"freelance","title":"Gym","amount":1000,"currency":"EGP","status":"in_progress"}',
  installments => '[{"amount":500,"due_date":"2026-11-01","label":"Deposit"},{"amount":500,"due_date":"2026-12-01","label":"Final"}]'));
select public.receive_transaction((select id from public.transactions where source_id = chk.id('scprj') and date = '2026-11-01'), 500, '2026-11-01', chk.id('scw'));
create function pg_temp.prj() returns text language sql as $$
  select status || ' ' || coalesce(stop_reason, '-') || ' | ' || (select coalesce(string_agg(amount || ' ' || status, ',' order by date), 'nothing')
    from public.transactions where source_id = p.id) from public.projects p where id = chk.id('scprj') $$;
select public.stop_project(p_id => chk.id('scprj'), p_reason => 'client_stopped', p_notes => 'He vanished');
select chk.eq('what was received stays, the rest is not expected', pg_temp.prj(), 'cancelled client_stopped | 500.00 completed');
create function pg_temp.edit(st text, sched text default '[]') returns uuid language sql as $$
  select public.save_project(jsonb_build_object('id', chk.id('scprj'), 'type', 'freelance', 'title', 'Gym 2', 'amount', 1000, 'currency', 'EGP', 'status', st), sched::jsonb) $$;
select pg_temp.edit('cancelled');
select chk.eq('editing it keeps it lost, with its reason', pg_temp.prj(), 'cancelled client_stopped | 500.00 completed');
select pg_temp.edit('in_progress', '[{"amount":500,"due_date":"2027-01-01"}]');
select chk.eq('and it can start again', split_part(pg_temp.prj(), ' ', 1) || (select count(*)::text from public.transactions where source_id = chk.id('scprj')), 'in_progress2');
select public.receive_transaction((select id from public.transactions where source_id = chk.id('scprj') and status = 'planned'), 500, '2027-01-01', chk.id('scw'));
select chk.eq('all received: Paid', split_part(pg_temp.prj(), ' ', 1), 'paid');
select public.stop_project(chk.id('scprj'), 'i_stopped');
select chk.eq('even a Paid one can be lost', pg_temp.prj(), 'cancelled i_stopped | 500.00 completed,500.00 completed');
select chk.err('an unknown reason', $q$select public.stop_project(chk.id('scprj'), 'bored')$q$, 'check');
select chk.err('another user''s project', $q$select public.stop_project(chk.id('scotherprj'), 'other')$q$, 'not found');

-- ───────── deleting the account still takes its Home with it
reset role;
delete from auth.users where id = 'e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8';
select chk.eq('an account goes with its Home', (select count(*)::text from public.people where user_id = 'e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8'), '0');
