-- Wallets checks: wallets, transfers, fees, the wallet on every completed payment. Needs 05_helpers.sql first.

-- ───────── 1. as the owner: signatures, grants, triggers, indexes
-- the wallet_amount migration added each one's last parameter (the pounds a line in another currency took); salary_advance
-- added pay_recurring's next (what comes off a salary's advances)
select chk.fn('public.pay_recurring(uuid,numeric,date,uuid,numeric,numeric,boolean,uuid,numeric)');  -- seven_changes added the fee
select chk.fn('public.receive_transaction(uuid,numeric,date,uuid,numeric,numeric)');
select chk.fn('public.purchase_shopping_item(uuid,numeric,date,boolean,uuid)');
select chk.fn('public.purchase_pharmacy_item(uuid,numeric,date,boolean,uuid)');
select chk.fn('public.save_transfer(uuid,uuid,uuid,numeric,numeric,date,text)');
select chk.fn('public.save_transaction(jsonb,numeric)');
select chk.fn('public.check_wallet_owned(uuid)');
select chk.fn('public.delete_fee_rows()', false);
select chk.fn('public.check_row_wallets()', false);

do $$
declare s text;
begin
  foreach s in array array[
    'public.pay_recurring(uuid,numeric,date)',
    'public.receive_transaction(uuid,numeric,date)',
    'public.pay_recurring(uuid,numeric,date,uuid)',
    'public.receive_transaction(uuid,numeric,date,uuid)',
    'public.purchase_shopping_item(uuid,numeric,date,boolean)',
    'public.purchase_pharmacy_item(uuid,numeric,date,boolean)'
  ] loop
    if to_regprocedure(s) is null then raise notice 'PASS: old signature dropped %', s;
    else raise notice 'FAIL: old signature still exists %', s; end if;
  end loop;
end $$;

do $$
declare n text; c int;
begin
  foreach n in array array['pay_recurring','receive_transaction','purchase_shopping_item','purchase_pharmacy_item','save_transfer','save_transaction'] loop
    select count(*) into c from pg_proc where proname = n and pronamespace = 'public'::regnamespace;
    if c = 1 then raise notice 'PASS: one overload of %', n; else raise notice 'FAIL: % has % overloads', n, c; end if;
  end loop;
end $$;

select chk.ok('trigger transfers_delete_fee on transfers',
  exists (select 1 from pg_trigger where tgname = 'transfers_delete_fee' and tgrelid = 'public.transfers'::regclass));
select chk.ok('trigger transactions_delete_fee on transactions',
  exists (select 1 from pg_trigger where tgname = 'transactions_delete_fee' and tgrelid = 'public.transactions'::regclass));
select chk.ok('unique index: one fee row per source', exists (select 1 from pg_indexes where indexname = 'transactions_one_fee_per_source'));
select chk.eq('source_type check allows fee', (select count(*)::text from pg_constraint
  where conname = 'transactions_source_type_check' and pg_get_constraintdef(oid) like '%''fee''%'), '1');
select chk.eq('RLS enabled on wallets, transfers',
  (select count(*)::text from pg_class where relname in ('wallets','transfers') and relrowsecurity), '2');
select chk.eq('owner policy on wallets, transfers',
  (select count(*)::text from pg_policies where tablename in ('wallets','transfers') and policyname = 'owner access'), '2');
select chk.eq('handle_new_user not callable by authenticated',
  has_function_privilege('authenticated', 'public.handle_new_user()', 'execute')::text, 'false');

-- ───────── 2. users; the legacy user's data survived and the Fees category was back-filled
insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'b@example.test');

select chk.eq('legacy user: exactly one Fees category', (select count(*)::text from public.categories
  where user_id = '33333333-3333-4333-8333-333333333333' and name = 'Fees'), '1');
select chk.eq('legacy user: 20 default categories', (select count(*)::text from public.categories
  where user_id = '33333333-3333-4333-8333-333333333333'), '20');
select chk.eq('new user: 20 default categories, one of them Fees', (select count(*)::text from public.categories
  where user_id = '11111111-1111-4111-8111-111111111111'), '20');
