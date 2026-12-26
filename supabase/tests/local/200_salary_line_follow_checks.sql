-- A received salary's line moved to another wallet or day takes the advance repayments tied to it along; other
-- repayments and other lines are left alone. Uses the user and helpers from 190_salary_advance_checks.sql.
reset role;
select chk.fn('public.follow_salary_line()', false);

set role authenticated;
select set_config('request.jwt.claim.sub', 'dededede-dede-4ede-8ede-dededededede', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Cash', 'cash', 0, '2026-01-01') returning id)
select chk.keep('fcash', id) from w;
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date)
  values ('income', 'work', 'Globex', 10000, 'EGP', '2026-11-25', '2026-12-25') returning id) select chk.keep('globex', id) from s;
select chk.keep('fa', chk.advance(chk.id('globex'), 3000, '2026-12-10'));
-- a repayment of the same advance made by hand, not off the salary
insert into public.loan_payments (loan_id, amount, date, wallet_id) values (chk.id('fa'), 500, '2026-12-12', chk.id('sbank'));
select chk.keep('ft', public.pay_recurring(chk.id('globex'), 10000, '2026-12-25', chk.id('sbank'), null, 2500));

update public.transactions set wallet_id = chk.id('fcash'), date = '2026-12-27' where id = chk.id('ft');
select chk.eq('moving the salary''s line moves the repayment taken off it to the same wallet and day',
  (select (wallet_id = chk.id('fcash')) || '|' || date from public.loan_payments where transaction_id = chk.id('ft')), 'true|2026-12-27');
select chk.eq('a repayment made by hand stays where it was',
  (select (wallet_id = chk.id('sbank')) || '|' || date from public.loan_payments where loan_id = chk.id('fa') and transaction_id is null),
  'true|2026-12-12');
update public.transactions set wallet_id = null where id = chk.id('ft');
select chk.eq('a line with no wallet leaves its repayment with none', (select wallet_id is null from public.loan_payments where transaction_id = chk.id('ft'))::text, 'true');
update public.transactions set amount = 9000 where id = chk.id('ft');
select chk.eq('other edits leave the repayment as it is',
  (select amount || '|' || date from public.loan_payments where transaction_id = chk.id('ft')), '2500.00|2026-12-27');
reset role;
