-- Salary advances: an "I borrowed" loan tied to a salary, with what comes off each payday; receiving the salary records it
-- in full as income and pays the advances back from the same wallet in the same step, tied to the income line (deleting
-- that line gives them back). Own user, and a second one for "not yours".
reset role;
insert into auth.users (id, email) values ('dededede-dede-4ede-8ede-dededededede', 'sa@example.test'),
                                          ('efefefef-efef-4fef-8fef-efefefefefef', 'sa2@example.test');

select chk.fn('public.pay_recurring(uuid,numeric,date,uuid,numeric,numeric,boolean,uuid,numeric)');  -- seven_changes added the fee
select chk.fn('public.check_row_loan_salary()', false);
select chk.fn('public.check_row_loan_payment_tx()', false);
select chk.ok('the old five-argument pay_recurring is gone', to_regprocedure('public.pay_recurring(uuid,numeric,date,uuid,numeric)') is null);

-- what a loan still owes (as the caller: RLS applies)
create function chk.owed(lid uuid) returns text language sql stable as $$
  select (l.amount - coalesce((select sum(p.amount) from public.loan_payments p where p.loan_id = l.id), 0))::text
  from public.loans l where l.id = lid
$$;
-- an advance on a salary: borrowed, into the Bank wallet, and what comes off each payday (null: all of it)
create function chk.advance(sal uuid, amount numeric, d date, take numeric default null) returns uuid language sql as $$
  insert into public.loans (direction, person, amount, date, wallet_id, recurring_item_id, take_off)
  values ('borrowed', 'Work', amount, d, chk.id('sbank'), sal, take) returning id
$$;
grant execute on all functions in schema chk to public;

set role authenticated;
select set_config('request.jwt.claim.sub', 'dededede-dede-4ede-8ede-dededededede', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Bank', 'bank', 0, '2026-01-01') returning id)
select chk.keep('sbank', id) from w;
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date, category_id)
  values ('income', 'work', 'Acme', 20000, 'EGP', '2026-11-05', '2026-12-05',
          (select id from public.categories where type = 'income' and name = 'Salary' limit 1)) returning id)
select chk.keep('acme', id) from s;
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date)
  values ('income', 'work', 'Remote', 1000, 'USD', '2026-11-05', '2026-12-05') returning id) select chk.keep('remote', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('personal', 'Gym', 600, 'EGP', '2026-11-01', '2026-12-01') returning id) select chk.keep('gym', id) from s;

-- ───────── what can be an advance
select chk.keep('a1', chk.advance(chk.id('acme'), 5000, '2026-12-01'));
select chk.eq('an advance is a borrowed loan tied to its salary',
  (select direction || '|' || (recurring_item_id = chk.id('acme')) || '|' || (take_off is null) from public.loans where id = chk.id('a1')),
  'borrowed|true|true');
select chk.err('money lent can''t come off a salary',
  format('insert into public.loans (direction, person, amount, recurring_item_id) values (''lent'', ''x'', 1, %L)', chk.id('acme')),
  'loans_advance_borrowed');
select chk.err('a salary in another currency can''t have an advance (loans are in the base currency)',
  format('select chk.advance(%L, 100, ''2026-12-01'')', chk.id('remote')), 'an advance needs a salary in the base currency');
select chk.err('a bill isn''t a salary', format('select chk.advance(%L, 100, ''2026-12-01'')', chk.id('gym')), 'salary not found');
select chk.err('what comes off each payday is above 0', format('select chk.advance(%L, 100, ''2026-12-01'', 0)', chk.id('acme')), 'check');

-- ───────── receiving the salary takes the advance off
select chk.err('taking off more than the salary is refused',
  format('select public.pay_recurring(%L, 20000, ''2026-12-05'', %L, null, 20000.01)', chk.id('acme'), chk.id('sbank')), 'more than the salary');
select chk.err('taking off more than the advances owe is refused',
  format('select public.pay_recurring(%L, 20000, ''2026-12-05'', %L, null, 5000.01)', chk.id('acme'), chk.id('sbank')), 'more than the advances owe');
select chk.err('taking off below zero is refused',
  format('select public.pay_recurring(%L, 20000, ''2026-12-05'', %L, null, -1)', chk.id('acme'), chk.id('sbank')), 'take off below zero');
select chk.err('a bill has nothing to take off', format('select public.pay_recurring(%L, 600, ''2026-12-01'', %L, null, 10)', chk.id('gym'), chk.id('sbank')),
  'only a salary has advances');