select chk.eq('new user: exactly one Fees category', (select count(*)::text from public.categories
  where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Fees' and type = 'expense'), '1');
select chk.eq('legacy transaction kept, wallet null', (select count(*)::text from public.transactions
  where user_id = '33333333-3333-4333-8333-333333333333' and description = 'Legacy bread' and wallet_id is null), '1');

-- ───────── 3. user A: wallets, expense with fee, income, fee lifecycle
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

with w as (insert into public.wallets (name, kind, opening_balance, opening_date)
           values ('InstaPay', 'bank', 1000, '2026-10-01') returning id)
select chk.keep('w1', id) from w;
with w as (insert into public.wallets (name, kind, opening_balance, opening_date)
           values ('Cash at home', 'cash', 500, '2026-10-01') returning id)
select chk.keep('w2', id) from w;
with w as (insert into public.wallets (name, kind, opening_balance, opening_date)
           values ('Telda', 'wallet', 0, '2026-10-01') returning id)
select chk.keep('w3', id) from w;
with w as (insert into public.wallets (name, kind) values ('Old card', 'card') returning id)
select chk.keep('w4', id) from w;

select chk.eq('A sees its 4 wallets', (select count(*)::text from public.wallets), '4');
select chk.err('wallet name must not be blank', $q$insert into public.wallets (name) values ('  ')$q$, 'wallets_name_check');

-- expense with a fee: one line whose amount includes the fee (kept in `fee`); change the fee, remove it
select chk.keep('tx1', save_transaction(chk.tx('expense', 100, chk.id('w1'), 'Groceries'), 5));
select chk.eq('an expense with a fee is one line: amount 105 of which fee 5', (select amount || '|' || fee from public.transactions where id = chk.id('tx1')), '105.00|5.00');
select chk.eq('an expense''s fee makes no line of its own', chk.fee_row(chk.id('tx1')), 'none');
select chk.keep('tx1', save_transaction(chk.tx('expense', 120, chk.id('w1'), 'Groceries', chk.id('tx1')), 7));
select chk.eq('editing the expense and its fee (120 + 7)', (select amount || '|' || fee from public.transactions where id = chk.id('tx1')), '127.00|7.00');
select chk.keep('tx1', save_transaction(chk.tx('expense', 120, chk.id('w1'), 'Groceries', chk.id('tx1')), 0));
select chk.eq('fee 0 leaves just the expense', (select amount || '|' || fee from public.transactions where id = chk.id('tx1')), '120.00|0.00');

-- an expense moved to another currency keeps its fee in the same line
select chk.keep('tx12', save_transaction(chk.tx('expense', 100, chk.id('w1'), 'Abroad'), 5));
select save_transaction(chk.tx('expense', 100, chk.id('w1'), 'Abroad', chk.id('tx12')) || '{"currency": "USD"}', 5);
select chk.eq('editing an expense''s currency keeps its fee in the same line',
  (select currency || '|' || amount || '|' || fee from public.transactions where id = chk.id('tx12')), 'USD|105.00|5.00');

select chk.err('income with a fee refused', $q$select save_transaction(chk.tx('income', 500, chk.id('w2'), 'Gift'), 3)$q$, 'only an expense can have a fee');
select chk.err('negative fee refused', $q$select save_transaction(chk.tx('expense', 10, chk.id('w1'), 'X'), -1)$q$, 'fee can''t be negative');
select chk.err('type must be income or expense', $q$select save_transaction(chk.tx('transfer', 10, chk.id('w1'), 'X'), 0)$q$, 'type must be income or expense');

-- income into a wallet, no fee
select chk.keep('inc1', save_transaction(chk.tx('income', 500, chk.id('w2'), 'Salary part', null, null, 'completed', '2026-10-15'), 0));
select chk.eq('income saved with its wallet and no fee row',
  (select (wallet_id = chk.id('w2'))::text || '|' || type from public.transactions where id = chk.id('inc1')) || '|' || chk.fee_row(chk.id('inc1')),
  'true|income|none');

-- a fee on a planned expense is inside it; paying the expense pays the fee with it
select chk.keep('tx4', save_transaction(chk.tx('expense', 90, chk.id('w1'), 'Shoes', null, null, 'planned'), 2));
select chk.eq('planned expense: its fee is inside it', (select amount || '|' || fee from public.transactions where id = chk.id('tx4')) || '|' || chk.fee_row(chk.id('tx4')), '92.00|2.00|none');
select receive_transaction(chk.id('tx4'), 92, date '2026-10-22', chk.id('w3'));
select chk.eq('receive_transaction completes the expense into its wallet', (select status || '|' || (wallet_id = chk.id('w3'))::text from public.transactions where id = chk.id('tx4')), 'completed|true');
select chk.eq('receive_transaction keeps the fee inside the paid amount', (select amount || '|' || fee from public.transactions where id = chk.id('tx4')), '92.00|2.00');

-- expense for deletion tests, with a fee row written directly (as the transfer form's fee rows are)
select chk.keep('tx2', save_transaction(chk.tx('expense', 60, chk.id('w1'), 'Taxi'), 0));
insert into public.transactions (type, amount, currency, source_type, source_id, date, description, status)
  select 'expense', 4, 'EGP', 'fee', chk.id('tx2'), date '2026-10-20', 'Fee: Taxi', 'completed';
select chk.err('one fee row per source: a second fee row is refused',
  $q$insert into public.transactions (type, amount, currency, source_type, source_id, date, description, status)
     select 'expense', 1, 'EGP', 'fee', chk.id('tx2'), date '2026-10-20', 'dup', 'completed'$q$,
  'transactions_one_fee_per_source');

select chk.keep('tx13', save_transaction(chk.tx('expense', 25, chk.id('w1'), 'Lunch'), 0));

-- editing an instalment through the form keeps where it came from
with g as (insert into public.transactions (type, amount, currency, date, description, source_type, source_id, status)
           values ('expense', 100, 'EGP', date '2026-11-01', 'Gam3ya payment', 'gam3ya', chk.keep('g1', gen_random_uuid()), 'planned')
           returning id)
select chk.keep('gtx', id) from g;
select save_transaction(chk.tx('expense', 120, null, 'Gam3ya payment', chk.id('gtx'), null, 'planned', '2026-11-01'), 0);
select chk.eq('save_transaction update keeps source_type and source_id',
  (select source_type || '|' || (source_id = chk.id('g1'))::text || '|' || amount from public.transactions where id = chk.id('gtx')),
  'gam3ya|true|120.00');

-- ───────── 4. user B: its own wallet and expense
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);

with w as (insert into public.wallets (name, kind) values ('B bank', 'bank') returning id)
select chk.keep('wb', id) from w;
select chk.eq('B sees only its own wallet', (select count(*)::text from public.wallets), '1');
select chk.keep('tb', save_transaction(chk.tx('expense', 70, chk.id('wb'), 'B thing'), 1));
insert into public.transactions (type, amount, currency, source_type, source_id, date, description, status)
values ('expense', 1, 'EGP', 'fee', chk.id('tx13'), date '2026-10-20', 'planted', 'completed');
select chk.eq('B''s expense holds its own fee, in B''s wallet',
  (select amount || '|' || fee || '|' || (wallet_id = chk.id('wb'))::text from public.transactions where id = chk.id('tb')), '71.00|1.00|true');

-- ───────── 5. user A again: refusals across users, transfers, deletions, completion functions
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

select chk.eq('A cannot see B''s wallet', (select count(*)::text from public.wallets where id = chk.id('wb')), '0');

select chk.err('transfer to a wallet of user B refused',
  $q$select save_transfer(null, chk.id('w1'), chk.id('wb'), 10, 0, date '2026-10-21', null)$q$, 'wallet not found');
select chk.err('save_transaction refuses a wallet of user B',
  $q$select save_transaction(chk.tx('expense', 10, chk.id('wb'), 'X'), 0)$q$, 'wallet not found');

-- writes that skip the functions: RLS checks user_id only and foreign keys ignore RLS
select chk.err('direct insert with another user''s wallet_id is refused',
  $q$insert into public.transactions (type, amount, currency, date, description, status, wallet_id)
     values ('expense', 5, 'EGP', date '2026-10-20', 'sneaky', 'completed', chk.id('wb'))$q$, 'wallet not found');
select chk.err('direct update to another user''s wallet_id is refused',
  $q$update public.transactions set wallet_id = chk.id('wb') where id = chk.id('inc1')$q$, 'wallet not found');
select chk.err('direct transfer insert with another user''s wallet is refused',
  $q$insert into public.transfers (from_wallet_id, to_wallet_id, amount) values (chk.id('w1'), chk.id('wb'), 5)$q$, 'wallet not found');

-- transfers with and without a fee
select chk.keep('t1', save_transfer(null, chk.id('w1'), chk.id('w2'), 100, 3, date '2026-10-21', 'to cash'));
select chk.eq('transfer with fee: fee row from the From wallet',
  chk.fee_row(chk.id('t1')), 'expense|3.00|Fees|' || chk.id('w1')::text || '|2026-10-21|Fee: to cash|completed|-');
select chk.keep('t1', save_transfer(chk.id('t1'), chk.id('w1'), chk.id('w2'), 150, 0, date '2026-10-21', 'to cash'));
select chk.eq('transfer changed to fee 0: fee row removed', chk.fee_row(chk.id('t1')), 'none');
select chk.eq('transfer amount changed to 150', (select amount::text from public.transfers where id = chk.id('t1')), '150.00');
select chk.keep('t1', save_transfer(chk.id('t1'), chk.id('w1'), chk.id('w2'), 150, 4, date '2026-10-21', 'to cash'));
select chk.eq('transfer fee added back (4)', chk.fee_row(chk.id('t1')), 'expense|4.00|Fees|' || chk.id('w1')::text || '|2026-10-21|Fee: to cash|completed|-');
select chk.keep('t2', save_transfer(null, chk.id('w2'), chk.id('w3'), 40, null, date '2026-10-22', null));
select chk.eq('transfer without fee: no fee row', chk.fee_row(chk.id('t2')), 'none');
select chk.eq('transfers listed for A', (select count(*)::text from public.transfers), '2');
select chk.err('direct transfer update to another user''s wallet is refused',
  $q$update public.transfers set from_wallet_id = chk.id('wb') where id = chk.id('t2')$q$, 'wallet not found');
select chk.err('transfer from a wallet to itself refused', $q$select save_transfer(null, chk.id('w1'), chk.id('w1'), 10, 0, date '2026-10-21', null)$q$, 'choose two different wallets');
select chk.err('transfer amount must be above zero', $q$select save_transfer(null, chk.id('w1'), chk.id('w2'), 0, 0, date '2026-10-21', null)$q$, 'transfers_amount_check');
select chk.err('negative transfer fee refused', $q$select save_transfer(null, chk.id('w1'), chk.id('w2'), 10, -2, date '2026-10-21', null)$q$, 'fee can''t be negative');

-- deletions remove fee rows
delete from public.transfers where id = chk.id('t1');
select chk.eq('deleting a transfer removes its fee row', (select count(*)::text from public.transactions where source_type = 'fee' and source_id = chk.id('t1')), '0');
delete from public.transactions where id = chk.id('tx2');
select chk.eq('deleting an expense removes its fee row', (select count(*)::text from public.transactions where source_type = 'fee' and source_id = chk.id('tx2')), '0');

-- wallets: a used wallet can't be deleted, an unused one can
select chk.err('delete a used wallet refused', $q$delete from public.wallets where id = chk.id('w1')$q$, 'violates foreign key constraint');
delete from public.wallets where id = chk.id('w4');
select chk.eq('unused wallet deleted', (select count(*)::text from public.wallets), '3');
update public.wallets set archived = true where id = chk.id('w3');
select chk.eq('archive a wallet', (select archived::text from public.wallets where id = chk.id('w3')), 'true');

-- completion functions: a recurring bill paid from a wallet
with r as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date, frequency)
  values ('School', 300, 'EGP', date '2026-01-15', date '2026-10-15', 'monthly') returning id) select chk.keep('r1', id) from r;
