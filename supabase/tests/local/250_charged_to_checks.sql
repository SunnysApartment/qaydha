-- Bills charged to another bill: they follow its dates, one total is split between them, and only your own bills link.
reset role;
insert into auth.users (id, email) values
  ('e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5', 'ct@example.test'), ('e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e6e6e6', 'ct2@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub', 'e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e6e6e6', false);
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date)
  values ('Other phone', 500, 'EGP', '2026-11-03', '2026-12-03') returning id) select chk.keep('ctother', id) from s;

select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Cash', 'cash', 5000, '2026-10-01') returning id)
select chk.keep('ctw', id) from w;
with s as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date)
  values ('Phone', 980, 'EGP', '2026-11-03', '2026-12-03') returning id) select chk.keep('ctphone', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date, charged_to)
  values ('home', 'Shahid', 159.99, 'EGP', '2026-09-26', '2026-09-26', chk.id('ctphone')) returning id) select chk.keep('ctsh', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('home', 'Netflix', 190, 'EGP', '2026-11-17', '2026-11-17') returning id) select chk.keep('ctnf', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('work', 'ChatGPT', 220, 'EGP', '2026-11-07', '2026-11-07') returning id) select chk.keep('ctgpt', id) from s;
update public.recurring_items set charged_to = chk.id('ctphone') where id in (chk.id('ctnf'), chk.id('ctgpt'));

create function pg_temp.dates() returns text language sql as $$
  select string_agg(name || ' ' || start_date || ' ' || next_due_date, ', ' order by name) from public.recurring_items
  where charged_to = chk.id('ctphone') $$;
select chk.eq('services take the bill''s dates, added or edited', pg_temp.dates(),
  'ChatGPT 2026-11-03 2026-12-03, Netflix 2026-11-03 2026-12-03, Shahid 2026-11-03 2026-12-03');

-- ───────── refused links
select chk.err('another user''s bill', format('update public.recurring_items set charged_to = %L where id = %L', chk.id('ctother'), chk.id('ctnf')), 'cannot charge');
select chk.err('itself', format('update public.recurring_items set charged_to = id where id = %L', chk.id('ctphone')), 'cannot charge');
select chk.err('a bill that is charged itself',
  format($$insert into public.recurring_items (name, amount, currency, start_date, next_due_date, charged_to) values ('X', 1, 'EGP', '2026-11-03', '2026-11-03', %L)$$, chk.id('ctnf')), 'cannot charge');
select chk.err('a salary',
  format($$insert into public.recurring_items (type, name, amount, currency, start_date, next_due_date, charged_to) values ('income', 'X', 1, 'EGP', '2026-11-03', '2026-11-03', %L)$$, chk.id('ctphone')), 'cannot charge');
select chk.err('another currency', format('update public.recurring_items set currency = ''USD'' where id = %L', chk.id('ctnf')), 'share a currency');
select chk.err('the bill changing its cycle under them', format('update public.recurring_items set frequency = ''yearly'' where id = %L', chk.id('ctphone')), 'share a currency');

-- ───────── paying: Shahid came twice on this bill
select chk.err('charges that reach the total', format('select public.pay_bill_with_charges(%L, 200, ''2026-12-20'', jsonb_build_object(%L, 200))', chk.id('ctphone'), chk.id('ctnf')), 'whole bill');
select chk.err('a bill not charged to it', format('select public.pay_bill_with_charges(%L, 200, ''2026-12-20'', jsonb_build_object(%L, 20))', chk.id('ctphone'), chk.id('ctother')), 'not charged');
select chk.err('a negative charge', format('select public.pay_bill_with_charges(%L, 200, ''2026-12-20'', jsonb_build_object(%L, -5))', chk.id('ctphone'), chk.id('ctnf')), 'below zero');
select chk.eq('a refused payment records nothing', (select count(*)::text from public.transactions), '0');
select public.pay_bill_with_charges(chk.id('ctphone'), 1720.25, '2026-12-20',
  jsonb_build_object(chk.id('ctsh'), 310.25, chk.id('ctnf'), 190, chk.id('ctgpt'), 220), chk.id('ctw'));
select chk.eq('one total is split, the rest on the bill itself',
  (select string_agg(description || ' ' || amount, ', ' order by description) from public.transactions where wallet_id = chk.id('ctw')),
  'ChatGPT 220.00, Netflix 190.00, Phone 1000.00, Shahid 310.25');