select chk.eq('so nothing was recorded and the salary''s date hasn''t moved',
  (select count(*) || '|' || (select next_due_date from public.recurring_items where id = chk.id('acme'))
   from public.transactions where source_id = chk.id('acme')), '0|2026-12-05');
select chk.err('an advance taken after the day received isn''t taken off',
  format('select public.pay_recurring(%L, 20000, ''2026-11-30'', %L, null, 1)', chk.id('acme'), chk.id('sbank')), 'more than the advances owe');

select chk.keep('t1', public.pay_recurring(chk.id('acme'), 20000, '2026-12-05', chk.id('sbank'), null, 5000));
select chk.eq('the salary counts once, in full, as income into its wallet',
  (select type || '|' || amount || '|' || (wallet_id = chk.id('sbank')) || '|' || status from public.transactions where id = chk.id('t1')),
  'income|20000.00|true|completed');
select chk.eq('the advance is paid back from the same wallet, on the same day, tied to the salary''s line',
  (select count(*) || '|' || sum(amount) || '|' || bool_and(wallet_id = chk.id('sbank')) || '|' || min(date) || '|' || bool_and(transaction_id = chk.id('t1'))
   from public.loan_payments where loan_id = chk.id('a1')), '1|5000.00|true|2026-12-05|true');
select chk.eq('nothing is left on it', chk.owed(chk.id('a1')), '0.00');
select chk.eq('and the salary moves on a month', (select next_due_date::text from public.recurring_items where id = chk.id('acme')), '2027-01-05');

delete from public.transactions where id = chk.id('t1');
select chk.eq('deleting the salary''s line gives the advance back', chk.owed(chk.id('a1')), '5000.00');
select chk.keep('t1', public.pay_recurring(chk.id('acme'), 20000, '2027-01-05', chk.id('sbank'), null, 5000));
select chk.eq('so the next payday takes it off again', chk.owed(chk.id('a1')), '0.00');

-- ───────── work lent 9000, 3000 off each payday; then part of a salary early (1000, all of it at the next one)
select chk.keep('a2', chk.advance(chk.id('acme'), 9000, '2027-01-10', 3000));
select chk.keep('a3', chk.advance(chk.id('acme'), 1000, '2027-01-20'));
select public.pay_recurring(chk.id('acme'), 20000, '2027-02-05', chk.id('sbank'), null, 4000);
select chk.eq('each advance gives its own share: 3000 of the loan, all 1000 of the early part',
  chk.owed(chk.id('a2')) || '|' || chk.owed(chk.id('a3')), '6000.00|0.00');
select public.pay_recurring(chk.id('acme'), 20000, '2027-03-05', chk.id('sbank'), null, 4000);
select chk.eq('more than the shares goes to the oldest still owing', chk.owed(chk.id('a2')), '2000.00');
select public.pay_recurring(chk.id('acme'), 20000, '2027-04-05', chk.id('sbank'));
select chk.eq('an older app that sends nothing takes nothing off', chk.owed(chk.id('a2')), '2000.00');

update public.loans set forgiven_on = '2027-04-10' where id = chk.id('a2');
select chk.err('a forgiven advance isn''t taken off',
  format('select public.pay_recurring(%L, 20000, ''2027-05-05'', %L, null, 1)', chk.id('acme'), chk.id('sbank')), 'more than the advances owe');
update public.loans set forgiven_on = null where id = chk.id('a2');

-- ───────── someone else
select set_config('request.jwt.claim.sub', 'efefefef-efef-4fef-8fef-efefefefefef', false);
select chk.err('an advance can''t name someone else''s salary',
  format('insert into public.loans (direction, person, amount, recurring_item_id) values (''borrowed'', ''x'', 1, %L)', chk.id('acme')), 'salary not found');
with l as (insert into public.loans (direction, person, amount) values ('borrowed', 'x', 100) returning id) select chk.keep('other', id) from l;
select chk.err('a repayment can''t name someone else''s salary line',
  format('insert into public.loan_payments (loan_id, amount, transaction_id) values (%L, 1, %L)', chk.id('other'), chk.id('t1')), 'transaction not found');

-- ───────── the salary deleted: the advance stays, still owed, just not tied to it
select set_config('request.jwt.claim.sub', 'dededede-dede-4ede-8ede-dededededede', false);
delete from public.recurring_items where id = chk.id('acme');
select chk.eq('deleting the salary keeps its advance, untied',
  (select (recurring_item_id is null) || '|' || chk.owed(id) from public.loans where id = chk.id('a2')), 'true|2000.00');
reset role;
