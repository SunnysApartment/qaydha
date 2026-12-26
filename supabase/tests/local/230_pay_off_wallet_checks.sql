-- A bill paid outside the wallets: "No wallet (paid another way)" or "Paid with a loan". It's spending, marked
-- off_wallet with no wallet, linked to money you borrowed (never a loan you gave, a salary advance or another user's).
-- Deleting the loan, or the demo clean-up, keeps or removes the payment without breaking. Users: W (owner), X (another),
-- Z (a demo account made 8 days ago).
reset role;
insert into auth.users (id, email) values ('e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1', 'ow@example.test'),
                                          ('e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', 'ow2@example.test');
insert into auth.users (id, email, is_anonymous) values ('e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3', null, true);
update auth.users set created_at = now() - interval '8 days' where id = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3';

select chk.fn('public.check_row_tx_loan()', false);
select chk.ok('the old six-argument pay_recurring is gone', to_regprocedure('public.pay_recurring(uuid,numeric,date,uuid,numeric,numeric)') is null);

set role authenticated;
-- X: a borrowed loan of their own
select set_config('request.jwt.claim.sub', 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', false);
with l as (insert into public.loans (direction, person, amount, date) values ('borrowed', 'Someone', 100, '2026-11-01') returning id)
select chk.keep('owx', id) from l;

-- W: a wallet, two work bills (one in USD), a salary, and loans of each kind
select set_config('request.jwt.claim.sub', 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1', false);
with w as (insert into public.wallets (name, kind, opening_balance, opening_date) values ('Bank', 'bank', 1000, '2026-10-01') returning id)
select chk.keep('owbank', id) from w;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('work', 'ChatGPT', 220, 'EGP', '2026-11-07', '2026-11-07') returning id) select chk.keep('owgpt', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('work', 'Hosting', 114, 'USD', '2026-11-16', '2026-11-16') returning id) select chk.keep('owhosting', id) from s;
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date)
  values ('income', 'work', 'Salary', 5000, 'EGP', '2026-11-05', '2026-11-05') returning id) select chk.keep('owsal', id) from s;
with l as (insert into public.loans (direction, person, amount, date) values ('borrowed', 'Karim', 6700, '2026-11-23') returning id)
select chk.keep('owfriend', id) from l;
with l as (insert into public.loans (direction, person, amount, date) values ('lent', 'Sara', 50, '2026-11-01') returning id)
select chk.keep('owlent', id) from l;
with l as (insert into public.loans (direction, person, amount, date, recurring_item_id) values ('borrowed', 'Work', 1000, '2026-11-01', chk.id('owsal')) returning id)
select chk.keep('owadv', id) from l;

-- ───────── No wallet (paid another way)
select chk.keep('owtx1', public.pay_recurring(chk.id('owgpt'), 220, '2026-11-23', p_off_wallet => true));
select chk.eq('No wallet: the payment is completed spending, off the wallets, with no wallet and no loan',
  (select type || '|' || status || '|' || off_wallet || '|' || coalesce(wallet_id::text, 'none') || '|' || coalesce(loan_id::text, 'none')
   from public.transactions where id = chk.id('owtx1')), 'expense|completed|true|none|none');
select chk.eq('No wallet: the bill moves to its next date',
  (select next_due_date::text from public.recurring_items where id = chk.id('owgpt')), '2026-12-07');

-- ───────── Paid with a loan (a bill in USD: no wallet amount, even if one is sent)
select chk.keep('owtx2', public.pay_recurring(chk.id('owhosting'), 114, '2026-11-23', p_wallet_amount => 5700, p_loan_id => chk.id('owfriend')));
select chk.eq('Paid with a loan: linked to the loan, off the wallets, no wallet amount',
  (select off_wallet || '|' || (loan_id = chk.id('owfriend')) || '|' || coalesce(wallet_amount::text, 'none')
   from public.transactions where id = chk.id('owtx2')), 'true|true|none');
select chk.eq('what the loan owes doesn''t change',
  (select (l.amount - coalesce((select sum(p.amount) from public.loan_payments p where p.loan_id = l.id), 0))::text
   from public.loans l where l.id = chk.id('owfriend')), '6700.00');

-- ───────── what is refused
select chk.err('a wallet and "no wallet" at once',
  format('select public.pay_recurring(%L, 220, %L, p_wallet_id => %L, p_off_wallet => true)', chk.id('owgpt'), '2026-12-07', chk.id('owbank')), 'no wallet');
