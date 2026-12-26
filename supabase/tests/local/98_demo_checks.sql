-- Try the demo: fill_demo() for anonymous accounts only, the sample data, Reset demo, and the daily demo_cleanup().
-- Runs last. Users: D = 7777… (anonymous, made now), O = 8888… (anonymous, made 8 days ago), N = 9999… (signed in,
-- made 30 days ago). B = 2222… is signed in and must not change by any demo.
reset role;

-- ───────── helpers
create function chk.sign_in(uid uuid, anon boolean) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid::text, false);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'is_anonymous', anon)::text, false);
end $$;
grant execute on function chk.sign_in(uuid, boolean) to public;

-- row counts of the caller's own rows (RLS limits them to the caller)
create function chk.snap() returns text language sql stable as $$
  select concat_ws(' ',
    'wallets', (select count(*) from public.wallets), 'transactions', (select count(*) from public.transactions),
    'transfers', (select count(*) from public.transfers), 'loans', (select count(*) from public.loans),
    'loan_payments', (select count(*) from public.loan_payments), 'recurring', (select count(*) from public.recurring_items),
    'tasks', (select count(*) from public.tasks), 'shopping', (select count(*) from public.shopping_items),
    'notes', (select count(*) from public.notes), 'people', (select count(*) from public.people),
    'projects', (select count(*) from public.projects), 'clients', (select count(*) from public.clients),
    'categories', (select count(*) from public.categories), 'settings', (select count(*) from public.settings),
    'installments', (select count(*) from public.installments))
$$;
grant execute on function chk.snap() to public;

-- a digest of user B's rows (run as the superuser, so RLS doesn't hide anything)
create function chk.b_digest() returns text language sql stable as $$
  select md5(
    (select coalesce(string_agg(x::text, '|' order by x::text), '') from public.transactions x where x.user_id = '22222222-2222-4222-8222-222222222222')
    || (select coalesce(string_agg(x::text, '|' order by x::text), '') from public.wallets x where x.user_id = '22222222-2222-4222-8222-222222222222')
    || (select coalesce(string_agg(x::text, '|' order by x::text), '') from public.loans x where x.user_id = '22222222-2222-4222-8222-222222222222')
    || (select coalesce(string_agg(x::text, '|' order by x::text), '') from public.profiles x where x.user_id = '22222222-2222-4222-8222-222222222222'))
$$;