select chk.keep('ptx1', pay_recurring(chk.id('r1'), 300, date '2026-10-16', chk.id('w1')));
select chk.eq('pay_recurring sets wallet',
  (select (wallet_id = chk.id('w1'))::text || '|' || source_type || '|' || status
   from public.transactions where id = chk.id('ptx1')), 'true|recurring|completed');
select chk.eq('pay_recurring moves the due date a month on', (select next_due_date::text from public.recurring_items where id = chk.id('r1')), '2026-11-15');
select chk.keep('ptx2', pay_recurring(chk.id('r1'), 300, date '2026-11-16'));
select chk.eq('old three-argument pay_recurring still works (wallet null)',
  (select (wallet_id is null)::text from public.transactions where id = chk.id('ptx2')), 'true');

-- shopping: an item bought from a wallet; an old four-argument call
with s as (insert into public.shopping_items (name) values ('Coat') returning id) select chk.keep('sh1', id) from s;
select chk.keep('stx1', purchase_shopping_item(chk.id('sh1'), 250, date '2026-10-17', true, chk.id('w2')));
select chk.eq('purchase_shopping_item sets wallet',
  (select (wallet_id = chk.id('w2'))::text || '|' || source_type || '|' || status
   from public.transactions where id = chk.id('stx1')), 'true|shopping|completed');