select chk.eq('each payment belongs to its own bill',
  (select count(*)::text from public.transactions t join public.recurring_items r on r.id = t.source_id and r.name = t.description), '4');
select chk.eq('all four move on one month', pg_temp.dates() || (select ', Phone ' || next_due_date from public.recurring_items where id = chk.id('ctphone')),
  'ChatGPT 2026-11-03 2027-01-03, Netflix 2026-11-03 2027-01-03, Shahid 2026-11-03 2027-01-03, Phone 2027-01-03');

-- a wallet amount (another currency) is split too, to the last piaster; 0 = not on this bill
select public.pay_bill_with_charges(chk.id('ctphone'), 1000, '2027-01-03', jsonb_build_object(chk.id('ctsh'), 333.33, chk.id('ctnf'), 0), chk.id('ctw'), 100);
select chk.eq('the wallet amount is split with it',
  (select string_agg(description || ' ' || wallet_amount, ', ' order by description) from public.transactions where date = '2027-01-03'),
  'Phone 66.67, Shahid 33.33');

-- no wallet, then a borrowed loan: every part is saved the same way
select public.pay_bill_with_charges(chk.id('ctphone'), 1000, '2027-01-04', jsonb_build_object(chk.id('ctsh'), 160), p_off_wallet => true);
with l as (insert into public.loans (direction, person, amount, date) values ('borrowed', 'Friend', 2000, '2027-01-01') returning id)
select chk.keep('ctloan', id) from l;
select public.pay_bill_with_charges(chk.id('ctphone'), 1000, '2027-01-05', jsonb_build_object(chk.id('ctsh'), 160), p_off_wallet => true, p_loan_id => chk.id('ctloan'));
select chk.eq('no wallet or a loan: split the same, no wallet touched',
  (select string_agg(description || ' ' || amount || ' ' || (wallet_id is null), ', ' order by date, description) from public.transactions where date in ('2027-01-04', '2027-01-05')),
  'Phone 840.00 true, Shahid 160.00 true, Phone 840.00 true, Shahid 160.00 true');
update public.recurring_items set next_due_date = '2027-02-03' where id = chk.id('ctphone');

-- ───────── taken off the bill, and cancelled
update public.recurring_items set charged_to = null, next_due_date = '2027-02-11' where id = chk.id('ctgpt');
select chk.eq('taken off: a date of its own again, the others stay', (select next_due_date::text from public.recurring_items where id = chk.id('ctgpt')) || ' ' || pg_temp.dates(),
  '2027-02-11 Netflix 2026-11-03 2027-02-03, Shahid 2026-11-03 2027-02-03');
update public.recurring_items set charged_to = chk.id('ctphone'), status = 'cancelled' where id = chk.id('ctgpt');
select chk.err('a cancelled one is not on the bill', format('select public.pay_bill_with_charges(%L, 1000, ''2027-02-03'', jsonb_build_object(%L, 220))', chk.id('ctphone'), chk.id('ctgpt')), 'not charged');
update public.recurring_items set status = 'active' where id = chk.id('ctgpt');
select chk.eq('active again: back on the bill''s dates', (select next_due_date::text from public.recurring_items where id = chk.id('ctgpt')), '2027-02-03');

-- ───────── skip, last date, pause, delete
update public.recurring_items set end_date = '2027-02-20' where id = chk.id('ctnf');
select public.skip_recurring(chk.id('ctphone'), '2027-02-03');
select chk.eq('skipping the bill moves its services; one past its last date ends',
  (select string_agg(name || ' ' || status || ' ' || next_due_date, ', ' order by name) from public.recurring_items where charged_to = chk.id('ctphone')),
  'ChatGPT active 2027-03-03, Netflix expired 2027-02-03, Shahid active 2027-03-03');
update public.recurring_items set status = 'paused' where id = chk.id('ctphone');
select public.pay_recurring(chk.id('ctgpt'), 220, '2027-03-03', chk.id('ctw'));
select chk.eq('with the bill paused a service is paid on its own', (select next_due_date::text from public.recurring_items where id = chk.id('ctgpt')), '2027-04-03');
update public.recurring_items set status = 'active' where id = chk.id('ctphone');
select chk.eq('bill active again: its services follow it', (select next_due_date::text from public.recurring_items where id = chk.id('ctgpt')), '2027-03-03');
delete from public.recurring_items where id = chk.id('ctphone');
select chk.eq('deleting the bill keeps its services on their own',
  (select count(*) || ' ' || count(charged_to) from public.recurring_items), '3 0');
reset role;
