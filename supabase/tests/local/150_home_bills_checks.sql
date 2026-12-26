-- Home bills: a bill is an expense line with its kind, month and reading, saved by id; one per kind per month; paying the
-- line anywhere pays the bill; rows stay their owner's. Own users.
reset role;
insert into auth.users (id, email) values
  ('acacacac-acac-4cac-8cac-acacacacacac', 'ha@example.test'), ('adadadad-adad-4dad-8dad-adadadadadad', 'hb@example.test');

-- a payload shaped like the bill form's
create function chk.hb(p_id uuid, p_kind text, p_month date, p_amount numeric, p_date date, p_paid boolean,
                       p_wallet uuid default null, p_reading numeric default null, p_notes text default null)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', p_id, 'bill_kind', p_kind, 'bill_month', p_month, 'amount', p_amount, 'date', p_date,
    'paid', p_paid, 'wallet_id', p_wallet, 'meter_reading', p_reading, 'notes', p_notes, 'label', 'Bill · ' || p_kind)
$$;
grant execute on function chk.hb(uuid, text, date, numeric, date, boolean, uuid, numeric, text) to public;

select chk.fn('public.save_home_bill(jsonb)');
select chk.fn('public.utilities_category()');

set role authenticated;
select set_config('request.jwt.claim.sub', 'acacacac-acac-4cac-8cac-acacacacacac', false);
with s as (insert into public.wallets (name) values ('Bank') returning id) select chk.keep('hw', id) from s;
select chk.keep('hb1', gen_random_uuid()), chk.keep('hb2', gen_random_uuid()), chk.keep('hb3', gen_random_uuid());

select public.save_home_bill(chk.hb(chk.id('hb1'), 'electricity', '2026-10-01', 412.50, '2026-10-20', true, chk.id('hw'), 12840, 'paid to the collector'));
select chk.eq('a paid bill is one completed line in Utilities, with its wallet, kind, month, reading and note',
  (select t.type || '|' || t.status || '|' || t.amount || '|' || c.name || '|' || (t.wallet_id = chk.id('hw')) || '|' || t.bill_kind || '|'
     || t.bill_month || '|' || t.meter_reading || '|' || t.notes || '|' || t.description || '|' || t.currency || '|' || t.source_type
   from public.transactions t left join public.categories c on c.id = t.category_id where t.id = chk.id('hb1')),
  'expense|completed|412.50|Utilities|true|electricity|2026-10-01|12840.00|paid to the collector|Bill · electricity|EGP|home_bill');

select public.save_home_bill(chk.hb(chk.id('hb2'), 'water', '2026-10-01', 130, '2026-10-21', false, chk.id('hw')));
select chk.eq('an unpaid bill is a planned line with no wallet, even if one is sent',
  (select status || '|' || (wallet_id is null) from public.transactions where id = chk.id('hb2')), 'planned|true');

select public.save_home_bill(chk.hb(chk.id('hb1'), 'electricity', '2026-10-01', 500, '2026-10-20', true, chk.id('hw')));
select chk.eq('saving the same id again leaves one line, with the new amount',
  (select count(*) || '|' || max(amount) from public.transactions where bill_kind = 'electricity'), '1|500.00');

select chk.err('a second bill for the same kind and month is refused',
  format('select public.save_home_bill(%L::jsonb)', chk.hb(gen_random_uuid(), 'electricity', '2026-10-01', 90, '2026-10-25', false)),
  'a bill for this month already exists');
select chk.err('a date inside the month is still that month',
  format('select public.save_home_bill(%L::jsonb)', chk.hb(gen_random_uuid(), 'electricity', '2026-10-17', 90, '2026-10-25', false)),
  'a bill for this month already exists');
select public.save_home_bill(chk.hb(chk.id('hb3'), 'gas', '2026-10-01', 80, '2026-10-22', false));
select chk.eq('another kind in that month is fine', (select count(*)::text from public.transactions where source_type = 'home_bill'), '3');

with s as (insert into public.transactions (type, amount, currency, date, description, status, wallet_id)
  values ('expense', 77, 'EGP', '2026-10-05', 'Lunch', 'completed', chk.id('hw')) returning id) select chk.keep('hx', id) from s;
select chk.err('an id that is a normal expense is refused',
  format('select public.save_home_bill(%L::jsonb)', chk.hb(chk.id('hx'), 'gas', '2026-09-01', 1, '2026-09-22', false)), 'bill not found');
select chk.eq('and the expense is unchanged',
  (select amount || '|' || source_type || '|' || (bill_kind is null) from public.transactions where id = chk.id('hx')), '77.00|manual|true');