select chk.eq('shopping item marked bought', (select purchased::text from public.shopping_items where id = chk.id('sh1')), 'true');
with s as (insert into public.shopping_items (name) values ('Milk') returning id) select chk.keep('sh2', id) from s;
select chk.keep('stx2', purchase_shopping_item(chk.id('sh2'), 30, date '2026-10-17', true));
select chk.eq('old four-argument purchase_shopping_item still works (wallet null)',
  (select (wallet_id is null)::text from public.transactions where id = chk.id('stx2')), 'true');

-- pharmacy: wallet only
with p as (insert into public.pharmacy_items (name) values ('Vitamins') returning id) select chk.keep('ph1', id) from p;
select chk.keep('phtx1', purchase_pharmacy_item(chk.id('ph1'), 80, date '2026-10-18', true, chk.id('w3')));
select chk.eq('purchase_pharmacy_item sets wallet', (select (wallet_id = chk.id('w3'))::text || '|' || source_type from public.transactions where id = chk.id('phtx1')), 'true|pharmacy');

-- receive_transaction: old three-argument call keeps a wallet already set; a new one sets it
select chk.keep('tx5', save_transaction(chk.tx('income', 1000, null, 'Salary due', null, null, 'planned'), 0));
select receive_transaction(chk.id('tx5'), 1000, date '2026-10-23');
select chk.eq('old three-argument receive_transaction works', (select status || '|' || (wallet_id is null)::text from public.transactions where id = chk.id('tx5')), 'completed|true');
select chk.keep('tx6', save_transaction(chk.tx('income', 200, chk.id('w2'), 'Refund', null, null, 'planned'), 0));
select receive_transaction(chk.id('tx6'), 200, date '2026-10-23');
select chk.eq('receive without a wallet keeps the wallet already on the row', (select (wallet_id = chk.id('w2'))::text from public.transactions where id = chk.id('tx6')), 'true');