select chk.err('a salary can''t be received outside the wallets',
  format('select public.pay_recurring(%L, 5000, %L, p_off_wallet => true)', chk.id('owsal'), '2026-11-05'), 'only a bill');
select chk.err('money you lent can''t pay a bill',
  format('select public.pay_recurring(%L, 220, %L, p_loan_id => %L)', chk.id('owgpt'), '2026-12-07', chk.id('owlent')), 'borrowed loan not found');
select chk.err('a salary advance can''t pay a bill',
  format('select public.pay_recurring(%L, 220, %L, p_loan_id => %L)', chk.id('owgpt'), '2026-12-07', chk.id('owadv')), 'borrowed loan not found');
select chk.err('another user''s loan can''t pay a bill',
  format('select public.pay_recurring(%L, 220, %L, p_loan_id => %L)', chk.id('owgpt'), '2026-12-07', chk.id('owx')), 'borrowed loan not found');
select chk.eq('a refused payment records nothing and leaves the bill where it was',
  (select (select count(*) from public.transactions where source_id = chk.id('owgpt')) || '|' || next_due_date
   from public.recurring_items where id = chk.id('owgpt')), '1|2026-12-07');
select chk.err('a direct write can''t link a payment to another user''s loan',
  format('update public.transactions set loan_id = %L where id = %L', chk.id('owx'), chk.id('owtx1')), 'borrowed loan not found');
select chk.err('a payment off the wallets can''t get a wallet',
  format('update public.transactions set wallet_id = %L where id = %L', chk.id('owbank'), chk.id('owtx1')), 'transactions_off_wallet_no_wallet');
select chk.err('a payment linked to a loan stays off the wallets',
  format('update public.transactions set off_wallet = false where id = %L', chk.id('owtx2')), 'transactions_loan_off_wallet');

-- ───────── a wallet payment is as before (the new parameters default)
select chk.keep('owtx3', public.pay_recurring(chk.id('owgpt'), 220, '2026-12-07', chk.id('owbank')));
select chk.eq('a wallet payment is as before',
  (select off_wallet || '|' || (wallet_id = chk.id('owbank')) || '|' || coalesce(loan_id::text, 'none') from public.transactions where id = chk.id('owtx3')),
  'false|true|none');

-- ───────── editing it (Transactions) keeps how it was paid
select public.save_transaction(jsonb_build_object('id', chk.id('owtx2'), 'type', 'expense', 'amount', 120, 'currency', 'USD',
  'date', '2026-11-23', 'status', 'completed'), 0);
select chk.eq('an edit keeps the payment off the wallets, with its loan',
  (select amount || '|' || off_wallet || '|' || (loan_id = chk.id('owfriend')) || '|' || coalesce(wallet_id::text, 'none')
   from public.transactions where id = chk.id('owtx2')), '120.00|true|true|none');

-- ───────── deleting the loan keeps its payments, as "No wallet"
delete from public.loans where id = chk.id('owfriend');
select chk.eq('deleting the loan keeps the payment, off the wallets, with no loan',
  (select off_wallet || '|' || coalesce(loan_id::text, 'none') from public.transactions where id = chk.id('owtx2')), 'true|none');
reset role;
select chk.eq('X''s loan is untouched', (select count(*)::text from public.loans where id = chk.id('owx')), '1');

-- ───────── the daily demo clean-up removes a demo account that paid a bill with a loan
set role authenticated;
select set_config('request.jwt.claim.sub', 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3', false);
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('work', 'VPS', 300, 'EGP', '2026-11-02', '2026-11-02') returning id) select chk.keep('owzbill', id) from s;
with l as (insert into public.loans (direction, person, amount, date) values ('borrowed', 'Friend', 300, '2026-11-02') returning id)
select chk.keep('owzloan', id) from l;
select public.pay_recurring(chk.id('owzbill'), 300, '2026-11-02', p_loan_id => chk.id('owzloan'));
reset role;
select chk.eq('the daily clean-up deletes the old demo account that paid a bill with a loan', (select public.demo_cleanup())::text, '1');
select chk.eq('nothing of it is left',
  ((select count(*) from auth.users where id = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3')
   + (select count(*) from public.transactions where user_id = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3')
   + (select count(*) from public.loans where user_id = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3'))::text, '0');
