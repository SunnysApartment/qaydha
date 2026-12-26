-- Recurring income: a recurring item can be income (a salary); receiving it records an income and moves the next date;
-- the kind is fixed once saved. Own users.
reset role;
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ra@example.test'), ('abababab-abab-4bab-8bab-abababababab', 'rb@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
with s as (insert into public.wallets (name) values ('Bank') returning id) select chk.keep('iw', id) from s;
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date, group_name, category_id)
  values ('income', 'work', 'Part 1', 6000, 'EGP', '2026-10-01', '2026-11-01', 'Acme',
          (select id from public.categories where type = 'income' and name = 'Salary' limit 1)) returning id) select chk.keep('ip1', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('personal', 'Gym', 600, 'EGP', '2026-10-01', '2026-11-01') returning id) select chk.keep('ib1', id) from s;

select chk.keep('itx', public.pay_recurring(chk.id('ip1'), 6000, '2026-11-01', chk.id('iw')));
select chk.eq('receiving a salary records a completed income in its category, into the wallet',
  (select t.type || '|' || t.status || '|' || t.amount || '|' || c.name || '|' || (t.wallet_id = chk.id('iw')) || '|' || t.description
   from public.transactions t left join public.categories c on c.id = t.category_id where t.id = chk.id('itx')),
  'income|completed|6000.00|Salary|true|Acme · Part 1');
select chk.eq('the salary''s next date moves a month on', (select next_due_date::text from public.recurring_items where id = chk.id('ip1')), '2026-12-01');
select chk.keep('ibx', public.pay_recurring(chk.id('ib1'), 600, '2026-11-01', chk.id('iw')));
select chk.eq('paying a bill still records an expense', (select type from public.transactions where id = chk.id('ibx')), 'expense');
select chk.err('a bill can''t be turned into income', format('update public.recurring_items set type = ''income'' where id = %L', chk.id('ib1')), 'type is fixed');
select chk.err('income can''t be turned into a bill', format('update public.recurring_items set type = ''expense'' where id = %L', chk.id('ip1')), 'type is fixed');
select chk.err('a kind other than bill or income is refused',
  'insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date) values (''gift'', ''personal'', ''x'', 1, ''EGP'', ''2026-10-01'', ''2026-11-01'')', 'check');
select set_config('request.jwt.claim.sub', 'abababab-abab-4bab-8bab-abababababab', false);
select chk.err('someone else can''t receive your salary',
  format('select public.pay_recurring(%L, 6000, ''2026-12-01'', null)', chk.id('ip1')), 'recurring item not found');
reset role;
select chk.eq('so your salary''s next date hasn''t moved', (select next_due_date::text from public.recurring_items where id = chk.id('ip1')), '2026-12-01');

-- ───────── the demo's salary is a group of two recurring parts (chk.sign_in comes from 98_demo_checks)
select chk.sign_in('77777777-7777-4777-8777-777777777777', true);
set role authenticated;
select public.fill_demo();
select chk.eq('the demo salary is two recurring income parts in group Salary',
  (select count(*)::text from public.recurring_items where type = 'income' and status = 'active' and group_name = 'Salary'), '2');
select chk.eq('the demo has no planned salary typed by hand',
  (select count(*)::text from public.transactions where type = 'income' and status = 'planned' and source_type = 'manual'), '0');
reset role;