-- every row a user owns, in every user table (the superuser's count)
create function chk.rows_of(uid uuid) returns bigint language sql stable as $$
  select (select count(*) from public.wallets where user_id = uid) + (select count(*) from public.transactions where user_id = uid)
       + (select count(*) from public.transfers where user_id = uid) + (select count(*) from public.loans where user_id = uid)
       + (select count(*) from public.loan_payments where user_id = uid) + (select count(*) from public.recurring_items where user_id = uid)
       + (select count(*) from public.tasks where user_id = uid) + (select count(*) from public.projects where user_id = uid)
       + (select count(*) from public.clients where user_id = uid) + (select count(*) from public.shopping_items where user_id = uid)
       + (select count(*) from public.notes where user_id = uid) + (select count(*) from public.people where user_id = uid)
       + (select count(*) from public.categories where user_id = uid) + (select count(*) from public.settings where user_id = uid)
       + (select count(*) from public.profiles where user_id = uid) + (select count(*) from public.installments where user_id = uid)
$$;

-- ───────── three accounts: a demo made now, an old demo, and an old signed-in account with a wallet
insert into auth.users (id, email, is_anonymous) values
  ('77777777-7777-4777-8777-777777777777', null, true),
  ('88888888-8888-4888-8888-888888888888', null, true),
  ('99999999-9999-4999-8999-999999999999', 'old@example.test', false);
update auth.users set created_at = now() - interval '8 days' where id = '88888888-8888-4888-8888-888888888888';
update auth.users set created_at = now() - interval '30 days' where id = '99999999-9999-4999-8999-999999999999';
insert into public.wallets (user_id, name) values ('99999999-9999-4999-8999-999999999999', 'Old cash');

-- ───────── only an anonymous account can fill the demo
select set_config('chk.b_before', chk.b_digest(), false);
select chk.sign_in('22222222-2222-4222-8222-222222222222', false);
set role authenticated;
select set_config('chk.snap_b', chk.snap(), false);
select chk.err('a signed-in account (not anonymous) can''t fill the demo', 'select public.fill_demo()', 'demo only');
select set_config('request.jwt.claims', '{"sub": "22222222-2222-4222-8222-222222222222"}', false);
select chk.err('a sign-in with no anonymous claim can''t fill the demo', 'select public.fill_demo()', 'demo only');
select chk.eq('a refused fill changes none of the signed-in account''s rows', chk.snap(), current_setting('chk.snap_b'));
reset role;

-- ───────── an anonymous account gets the sample data
select chk.sign_in('77777777-7777-4777-8777-777777777777', true);
set role authenticated;
select public.fill_demo();
select chk.eq('the demo has four wallets: cash, bank card, mobile wallet and a piggy goal',
  (select string_agg(name || ':' || kind, ', ' order by name) from public.wallets),
  'Bank card:card, Cash:cash, Summer trip:piggy, Vodafone Cash:wallet');
select chk.eq('the piggy goal has a target and a date',
  (select target_amount::text || '|' || (target_date > current_date)::text from public.wallets where kind = 'piggy'), '15000.00|true');
-- with the car (110_car_fuel migration): 4 fill-ups add 4 fuel and 4 tips lines
-- and car stage 2 (car_costs migration): two car costs; installments: the phone's down payment and two payments
select chk.eq('36 completed expenses (two recurring bills, eight from fill-ups, two car costs, six home bills, three for the phone)',
  (select count(*)::text from public.transactions where type = 'expense' and status = 'completed'), '36');
select chk.eq('3 completed incomes (two salaries and a freelance payment)',
  (select count(*)::text from public.transactions where type = 'income' and status = 'completed'), '3');
-- the salary to come is a recurring salary in two parts (recurring_income migration), not a planned line
select chk.eq('ahead: one unpaid home bill (and the installments'' payments)',
  (select string_agg(type || ':' || status, ',' order by type) from public.transactions
   where status in ('planned', 'pending') and source_type <> 'installment_payment'),
  'expense:planned');
select chk.eq('the demo has two installments', (select count(*) from public.installments)::text, '2');
select chk.eq('the demo phone is partly paid: 2 of 12, 10 to go',
  (select count(*) filter (where status = 'completed') || '/' || count(*) filter (where status = 'planned')
   from public.transactions t join public.installments i on i.id = t.source_id
   where t.source_type = 'installment_payment' and i.name = 'Samsung A55'), '2/10');
select chk.eq('the demo car loan: 10 paid before, 26 to go, none paid here, its loan money in no wallet',
  (select count(*) || '|' || bool_and(t.status = 'planned') || '|' || (i.loan_wallet_id is null)
   from public.transactions t join public.installments i on i.id = t.source_id
   where t.source_type = 'installment_payment' and i.name = 'Car loan' group by i.loan_wallet_id), '26|true|true');
select chk.eq('no payment or transfer is dated before its wallet opened',
  (select count(*) from public.transactions t join public.wallets w on w.id = t.wallet_id where t.date < w.opening_date)::text
  || '/' || (select count(*) from public.transfers y join public.wallets w on w.id = y.from_wallet_id where y.date < w.opening_date)::text, '0/0');
select chk.eq('the wallets end with positive balances (pending and planned rows not counted)',
  (select string_agg(w.name || ' ' || (
     w.opening_balance
     + coalesce((select sum(case when x.type = 'income' then x.amount else -x.amount end) from public.transactions x
                 where x.wallet_id = w.id and x.status = 'completed'), 0)
     + coalesce((select sum(y.amount) from public.transfers y where y.to_wallet_id = w.id), 0)
     - coalesce((select sum(y.amount) from public.transfers y where y.from_wallet_id = w.id), 0)
     + coalesce((select sum(case when l.direction = 'borrowed' then l.amount else -l.amount end) from public.loans l
                 where l.wallet_id = w.id), 0)
     + coalesce((select sum(case when l.direction = 'lent' then p.amount else -p.amount end) from public.loan_payments p
                 join public.loans l on l.id = p.loan_id where p.wallet_id = w.id), 0)
   )::text, ', ' order by w.name) from public.wallets w where w.kind <> 'piggy'),
  'Bank card 28379.75, Cash 2894.00, Vodafone Cash 3695.00');
select chk.eq('4 transfers, and 5000 put into the goal by them',
  (select count(*)::text from public.transfers) || '|'
  || (select sum(t.amount)::text from public.transfers t join public.wallets w on w.id = t.to_wallet_id where w.kind = 'piggy'), '4|5000.00');
select chk.eq('loans: one lent to Ahmed, one borrowed from Sara, one repayment of 500',
  (select string_agg(l.direction || ':' || l.person || ':' || l.amount::text, ',' order by l.direction) from public.loans l)
  || ' | ' || (select count(*)::text || ' ' || sum(amount)::text from public.loan_payments), 'borrowed:Sara:1500.00,lent:Ahmed:2000.00 | 1 500.00');
-- with bill groups (120_recurring_groups migration): the internet group adds a router rental
select chk.eq('3 active recurring bills, all due within a month',
  (select count(*)::text from public.recurring_items where type = 'expense' and status = 'active' and next_due_date between current_date and current_date + 31), '3');
select chk.eq('4 tasks: one overdue, one done, one repeating',
  (select count(*)::text || '|' || count(*) filter (where not completed and due_date < current_date)::text || '|'
          || count(*) filter (where completed)::text from public.tasks), '4|1|1');
select chk.eq('3 shopping items, a note, a family member and a paid client project',
  (select (select count(*) from public.shopping_items)::text || '|' || (select count(*) from public.notes)::text || '|'
          || (select string_agg(name, ',') from public.people where not is_home) || '|'
          || (select p.status || '|' || c.name from public.projects p join public.clients c on c.id = p.client_id)), '3|1|Layla|paid|Nour Bakery');
select chk.eq('the demo is named Demo, and its settings and the 20 default categories (and Fuel, Car and Installments) are kept',
  (select full_name from public.profiles where user_id = auth.uid()) || '|' || (select count(*) from public.settings)::text
  || '|' || (select count(*) from public.categories)::text, 'Demo|1|23');

-- ───────── Reset demo: what the visitor added goes, the same sample comes back, no duplicates
select set_config('chk.snap1', chk.snap(), false);
insert into public.transactions (type, amount, date, description, status, wallet_id)
values ('expense', 1, current_date, 'Stray', 'completed', (select id from public.wallets where name = 'Cash'));
select chk.eq('a payment the visitor adds is there before the reset', (select count(*)::text from public.transactions where description = 'Stray'), '1');
select public.fill_demo();
select chk.eq('Reset demo removes what the visitor added', (select count(*)::text from public.transactions where description = 'Stray'), '0');
select chk.eq('Reset demo gives the same rows again (no duplicates)', chk.snap(), current_setting('chk.snap1'));
reset role;

-- ───────── an old demo account, and the signed-in account is still unchanged
select chk.sign_in('88888888-8888-4888-8888-888888888888', true);
set role authenticated;
select public.fill_demo();
reset role;
select chk.ok('the old demo account has its sample data too', chk.rows_of('88888888-8888-4888-8888-888888888888') > 0);
select chk.eq('a fill never changes a signed-in account (its rows are the same)', chk.b_digest(), current_setting('chk.b_before'));

-- ───────── who may run what
set role anon;
select chk.err('anon can''t fill the demo', 'select public.fill_demo()', 'permission denied');
set role authenticated;
select chk.err('a signed-in account can''t run the daily cleanup', 'select public.demo_cleanup()', 'permission denied');
reset role;
select chk.fn('public.fill_demo()');
select chk.ok('demo_cleanup() runs as its owner with search_path public, and nobody else can run it',
  (select p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=public%'
     from pg_proc p where p.oid = 'public.demo_cleanup()'::regprocedure)
  and not has_function_privilege('anon', 'public.demo_cleanup()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.demo_cleanup()', 'EXECUTE')
  and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where p.oid = 'public.demo_cleanup()'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'));

-- ───────── the daily job: only anonymous accounts older than 7 days go
select chk.eq('the daily job deletes the one demo account unused for 7 days', (select public.demo_cleanup())::text, '1');
select chk.eq('the old demo account is gone, with all its rows',
  ((select count(*) from auth.users where id = '88888888-8888-4888-8888-888888888888') + chk.rows_of('88888888-8888-4888-8888-888888888888'))::text, '0');
select chk.eq('a demo account made today is kept, with its rows',
  ((select count(*) from auth.users where id = '77777777-7777-4777-8777-777777777777') + (select count(*) from public.wallets where user_id = '77777777-7777-4777-8777-777777777777'))::text, '5');
select chk.eq('an old signed-in account is never deleted, and keeps its wallet',
  ((select count(*) from auth.users where id = '99999999-9999-4999-8999-999999999999') + (select count(*) from public.wallets where user_id = '99999999-9999-4999-8999-999999999999'))::text, '2');
select chk.eq('the signed-in account B is still there and unchanged',
  ((select count(*) from auth.users where id = '22222222-2222-4222-8222-222222222222')::text || '|' || chk.b_digest()), '1|' || current_setting('chk.b_before'));
select chk.eq('running the job again finds nothing more', (select public.demo_cleanup())::text, '0');

-- A demo that became a real account (is_anonymous false) is never emptied, even with a token still saying anonymous.
reset role;
insert into auth.users (id, email, is_anonymous) values ('8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a', null, false);
set role authenticated;
select set_config('request.jwt.claim.sub', '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a', false);
select set_config('request.jwt.claims', '{"sub": "8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a", "is_anonymous": true}', false);
select chk.err('Reset demo is refused for an account that is no longer a demo (old token)', 'select public.fill_demo()', 'demo only');
-- Demo accounts can't upload files (receipts, pictures), so nothing is left in storage when they are deleted.
select chk.err('a demo account can''t upload a picture',
  $q$insert into storage.objects (bucket_id, name) values ('avatars', '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a/x.webp')$q$, 'row-level security');
select set_config('request.jwt.claims', '{"sub": "8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a"}', false);
insert into storage.objects (bucket_id, name) values ('avatars', '8a8a8a8a-8a8a-4a8a-8a8a-8a8a8a8a8a8a/x.webp');
select chk.ok('a real account still uploads its picture', true);
reset role;
select set_config('request.jwt.claims', '', false);
