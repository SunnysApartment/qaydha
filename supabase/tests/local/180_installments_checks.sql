-- Installments: a plan paid monthly, its payments as planned expense lines ('installment_payment'), a down payment
-- paid from a wallet as one paid line ('installment_down'), pay the rest early, undo a paid payment, and borrowed money
-- counted only for its extra cost (each payment's loan_part). Own user, and a second one for "not yours".
reset role;
insert into auth.users (id, email) values ('babababa-baba-4aba-8aba-babababababa', 'in@example.test'),
                                          ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', 'in2@example.test');

select chk.fn('public.installments_category()');
select chk.fn('public.installment_share(numeric, integer, integer)');
select chk.fn('public.installment_lines(uuid)');
select chk.fn('public.save_installment(jsonb)');
select chk.fn('public.pay_installment_rest(uuid, numeric, date, uuid, numeric)');
select chk.fn('public.undo_installment_payment(uuid)');
select chk.fn('public.check_row_installment()', false);
select chk.fn('public.delete_installment_rows()', false);
select chk.fn('public.installment_line_changed()', false);

-- a plan's payment lines (as the caller: RLS applies)
create function chk.lines(pid uuid) returns setof public.transactions language sql stable as $$
  select * from public.transactions where source_type = 'installment_payment' and source_id = pid
$$;
-- every line id of a plan, joined in id order
create function chk.ids_of(pid uuid) returns text language sql stable as $$
  select string_agg(id::text, ',' order by id) from public.transactions where source_id = pid
$$;
-- a payload kept under a name; chk.save merges a change into it, keeps it and saves it
create function chk.put(k text, v jsonb) returns jsonb language plpgsql as $$
begin
  perform set_config('chkj.' || k, v::text, false);
  return v;
end $$;
create function chk.got(k text) returns jsonb language sql stable as $$
  select current_setting('chkj.' || k)::jsonb
$$;
create function chk.save(k text, change jsonb default '{}') returns uuid language plpgsql as $$
begin
  perform chk.put(k, chk.got(k) || change);
  return public.save_installment(chk.got(k));
end $$;
-- the statement that saves a kept payload with a change, without keeping it (for chk.err)
create function chk.try(k text, change jsonb) returns text language sql stable as $$
  select format('select public.save_installment(%L::jsonb)', (chk.got(k) || change)::text)
$$;
-- a statement that must run without an error
create function chk.runs(name text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  raise notice 'PASS: %', name;
exception when others then
  raise notice 'FAIL: % (error: %)', name, sqlerrm;
end $$;
grant execute on all functions in schema chk to public;

set role authenticated;
select set_config('request.jwt.claim.sub', 'babababa-baba-4aba-8aba-babababababa', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Bank', 'bank', 0, '2026-01-01') returning id)
select chk.keep('bank', id) from w;
with c as (insert into public.categories (name, type, sort_order) values ('Phone', 'expense', 50) returning id)
select chk.keep('phone', id) from c;

-- ───────── the phone: 1250 × 12 from 2026-01-31, down 2000 from Bank on 2026-01-15, cash price 15500
select chk.keep('p1', gen_random_uuid());
select chk.put('p1', jsonb_build_object('id', chk.id('p1'), 'name', 'iPhone 16', 'kind', 'shop', 'paid_to', 'valU',
  'monthly_amount', 1250, 'currency', 'EGP', 'payments', 12, 'first_date', '2026-01-31', 'already_paid', 0,
  'down_payment', 2000, 'down_wallet_id', chk.id('bank'), 'down_label', 'Down payment', 'cash_price', 15500,
  'started_on', '2026-01-15'));
select chk.save('p1');
select chk.eq('a new installment makes its 12 payments, unpaid', (select count(*) from chk.lines(chk.id('p1')) where status = 'planned')::text, '12');
select chk.eq('a payment is named with its number', (select description from chk.lines(chk.id('p1')) where plan_seq = 5), 'iPhone 16 · 5/12');
select chk.eq('month end: February falls on its last day', (select date from chk.lines(chk.id('p1')) where plan_seq = 2)::text, '2026-02-28');
select chk.eq('month end: March goes back to the 31st', (select date from chk.lines(chk.id('p1')) where plan_seq = 3)::text, '2026-03-31');
select chk.eq('the payments go in Installments, made on first use',
  (select count(*) from public.categories where name = 'Installments' and type = 'expense')::text, '1');
select chk.eq('a payment of something bought pays back no loan', (select count(*) from chk.lines(chk.id('p1')) where loan_part is not null)::text, '0');
select chk.eq('the down payment is one paid expense from its wallet, on the date bought',
  (select amount || '|' || date || '|' || (wallet_id = chk.id('bank')) || '|' || description || '|' || status
   from public.transactions where source_type = 'installment_down' and source_id = chk.id('p1')),
  '2000.00|2026-01-15|true|iPhone 16 · Down payment|completed');

create temp table kept as select chk.ids_of(chk.id('p1')) as v;
select chk.save('p1');
select chk.eq('same save: saving it again changes nothing', chk.ids_of(chk.id('p1')), (select v from kept));

select public.receive_transaction((select id from chk.lines(chk.id('p1')) where plan_seq = 1), 1250, '2026-01-31', chk.id('bank'));
select chk.save('p1', jsonb_build_object('name', 'iPhone 16 Pro', 'category_id', chk.id('phone')));
select chk.eq('a new name renames paid payments too', (select description from chk.lines(chk.id('p1')) where status = 'completed'), 'iPhone 16 Pro · 1/12');
select chk.eq('a new category moves paid payments too',
  (select bool_and(category_id = chk.id('phone')) from public.transactions where source_id = chk.id('p1'))::text, 'true');
select chk.eq('a new name renames the down payment too',
  (select description from public.transactions where source_type = 'installment_down' and source_id = chk.id('p1')), 'iPhone 16 Pro · Down payment');

select chk.save('p1', '{"monthly_amount": 1300}');
select chk.eq('a new amount changes only unpaid payments',
  (select string_agg(distinct amount::text, ',') from chk.lines(chk.id('p1')) where status = 'planned') || '/' ||
  (select amount from chk.lines(chk.id('p1')) where status = 'completed'), '1300.00/1250.00');
select chk.err('already paid must be less than the number of payments', chk.try('p1', '{"already_paid": 12}'), 'check');

select chk.save('p1', '{"already_paid": 3}');
select chk.eq('already paid: the paid payment becomes 4 of 12', (select plan_seq from chk.lines(chk.id('p1')) where status = 'completed')::text, '4');
select chk.eq('already paid: 8 payments are left, the end of the plan is gone', (select count(*) from chk.lines(chk.id('p1')) where status = 'planned')::text, '8');
select chk.eq('already paid: the next payment is a month after the next-payment date', (select date from chk.lines(chk.id('p1')) where plan_seq = 5)::text, '2026-02-28');

select public.receive_transaction((select id from chk.lines(chk.id('p1')) where plan_seq = 7), 1300, '2026-03-05', chk.id('bank'));
select chk.save('p1');
select chk.eq('out of order: payment numbers stay one each', (select count(distinct plan_seq) = count(*) from chk.lines(chk.id('p1')))::text, 'true');
select chk.eq('out of order: the paid ones come first',
  (select string_agg(plan_seq::text, ',' order by plan_seq) from chk.lines(chk.id('p1')) where status = 'completed'), '4,5');
select chk.eq('out of order: 9 payment lines in all (12 less the 3 already paid)', (select count(*) from chk.lines(chk.id('p1')))::text, '9');
-- 3 paid before the app and 2 paid here: 11 + 2 is more than 12
select chk.err('the number of payments can''t drop below the payments made', chk.try('p1', '{"already_paid": 11}'), 'fewer payments than paid');

select chk.keep('p1paid4', (select id from chk.lines(chk.id('p1')) where plan_seq = 4));
select chk.keep('p1rest', (select id from chk.lines(chk.id('p1')) where plan_seq = 6));
select public.pay_installment_rest(chk.id('p1'), 5000, '2026-05-01', chk.id('bank'));
select chk.eq('pay the rest: nothing is left unpaid', (select count(*) from chk.lines(chk.id('p1')) where status = 'planned')::text, '0');
select chk.eq('pay the rest: one payment for the amount paid',
  (select amount || '|' || date || '|' || status from public.transactions where id = chk.id('p1rest')), '5000.00|2026-05-01|completed');
select chk.eq('pay the rest: the installment is paid off that day', (select paid_off_on from public.installments where id = chk.id('p1'))::text, '2026-05-01');
select chk.err('pay the rest twice is refused', format('select public.pay_installment_rest(%L, 10, %L)', chk.id('p1'), '2026-05-02'), 'already paid off');
select chk.err('while paid off, only the last payment can be undone', format('select public.undo_installment_payment(%L)', chk.id('p1paid4')), 'undo the early payoff first');
select chk.save('p1');
select chk.eq('saving a paid-off installment keeps it paid off', (select count(*) from chk.lines(chk.id('p1')) where status = 'planned')::text, '0');

select public.undo_installment_payment(chk.id('p1rest'));
select chk.eq('undoing pay the rest brings the payments back', (select count(*) from chk.lines(chk.id('p1')) where status = 'planned')::text, '7');
select chk.eq('undoing pay the rest: no longer paid off', (select paid_off_on is null from public.installments where id = chk.id('p1'))::text, 'true');
select chk.eq('an undone payment is unpaid at the monthly amount, with no wallet, on its date',
  (select status || '|' || amount || '|' || (wallet_id is null) || '|' || date from public.transactions where id = chk.id('p1rest')),
  'planned|1300.00|true|2026-03-31');
select public.undo_installment_payment(chk.id('p1paid4'));
select chk.eq('undoing a paid payment: one paid payment left', (select count(*) from chk.lines(chk.id('p1')) where status = 'completed')::text, '1');
select chk.err('a payment that isn''t paid can''t be undone', format('select public.undo_installment_payment(%L)', chk.id('p1rest')), 'payment not found');

-- ───────── the car loan: 5000 × 24 from 2026-02-10, a 100000 loan put into Bank on 2026-01-20
select chk.keep('p2', gen_random_uuid());
select chk.put('p2', jsonb_build_object('id', chk.id('p2'), 'name', 'Car loan', 'kind', 'bank', 'paid_to', 'CIB',
  'monthly_amount', 5000, 'currency', 'EGP', 'payments', 24, 'first_date', '2026-02-10', 'already_paid', 0,
  'loan_amount', 100000, 'loan_wallet_id', chk.id('bank'), 'started_on', '2026-01-20', 'down_label', 'Down payment'));
select chk.save('p2');
select chk.eq('loan shares: an equal share each', (select loan_part from chk.lines(chk.id('p2')) where plan_seq = 1)::text, '4166.67');
select chk.eq('loan shares: the last takes what is left', (select loan_part from chk.lines(chk.id('p2')) where plan_seq = 24)::text, '4166.59');
select chk.eq('loan shares: they add up to the loan', (select sum(loan_part) from chk.lines(chk.id('p2')))::text, '100000.00');
select chk.eq('loan shares: only the extra cost is spending', (select sum(amount - loan_part) from chk.lines(chk.id('p2')))::text, '20000.00');
select chk.eq('a loan with no down payment has no down payment line',
  (select count(*) from public.transactions where source_type = 'installment_down' and source_id = chk.id('p2'))::text, '0');
select chk.keep('p2paid1', (select id from chk.lines(chk.id('p2')) where plan_seq = 1));
select public.receive_transaction(chk.id('p2paid1'), 5000, '2026-02-10', chk.id('bank'));
select public.receive_transaction((select id from chk.lines(chk.id('p2')) where plan_seq = 2), 4000, '2026-03-10', chk.id('bank'));
select chk.eq('a payment paid at another amount keeps its loan share', (select loan_part from chk.lines(chk.id('p2')) where plan_seq = 2)::text, '4166.67');
select public.pay_installment_rest(chk.id('p2'), 95000, '2026-04-10', chk.id('bank'));
select chk.eq('pay the rest pays back what is left of the loan', (select loan_part from chk.lines(chk.id('p2')) where plan_seq = 3)::text, '91666.66');

select chk.err('a bank loan needs its loan amount', chk.try('p2', jsonb_build_object('id', gen_random_uuid(), 'loan_amount', null, 'loan_wallet_id', null)), 'check');
select chk.err('borrowed money only for a bank loan or a person', chk.try('p2', '{"kind": "shop"}'), 'check');
select chk.err('loan money goes into a wallet only in the base currency',
  chk.try('p2', jsonb_build_object('id', gen_random_uuid(), 'currency', 'USD')), 'loan money needs the base currency');
select chk.err('a cash price only for something bought', chk.try('p2', jsonb_build_object('id', gen_random_uuid(), 'cash_price', 90000)), 'check');
select chk.err('an installment needs its id', chk.try('p2', '{"id": null}'), 'installment id missing');
select chk.err('a loan wallet that isn''t yours is refused',
  chk.try('p2', jsonb_build_object('id', gen_random_uuid(), 'loan_wallet_id', gen_random_uuid())), 'wallet');

-- ───────── not yours
select set_config('request.jwt.claim.sub', 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', false);
select chk.eq('another account sees no installment', (select count(*) from public.installments)::text, '0');
select chk.err('another account can''t undo a payment', format('select public.undo_installment_payment(%L)', chk.id('p2paid1')), 'payment not found');
select chk.err('another account can''t pay the rest', format('select public.pay_installment_rest(%L, 10, %L)', chk.id('p1'), '2026-06-01'), 'installment not found');
select set_config('request.jwt.claim.sub', 'babababa-baba-4aba-8aba-babababababa', false);

-- ───────── a deleted category, then deleting an installment
select chk.save('p2', jsonb_build_object('category_id', (select id from public.categories where name = 'Installments')));
delete from public.categories where name = 'Installments';
select chk.eq('deleted category: the payments lose it', (select count(*) from chk.lines(chk.id('p2')) where category_id is not null)::text, '0');
select chk.save('p2', '{"category_id": null}');
select chk.eq('deleted category: saving again doesn''t make it again', (select count(*) from public.categories where name = 'Installments')::text, '0');

delete from public.installments where id = chk.id('p1');
select chk.eq('deleting an installment deletes all its lines, the down payment too',
  (select count(*) from public.transactions where source_id = chk.id('p1'))::text, '0');

-- ───────── fixes after the final review
-- a retry of a new save (the first answer was lost) keeps the category the first save made
select chk.keep('p5', gen_random_uuid());
select chk.put('p5', jsonb_build_object('id', chk.id('p5'), 'new', true, 'name', 'Retry', 'kind', 'shop', 'monthly_amount', 100,
  'currency', 'EGP', 'payments', 3, 'first_date', '2026-01-10', 'down_label', 'Down payment'));
select chk.save('p5');
select chk.save('p5');
select chk.eq('a retried new save keeps the Installments category',
  (select c.name from public.installments i join public.categories c on c.id = i.category_id where i.id = chk.id('p5')), 'Installments');

-- 12 × 1000 for a 12000 loan: #6 paid first, then the rest paid early
select chk.keep('p6', gen_random_uuid());
select chk.put('p6', jsonb_build_object('id', chk.id('p6'), 'name', 'Ahead', 'kind', 'bank', 'monthly_amount', 1000, 'currency', 'EGP',
  'payments', 12, 'first_date', '2026-01-05', 'loan_amount', 12000, 'down_label', 'Down payment'));
select chk.save('p6');
select public.receive_transaction((select id from chk.lines(chk.id('p6')) where plan_seq = 6), 1000, '2026-01-05', chk.id('bank'));
select public.pay_installment_rest(chk.id('p6'), 11000, '2026-01-06', chk.id('bank'));
select chk.eq('paid ahead then pay the rest: the payoff is the last payment',
  (select amount from chk.lines(chk.id('p6')) order by plan_seq desc limit 1)::text, '11000.00');
select public.undo_installment_payment((select id from chk.lines(chk.id('p6')) order by plan_seq desc limit 1));
select chk.eq('undoing it brings back 11 payments, and the loan shares still add up',
  (select count(*) filter (where status = 'planned') || '|' || sum(loan_part) from chk.lines(chk.id('p6'))), '11|12000.00');

-- 100000 in 24, two paid, then 20 payments, then a loan of 90000
select chk.keep('p7', gen_random_uuid());
select chk.put('p7', jsonb_build_object('id', chk.id('p7'), 'name', 'Shorter', 'kind', 'bank', 'monthly_amount', 5000, 'currency', 'EGP',
  'payments', 24, 'first_date', '2026-02-10', 'loan_amount', 100000, 'down_label', 'Down payment'));
select chk.save('p7');
select public.receive_transaction((select id from chk.lines(chk.id('p7')) where plan_seq = 1), 5000, '2026-02-10', chk.id('bank'));
select public.receive_transaction((select id from chk.lines(chk.id('p7')) where plan_seq = 2), 5000, '2026-03-10', chk.id('bank'));
select chk.save('p7', '{"payments": 20}');
select chk.eq('fewer payments: the loan shares still add up to the loan', (select sum(loan_part) from chk.lines(chk.id('p7')))::text, '100000.00');
select chk.save('p7', '{"loan_amount": 90000}');
select chk.eq('a new loan amount: the shares add up to it', (select sum(loan_part) from chk.lines(chk.id('p7')))::text, '90000.00');
select chk.eq('a paid payment keeps its loan share', (select loan_part from chk.lines(chk.id('p7')) where plan_seq = 1)::text, '4166.67');

-- ───────── small fixes after the merge
-- 100 × 6 from 2026-01-15: paying #4 first settles the oldest payment, so nothing before it is left unpaid
select chk.keep('p8', gen_random_uuid());
select chk.put('p8', jsonb_build_object('id', chk.id('p8'), 'new', true, 'name', 'Ahead two', 'kind', 'shop', 'monthly_amount', 100,
  'currency', 'EGP', 'payments', 6, 'first_date', '2026-01-15', 'down_label', 'Down payment'));
select chk.save('p8');
select public.receive_transaction((select id from chk.lines(chk.id('p8')) where plan_seq = 4), 100, '2026-01-20', chk.id('bank'));
select chk.eq('paying ahead settles the oldest payment', (select plan_seq from chk.lines(chk.id('p8')) where status = 'completed')::text, '1');
select chk.eq('paying ahead: the next one to pay is a month later', (select min(date) from chk.lines(chk.id('p8')) where status = 'planned')::text, '2026-02-15');
-- changing the date of the payoff moves the day it was paid off
select public.pay_installment_rest(chk.id('p8'), 450, '2026-03-01', chk.id('bank'));
update public.transactions set date = '2026-03-05'
where id = (select id from chk.lines(chk.id('p8')) where status = 'completed' order by plan_seq desc limit 1);
select chk.eq('a new payoff date moves the paid-off day', (select paid_off_on from public.installments where id = chk.id('p8'))::text, '2026-03-05');
-- a down payment in another currency keeps what it took from the wallet
select chk.keep('p9', gen_random_uuid());
select chk.put('p9', jsonb_build_object('id', chk.id('p9'), 'new', true, 'name', 'Abroad', 'kind', 'shop', 'monthly_amount', 10,
  'currency', 'USD', 'payments', 3, 'first_date', '2026-02-01', 'down_payment', 50, 'down_wallet_id', chk.id('bank'),
  'down_wallet_amount', 2500, 'started_on', '2026-01-20', 'down_label', 'Down payment'));
select chk.save('p9');
select chk.eq('a down payment in another currency keeps what it took from the wallet',
  (select wallet_amount from public.transactions where source_type = 'installment_down' and source_id = chk.id('p9'))::text, '2500.00');
-- another account can't block a down payment by using the installment's id first
select chk.keep('p10', gen_random_uuid());
select set_config('request.jwt.claim.sub', 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', false);
insert into public.transactions (type, amount, currency, date, source_type, source_id, status)
values ('expense', 1, 'EGP', '2026-01-01', 'installment_down', chk.id('p10'), 'completed');
select set_config('request.jwt.claim.sub', 'babababa-baba-4aba-8aba-babababababa', false);
select chk.runs('another account can''t block a down payment', format('select public.save_installment(%L::jsonb)',
  jsonb_build_object('id', chk.id('p10'), 'new', true, 'name', 'Mine', 'kind', 'shop', 'monthly_amount', 10, 'currency', 'EGP',
    'payments', 2, 'first_date', '2026-02-01', 'down_payment', 20, 'down_wallet_id', chk.id('bank'), 'started_on', '2026-01-20',
    'down_label', 'Down payment')));
select chk.eq('…and the down payment is mine',
  (select count(*) from public.transactions where source_type = 'installment_down' and source_id = chk.id('p10'))::text, '1');
reset role;
