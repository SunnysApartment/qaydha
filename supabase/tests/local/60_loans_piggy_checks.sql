-- Loans, repayments and piggy goals: rows stay their owner's, wallets and loans named on a row must be the caller's,
-- and a piggy goal is a wallet with a target. Runs after the other checks (user A has wallet w1).
reset role;
set role authenticated;

-- user B: a wallet and a loan of their own
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
with s as (insert into public.wallets (name, opening_balance) values ('B cash', 100) returning id) select chk.keep('lpwb', id) from s;
with s as (insert into public.loans (direction, person, amount, wallet_id) values ('lent', 'Mona', 50, chk.id('lpwb')) returning id)
  select chk.keep('lpb', id) from s;

-- user A
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
with s as (insert into public.loans (direction, person, amount, date, wallet_id) values ('lent', 'Ahmed', 1000, '2026-10-25', chk.id('w1')) returning id)
  select chk.keep('lpa', id) from s;
select chk.ok('a loan from your own wallet is saved', chk.id('lpa') is not null);
select chk.err('a loan from another user''s wallet is refused',
  format('insert into public.loans (direction, person, amount, wallet_id) values (''lent'', ''X'', 10, %L)', chk.id('lpwb')), 'wallet not found');
select chk.err('a loan of 0 is refused',
  'insert into public.loans (direction, person, amount) values (''lent'', ''X'', 0)', 'check');
select chk.err('a loan with a blank name is refused',
  'insert into public.loans (direction, person, amount) values (''lent'', ''  '', 10)', 'check');
select chk.err('a loan direction other than lent or borrowed is refused',
  'insert into public.loans (direction, person, amount) values (''gift'', ''X'', 10)', 'check');

with s as (insert into public.loan_payments (loan_id, amount, wallet_id) values (chk.id('lpa'), 300, chk.id('w1')) returning id)
  select chk.keep('lppa', id) from s;
select chk.ok('a repayment on your own loan is saved', chk.id('lppa') is not null);
select chk.err('a repayment on another user''s loan is refused',
  format('insert into public.loan_payments (loan_id, amount) values (%L, 10)', chk.id('lpb')), 'loan not found');
select chk.err('a repayment into another user''s wallet is refused',
  format('insert into public.loan_payments (loan_id, amount, wallet_id) values (%L, 10, %L)', chk.id('lpa'), chk.id('lpwb')), 'wallet not found');
select chk.err('moving a repayment onto another user''s loan is refused',
  format('update public.loan_payments set loan_id = %L where id = %L', chk.id('lpb'), chk.id('lppa')), 'loan not found');
select chk.err('a repayment of 0 is refused',
  format('insert into public.loan_payments (loan_id, amount) values (%L, 0)', chk.id('lpa')), 'check');

select chk.eq('you see only your own loans', (select count(*)::text from public.loans where id = chk.id('lpb')), '0');
-- tried as A; the checks after reset role show B's loan unchanged and still there
update public.loans set amount = 1 where id = chk.id('lpb');
delete from public.loans where id = chk.id('lpb');

-- wallets used by nothing but a loan / a repayment, so only the loans foreign keys can refuse the delete
with s as (insert into public.wallets (name) values ('Only a loan') returning id) select chk.keep('lpwl', id) from s;
with s as (insert into public.wallets (name) values ('Only a repayment') returning id) select chk.keep('lpwp', id) from s;
with s as (insert into public.loans (direction, person, amount, wallet_id) values ('borrowed', 'Sara', 80, chk.id('lpwl')) returning id)
  select chk.keep('lpl2', id) from s;
insert into public.loan_payments (loan_id, amount, wallet_id) values (chk.id('lpl2'), 20, chk.id('lpwp'));
select chk.err('a wallet only a loan uses can''t be deleted',
  format('delete from public.wallets where id = %L', chk.id('lpwl')), 'foreign key');
select chk.err('a wallet only a repayment uses can''t be deleted',
  format('delete from public.wallets where id = %L', chk.id('lpwp')), 'foreign key');
delete from public.loans where id = chk.id('lpa');
select chk.eq('deleting a loan deletes its repayments', (select count(*)::text from public.loan_payments where id = chk.id('lppa')), '0');

-- piggy goals
with s as (insert into public.wallets (name, kind, target_amount, target_date) values ('New phone', 'piggy', 5000, '2027-01-15') returning id)
  select chk.keep('lpg', id) from s;
select chk.ok('a piggy goal with a target is saved', chk.id('lpg') is not null);
select chk.err('a normal wallet can''t have a target',
  'insert into public.wallets (name, kind, target_amount) values (''Cash 2'', ''cash'', 100)', 'check');
select chk.err('a target of 0 is refused',
  'insert into public.wallets (name, kind, target_amount) values (''Goal 0'', ''piggy'', 0)', 'check');
reset role;

-- user B's rows are still there
select chk.eq('another user can''t change or delete your loan', (select amount::text from public.loans where id = chk.id('lpb')), '50.00');
select chk.eq('anon has no right on loans or loan_payments',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in ('loans', 'loan_payments')
     and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'))), '0');
select chk.eq('check_loan_owned is not executable by anon', has_function_privilege('anon', 'public.check_loan_owned(uuid)', 'EXECUTE')::text, 'false');