select public.receive_transaction(chk.id('hb2'), 140, '2026-10-22', chk.id('hw'));
select chk.eq('paying the line from Expenses or the Calendar pays the bill, keeping its kind and month',
  (select status || '|' || amount || '|' || bill_kind || '|' || bill_month || '|' || (wallet_id = chk.id('hw')) from public.transactions where id = chk.id('hb2')),
  'completed|140.00|water|2026-10-01|true');

select public.save_home_bill(chk.hb(chk.id('hb1'), 'electricity', '2026-10-01', 500, '2026-10-20', false, chk.id('hw')));
select chk.eq('changing a paid bill to not paid clears its wallet',
  (select status || '|' || (wallet_id is null) from public.transactions where id = chk.id('hb1')), 'planned|true');

delete from public.transactions where id = chk.id('hb3');
select chk.keep('hb4', gen_random_uuid());
select public.save_home_bill(chk.hb(chk.id('hb4'), 'gas', '2026-10-01', 85, '2026-10-22', false));
select chk.eq('deleting a bill frees its month', (select amount::text from public.transactions where id = chk.id('hb4')), '85.00');

select chk.err('a bill can''t be Pending', format('update public.transactions set status = ''pending'' where id = %L', chk.id('hb4')), 'check');
select chk.err('a bill can''t be Cancelled', format('update public.transactions set status = ''cancelled'' where id = %L', chk.id('hb4')), 'check');
select chk.err('a bill''s fields on a manual line are refused',
  format('insert into public.transactions (type, amount, currency, date, status, bill_kind, bill_month) values (''expense'', 1, ''EGP'', ''2026-10-05'', ''completed'', ''gas'', ''2026-10-01'')'), 'check');
select chk.err('a home bill line needs its kind and month',
  'insert into public.transactions (type, amount, currency, date, status, source_type) values (''expense'', 1, ''EGP'', ''2026-10-05'', ''completed'', ''home_bill'')', 'check');
select chk.err('a bill''s month is the first of a month',
  'insert into public.transactions (type, amount, currency, date, status, source_type, bill_kind, bill_month) values (''expense'', 1, ''EGP'', ''2026-10-05'', ''completed'', ''home_bill'', ''water'', ''2026-09-15'')', 'check');
select chk.err('an unknown kind is refused',
  format('select public.save_home_bill(%L::jsonb)', chk.hb(gen_random_uuid(), 'steam', '2026-10-01', 1, '2026-10-22', false)), 'check');

select set_config('request.jwt.claim.sub', 'adadadad-adad-4dad-8dad-adadadadadad', false);
select chk.eq('the second user sees none of the first user''s bills', (select count(*)::text from public.transactions where source_type = 'home_bill'), '0');
select chk.err('the second user can''t overwrite the first user''s bill',
  format('select public.save_home_bill(%L::jsonb)', chk.hb(chk.id('hb4'), 'gas', '2026-10-01', 1, '2026-10-22', false)), 'row-level security');
delete from public.categories where type = 'expense' and name = 'Utilities';
select chk.keep('hb5', gen_random_uuid());
select public.save_home_bill(chk.hb(chk.id('hb5'), 'water', '2026-10-01', 60, '2026-10-22', false));
select chk.eq('Utilities is made on the first bill when it''s missing',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('hb5')), 'Utilities');
update public.categories set name = 'مرافق' where type = 'expense' and name = 'Utilities';
select chk.eq('an Arabic Utilities category is found, not doubled', public.utilities_category()::text,
  (select id::text from public.categories where type = 'expense' and name = 'مرافق'));

update public.categories set name = 'House costs' where type = 'expense' and name = 'مرافق';
select public.save_home_bill(chk.hb(chk.id('hb5'), 'water', '2026-10-01', 61, '2026-10-22', false));
select chk.eq('editing a bill doesn''t remake a renamed Utilities',
  (select count(*)::text from public.categories where type = 'expense' and name = 'Utilities'), '0');
select chk.eq('and the edit is saved, in its category',
  (select t.amount || '|' || c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = chk.id('hb5')), '61.00|House costs');

select set_config('request.jwt.claim.sub', 'acacacac-acac-4cac-8cac-acacacacacac', false);
select chk.eq('so the first user''s bill is untouched', (select amount::text from public.transactions where id = chk.id('hb4')), '85.00');
reset role;

-- ───────── the demo has home bills, one of them not paid (chk.sign_in comes from 98_demo_checks)
select chk.sign_in('77777777-7777-4777-8777-777777777777', true);
set role authenticated;
select public.fill_demo();
select chk.eq('the demo has seven home bills, one not paid',
  (select count(*) || '|' || count(*) filter (where status = 'planned') from public.transactions where source_type = 'home_bill'), '7|1');
select chk.eq('over a few months, for all three kinds',
  (select count(distinct bill_month) || '|' || count(distinct bill_kind) from public.transactions where source_type = 'home_bill'), '3|3');
reset role;