-- refusals with a wallet of user B, in each completion function
select chk.keep('tx8', save_transaction(chk.tx('income', 10, null, 'Pending check', null, null, 'planned'), 0));
select chk.err('receive_transaction refuses a wallet of user B',
  $q$select receive_transaction(chk.id('tx8'), 10, date '2026-10-23', chk.id('wb'))$q$, 'wallet not found');
select chk.err('pay_recurring refuses a wallet of user B',
  $q$select pay_recurring(chk.id('r1'), 300, date '2026-12-16', chk.id('wb'))$q$, 'wallet not found');
insert into public.shopping_items (name) values ('Socks');
select chk.err('purchase_shopping_item refuses a wallet of user B',
  $q$select purchase_shopping_item((select id from public.shopping_items where name = 'Socks'), 5, date '2026-10-23', true, chk.id('wb'))$q$, 'wallet not found');
insert into public.pharmacy_items (name) values ('Cream');
select chk.err('purchase_pharmacy_item refuses a wallet of user B',
  $q$select purchase_pharmacy_item((select id from public.pharmacy_items where name = 'Cream'), 5, date '2026-10-23', true, chk.id('wb'))$q$, 'wallet not found');

-- another user's row with the same source id doesn't block this user's fee
select chk.keep('tx13', save_transaction(chk.tx('expense', 25, chk.id('w1'), 'Lunch', chk.id('tx13')), 3));
select chk.eq('another user''s fee row on my expense id doesn''t block my fee',
  (select amount || '|' || fee from public.transactions where id = chk.id('tx13')), '28.00|3.00');

