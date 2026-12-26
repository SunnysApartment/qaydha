-- Car stage 2: a car cost keeps one "Car" expense line in step, a service moves the car's last service forward only,
-- papers and insurance costs can set new end dates, rows stay their owner's, costs need EGP and a wallet. Own users.
reset role;
insert into auth.users (id, email) values
  ('9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', 'ka@example.test'), ('9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b', 'kb@example.test');

-- a payload shaped like the car cost form's
create function chk.cc(p_id uuid, p_car uuid, p_type text, p_amount numeric, p_day date, p_odo int, p_wallet uuid,
                       p_new_end date default null)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', p_id, 'car_id', p_car, 'type', p_type, 'amount', p_amount, 'day', p_day,
    'odometer', p_odo, 'wallet_id', p_wallet, 'notes', null, 'label', 'Car · ' || p_type, 'new_end', p_new_end)
$$;
grant execute on function chk.cc(uuid, uuid, text, numeric, date, int, uuid, date) to public;

select chk.fn('public.save_car_cost(jsonb)');
select chk.fn('public.car_category()');
select chk.fn('public.check_row_car_cost()', false);
select chk.fn('public.delete_car_cost_rows()', false);

set role authenticated;
-- user B: a wallet and a car of their own
select set_config('request.jwt.claim.sub', '9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b', false);
with s as (insert into public.wallets (name) values ('B cash') returning id) select chk.keep('kwb', id) from s;
with s as (insert into public.cars (name) values ('B car') returning id) select chk.keep('kcb', id) from s;

-- user A: a wallet and a car
select set_config('request.jwt.claim.sub', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', false);
with s as (insert into public.wallets (name) values ('Cash') returning id) select chk.keep('kw1', id) from s;
with s as (insert into public.cars (name) values ('Kia') returning id) select chk.keep('kca', id) from s;

select chk.keep('kc1', gen_random_uuid());
select public.save_car_cost(chk.cc(chk.id('kc1'), chk.id('kca'), 'wash', 100, '2026-11-01', null, chk.id('kw1')));
select chk.eq('a car cost makes one Car expense line from its wallet',
  (select t.source_type || '|' || t.amount || '|' || c.name || '|' || (t.wallet_id = chk.id('kw1')) || '|' || t.status || '|' || t.currency
   from public.transactions t join public.categories c on c.id = t.category_id where t.source_id = chk.id('kc1')), 'car|100.00|Car|true|completed|EGP');
select public.save_car_cost(chk.cc(chk.id('kc1'), chk.id('kca'), 'wash', 100, '2026-11-01', null, chk.id('kw1')));
select chk.eq('saving the same cost again changes nothing', (select count(*)::text from public.transactions where source_id = chk.id('kc1')), '1');

select public.save_car_cost(chk.cc(chk.keep('kc2', gen_random_uuid()), chk.id('kca'), 'service', 1500, '2026-10-01', 41000, chk.id('kw1')));
select chk.eq('a service cost sets the car''s last service',
  (select last_service_date || '|' || last_service_km from public.cars where id = chk.id('kca')), '2026-10-01|41000');
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'service', 900, '2026-09-01', 39000, chk.id('kw1')));
select chk.eq('an older service cost leaves the last service alone',
  (select last_service_date || '|' || last_service_km from public.cars where id = chk.id('kca')), '2026-10-01|41000');

select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'papers', 800, '2026-10-02', null, chk.id('kw1'), '2027-10-01'));
select chk.eq('a papers cost with a new end date sets the license end',
  (select license_ends::text from public.cars where id = chk.id('kca')), '2027-10-01');
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'papers', 50, '2026-10-03', null, chk.id('kw1')));
select chk.eq('a papers cost without a new end date keeps it',
  (select license_ends::text from public.cars where id = chk.id('kca')), '2027-10-01');
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'insurance', 4000, '2026-10-04', null, chk.id('kw1'), '2027-10-04'));
select chk.eq('an insurance cost with a new end date sets the insurance end',
  (select insurance_ends::text from public.cars where id = chk.id('kca')), '2027-10-04');

delete from public.car_costs where id = chk.id('kc2');
select chk.eq('deleting a cost deletes its line', (select count(*)::text from public.transactions where source_id = chk.id('kc2')), '0');
select chk.eq('the car keeps its last service after the cost is deleted',
  (select last_service_date::text from public.cars where id = chk.id('kca')), '2026-10-01');

select chk.err('a car with costs can''t be deleted', format('delete from public.cars where id = %L', chk.id('kca')), 'foreign key');
select chk.err('another user''s car is refused',
  format('select public.save_car_cost(%L)', chk.cc(gen_random_uuid(), chk.id('kcb'), 'wash', 10, '2026-11-01', null, chk.id('kw1'))), 'car not found');
