-- Family checks: people, and for whom a payment, item or bill is. Runs after 10_wallets_checks.sql (its users and wallets).

select chk.fn('public.check_person_owned(uuid)');
select chk.fn('public.check_row_person()', false);
select chk.eq('RLS enabled on people', (select relrowsecurity::text from pg_class where relname = 'people'), 'true');
select chk.eq('owner policy on people', (select count(*)::text from pg_policies where tablename = 'people' and policyname = 'owner access'), '1');

-- ───────── user B: its own person
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);

with p as (insert into public.people (name) values ('Sara') returning id)
select chk.keep('pb', id) from p;
select chk.eq('B sees only its own person', (select count(*)::text from public.people where not is_home), '1');

-- ───────── user A: refusals, Layla's bill, item and expense, removing a person
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

select chk.eq('A cannot see B''s person', (select count(*)::text from public.people where id = chk.id('pb')), '0');
select chk.err('save_transaction refuses a person of user B',
  $q$select save_transaction(chk.tx('expense', 10, chk.id('w1'), 'X', null, chk.id('pb')), 0)$q$, 'person not found');

-- writes that skip the functions: RLS checks user_id only and foreign keys ignore RLS
select chk.err('direct write of another user''s person_id is refused (payment insert)',
  $q$insert into public.transactions (type, amount, currency, date, description, status, person_id)
     values ('expense', 5, 'EGP', date '2026-10-20', 'sneaky', 'completed', chk.id('pb'))$q$, 'person not found');
select chk.err('direct write of another user''s person_id is refused (payment update)',
  $q$update public.transactions set person_id = chk.id('pb') where id = chk.id('inc1')$q$, 'person not found');
select chk.err('direct write of another user''s person_id is refused (shopping insert)',
  $q$insert into public.shopping_items (name, person_id) values ('sneaky', chk.id('pb'))$q$, 'person not found');
select chk.err('direct write of another user''s person_id is refused (shopping update)',
  $q$update public.shopping_items set person_id = chk.id('pb') where id = chk.id('sh1')$q$, 'person not found');
select chk.err('direct write of another user''s person_id is refused (bill insert)',
  $q$insert into public.recurring_items (name, amount, currency, start_date, next_due_date, frequency, person_id)
     values ('sneaky', 1, 'EGP', date '2026-01-01', date '2026-11-01', 'monthly', chk.id('pb'))$q$, 'person not found');
select chk.err('direct write of another user''s person_id is refused (bill update)',
  $q$update public.recurring_items set person_id = chk.id('pb') where id = chk.id('r1')$q$, 'person not found');

with p as (insert into public.people (name) values ('Layla') returning id) select chk.keep('pl', id) from p;
select chk.eq('person defaults: emoji and colour', (select emoji || '|' || color from public.people where id = chk.id('pl')), '🎀|rose');
select chk.err('person colour must be one of the five', $q$insert into public.people (name, color) values ('X', 'red')$q$, 'people_color_check');

with r as (insert into public.recurring_items (name, amount, currency, start_date, next_due_date, frequency, person_id)
  values ('Ballet', 300, 'EGP', date '2026-01-15', date '2026-10-15', 'monthly', chk.id('pl')) returning id) select chk.keep('r2', id) from r;
select chk.keep('ptx3', pay_recurring(chk.id('r2'), 300, date '2026-10-16', chk.id('w1')));
select chk.eq('pay_recurring copies the bill''s person',
  (select (wallet_id = chk.id('w1'))::text || '|' || (person_id = chk.id('pl'))::text from public.transactions where id = chk.id('ptx3')), 'true|true');
select chk.keep('ptx4', pay_recurring(chk.id('r2'), 300, date '2026-11-16'));
select chk.eq('old three-argument pay_recurring keeps the person',
  (select (wallet_id is null)::text || '|' || (person_id = chk.id('pl'))::text from public.transactions where id = chk.id('ptx4')), 'true|true');

with s as (insert into public.shopping_items (name, person_id) values ('Dress shoes', chk.id('pl')) returning id) select chk.keep('sh3', id) from s;
select chk.keep('stx3', purchase_shopping_item(chk.id('sh3'), 250, date '2026-10-17', true, chk.id('w2')));
select chk.eq('purchase_shopping_item copies the item''s person',
  (select (wallet_id = chk.id('w2'))::text || '|' || (person_id = chk.id('pl'))::text from public.transactions where id = chk.id('stx3')), 'true|true');
select chk.eq('a plain shopping purchase has no person',
  (select (person_id is null)::text from public.transactions where id = chk.id('stx2')), 'true');

select chk.keep('tx9', save_transaction(chk.tx('expense', 40, chk.id('w1'), 'Dress', null, chk.id('pl')), 2));
select chk.eq('expense for Layla: person set, fee inside the same line',
  (select (person_id = chk.id('pl'))::text || '|' || amount || '|' || fee from public.transactions where id = chk.id('tx9')) || '|' || chk.fee_row(chk.id('tx9')),
  'true|42.00|2.00|none');
with p as (insert into public.people (name) values ('Temp') returning id) select chk.keep('px', id) from p;
select chk.keep('tx10', save_transaction(chk.tx('expense', 15, null, 'Temp item', null, chk.id('px')), 0));
delete from public.people where id = chk.id('px');
select chk.eq('deleting a person clears person_id on its rows', (select person_id is null from public.transactions where id = chk.id('tx10'))::text, 'true');
reset role;