-- a transfer fee is in the base currency (transfers are base-currency amounts)
update public.settings set base_currency = 'SAR';
select chk.keep('t3', save_transfer(null, chk.id('w1'), chk.id('w2'), 10, 2, date '2026-10-22', 'sar fee'));
select chk.eq('transfer fee is in the base currency', (select currency from public.transactions where source_type = 'fee' and source_id = chk.id('t3')), 'SAR');
select chk.keep('t3', save_transfer(chk.id('t3'), chk.id('w1'), chk.id('w2'), 10, 3, date '2026-10-22', 'sar fee'));
select chk.eq('changed transfer fee keeps the base currency', (select currency || '|' || amount from public.transactions where source_type = 'fee' and source_id = chk.id('t3')), 'SAR|3.00');
update public.settings set base_currency = 'EGP';
delete from public.transfers where id = chk.id('t3');

-- ───────── 6. as the owner again: final integrity
reset role;
select chk.eq('no orphan fee rows', (select count(*)::text from public.transactions f where f.source_type = 'fee'
  and not exists (select 1 from public.transactions p where p.id = f.source_id)
  and not exists (select 1 from public.transfers t where t.id = f.source_id)), '0');
select chk.eq('fee rows are expenses only', (select count(*)::text from public.transactions where source_type = 'fee' and type <> 'expense'), '0');

-- one statement removing a payment together with its fee row (a bulk delete) must not trip over the fee trigger
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select chk.keep('tx11', save_transaction(chk.tx('expense', 30, chk.id('w1'), 'Bulk'), 2));
do $$ begin
  delete from public.transactions where id = chk.id('tx11') or (source_type = 'fee' and source_id = chk.id('tx11'));
  raise notice 'PASS: one statement deletes an expense and its fee row';
exception when others then raise notice 'FAIL: one statement deletes an expense and its fee row (%)', sqlerrm;
end $$;
reset role;

-- removing an account takes all its money rows, fees included
insert into auth.users (id, email) values ('44444444-4444-4444-8444-444444444444', 'c@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);
with w as (insert into public.wallets (name) values ('C cash') returning id) select chk.keep('wc1', id) from w;
with w as (insert into public.wallets (name) values ('C bank') returning id) select chk.keep('wc2', id) from w;
select save_transaction(chk.tx('expense', 20, chk.id('wc1'), 'C thing'), 1);
select save_transfer(null, chk.id('wc1'), chk.id('wc2'), 10, 1, date '2026-10-21', 'C move');
reset role;
do $$ begin
  delete from auth.users where id = '44444444-4444-4444-8444-444444444444';
  raise notice 'PASS: deleting an account with fee rows removes it';
exception when others then raise notice 'FAIL: deleting an account with fee rows removes it (%)', sqlerrm;
end $$;
select chk.eq('nothing of the removed account is left',
  (select (select count(*) from public.transactions where user_id = '44444444-4444-4444-8444-444444444444')
        + (select count(*) from public.transfers where user_id = '44444444-4444-4444-8444-444444444444')
        + (select count(*) from public.wallets where user_id = '44444444-4444-4444-8444-444444444444'))::text, '0');

-- ───────── 7. anon: no access to money
set role anon;
-- refused by the grants (migration 19) before RLS is even reached
select chk.err('anon cannot read transactions', $q$select count(*) from public.transactions$q$, 'permission denied');
select chk.err('anon cannot add a wallet', $q$insert into public.wallets (name) values ('anon wallet')$q$, 'permission denied');
reset role;