select chk.err('another user''s wallet is refused',
  format('select public.save_car_cost(%L)', chk.cc(gen_random_uuid(), chk.id('kca'), 'wash', 10, '2026-11-01', null, chk.id('kwb'))), 'wallet not found');
select chk.err('a cost with no wallet is refused once there are wallets',
  format('select public.save_car_cost(%L)', chk.cc(gen_random_uuid(), chk.id('kca'), 'wash', 10, '2026-11-01', null, null)), 'choose a wallet');
select chk.err('an unknown cost type is refused',
  format('select public.save_car_cost(%L)', chk.cc(gen_random_uuid(), chk.id('kca'), 'tolls', 10, '2026-11-01', null, chk.id('kw1'))), 'check');
update public.settings set base_currency = 'USD' where user_id = auth.uid();
select chk.err('car costs need EGP as the main currency',
  format('select public.save_car_cost(%L)', chk.cc(gen_random_uuid(), chk.id('kca'), 'wash', 10, '2026-11-01', null, chk.id('kw1'))), 'fuel needs EGP');
update public.settings set base_currency = 'EGP' where user_id = auth.uid();

select set_config('request.jwt.claim.sub', '9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b', false);
select chk.eq('another user sees none of your car costs', (select count(*)::text from public.car_costs), '0');
reset role;

-- ───────── the demo car has papers, a service schedule and two costs (chk.sign_in comes from 98_demo_checks)
select chk.sign_in('77777777-7777-4777-8777-777777777777', true);
set role authenticated;
select public.fill_demo();
select chk.eq('the demo has two car costs with their Car lines',
  (select count(*) from public.car_costs) || '|' || (select count(*) from public.transactions where source_type = 'car'), '2|2');
select chk.eq('the demo car''s license ends in 20 days', (select (license_ends = current_date + 20)::text from public.cars), 'true');
reset role;

-- ───────── review fix: a service saved without km takes the car's highest known reading, so its reminder starts afresh
set role authenticated;
select set_config('request.jwt.claim.sub', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', false);
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'repair', 200, '2026-10-20', 47600, chk.id('kw1')));
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('kca'), 'service', 1500, '2026-10-21', null, chk.id('kw1')));
select chk.eq('a service without km takes the car''s highest known reading',
  (select last_service_date || '|' || last_service_km from public.cars where id = chk.id('kca')), '2026-10-21|47600');
reset role;

-- ───────── small fixes: a service moved earlier moves the last service back; end dates only move forward
set role authenticated;
select set_config('request.jwt.claim.sub', '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a', false);
with s as (insert into public.cars (name) values ('Fix car') returning id) select chk.keep('fca', id) from s;
select chk.keep('fs1', gen_random_uuid());
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('fca'), 'service', 900, '2026-08-01', 20000, chk.id('kw1')));
select public.save_car_cost(chk.cc(chk.id('fs1'), chk.id('fca'), 'service', 1500, '2026-11-01', 30000, chk.id('kw1')));
select public.save_car_cost(chk.cc(chk.id('fs1'), chk.id('fca'), 'service', 1500, '2026-10-01', 29000, chk.id('kw1')));
select chk.eq('moving the latest service earlier moves the car''s last service back to it',
  (select last_service_date || '|' || last_service_km from public.cars where id = chk.id('fca')), '2026-10-01|29000');
select public.save_car_cost(chk.cc(chk.id('fs1'), chk.id('fca'), 'service', 1500, '2026-07-01', 19000, chk.id('kw1')));
select chk.eq('moved before another service, the latest one counts',
  (select last_service_date || '|' || last_service_km from public.cars where id = chk.id('fca')), '2026-08-01|20000');

select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('fca'), 'papers', 800, '2026-10-02', null, chk.id('kw1'), '2027-10-01'));
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('fca'), 'papers', 700, '2025-10-02', null, chk.id('kw1'), '2026-10-01'));
select chk.eq('an older papers cost doesn''t move the license end back', (select license_ends::text from public.cars where id = chk.id('fca')), '2027-10-01');
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('fca'), 'insurance', 4000, '2026-10-04', null, chk.id('kw1'), '2027-10-04'));
select public.save_car_cost(chk.cc(gen_random_uuid(), chk.id('fca'), 'insurance', 3000, '2025-10-04', null, chk.id('kw1'), '2026-10-04'));
select chk.eq('an older insurance cost doesn''t move the insurance end back', (select insurance_ends::text from public.cars where id = chk.id('fca')), '2027-10-04');
reset role;
