-- Car and fuel (stage 1): a fill-up keeps one fuel line and at most one tips line in step, a replay changes nothing,
-- km readings stay in order per car, rows stay their owner's, and fill-ups need EGP. Two users of its own.
reset role;
insert into auth.users (id, email) values
  ('6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a', 'ca@example.test'), ('6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b', 'cb@example.test');

-- a payload shaped like the fill-up sheet's
create function chk.fu(p_id uuid, p_car uuid, p_day date, p_odo int, p_full boolean, p_cost numeric, p_liters numeric,
                       p_att numeric, p_wind numeric, p_fw uuid, p_tw uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', p_id, 'car_id', p_car, 'filled_at', (p_day::text || 'T10:00:00Z'), 'day', p_day, 'fuel_type', '92',
    'liters', p_liters, 'price_per_liter', 22.25, 'fuel_cost', p_cost, 'full_tank', p_full, 'odometer', p_odo,
    'attendant_tip', p_att, 'windshield_tip', p_wind, 'fuel_wallet_id', p_fw, 'tips_wallet_id', p_tw,
    'notes', null, 'fuel_label', 'Fuel 92 · ' || p_liters || ' L', 'tips_label', 'Fuel tips')
$$;
-- a fill-up's lines as "type|amount|wallet" text, fuel first (or 'none')
create function chk.fuel_lines(src uuid) returns text language sql stable as $$
  select coalesce(string_agg(t.source_type || '|' || t.amount || '|' || coalesce(t.wallet_id::text, '-'), ',' order by t.source_type), 'none')
  from public.transactions t where t.source_id = src and t.source_type in ('fuel', 'fuel_tips')
$$;
grant execute on function chk.fu(uuid, uuid, date, int, boolean, numeric, numeric, numeric, numeric, uuid, uuid) to public;
grant execute on function chk.fuel_lines(uuid) to public;

select chk.fn('public.save_fill_up(jsonb)');
select chk.fn('public.fuel_category()');
select chk.fn('public.check_row_fill_up()', false);
select chk.fn('public.delete_fill_up_rows()', false);

set role authenticated;

-- user B: a wallet and a car of their own
select set_config('request.jwt.claim.sub', '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b', false);
with s as (insert into public.wallets (name) values ('B cash') returning id) select chk.keep('cwb', id) from s;
with s as (insert into public.cars (name) values ('B car') returning id) select chk.keep('ccb', id) from s;
insert into public.fuel_prices (fuel_type, price, effective_from) values ('92', 23, '2026-11-01');

-- user A: two wallets and a car
select set_config('request.jwt.claim.sub', '6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a', false);
with s as (insert into public.wallets (name) values ('Meeza') returning id) select chk.keep('cw1', id) from s;
with s as (insert into public.wallets (name) values ('Cash') returning id) select chk.keep('cw2', id) from s;
with s as (insert into public.cars (name, year, fuel_type) values ('Kia Cerato', 2019, '92') returning id) select chk.keep('cca', id) from s;
select chk.keep('cf1', gen_random_uuid());

select public.save_fill_up(chk.fu(chk.id('cf1'), chk.id('cca'), '2026-10-01', 1000, true, 300, 13.48, 10, 5, chk.id('cw1'), chk.id('cw2')));
select chk.eq('a fill-up makes a fuel line from the fuel wallet and a tips line from the tips wallet',
  chk.fuel_lines(chk.id('cf1')), format('fuel|300.00|%s,fuel_tips|15.00|%s', chk.id('cw1'), chk.id('cw2')));
select chk.eq('the fuel line is filed under Fuel',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id
   where t.source_type = 'fuel' and t.source_id = chk.id('cf1')), 'Fuel');
select chk.eq('the tips line is filed under Fuel too',
  (select c.name from public.transactions t join public.categories c on c.id = t.category_id
   where t.source_type = 'fuel_tips' and t.source_id = chk.id('cf1')), 'Fuel');
select chk.eq('the fuel line is a completed EGP expense on the fill-up day',
  (select type || '|' || currency || '|' || status || '|' || date from public.transactions
   where source_type = 'fuel' and source_id = chk.id('cf1')), 'expense|EGP|completed|2026-10-01');

select public.save_fill_up(chk.fu(chk.id('cf1'), chk.id('cca'), '2026-10-01', 1000, true, 300, 13.48, 10, 5, chk.id('cw1'), chk.id('cw2')));
select chk.eq('sending the same fill-up again changes nothing',
  chk.fuel_lines(chk.id('cf1')), format('fuel|300.00|%s,fuel_tips|15.00|%s', chk.id('cw1'), chk.id('cw2')));
select chk.eq('the Fuel category exists once', (select count(*)::text from public.categories where name = 'Fuel'), '1');
select chk.eq('the fill-up row exists once', (select count(*)::text from public.fill_ups where id = chk.id('cf1')), '1');

select public.save_fill_up(chk.fu(chk.id('cf1'), chk.id('cca'), '2026-10-01', 1000, true, 300, 13.48, 0, 0, chk.id('cw2'), chk.id('cw2')));
select chk.eq('editing to no tips removes the tips line, and the fuel line follows its new wallet',
  chk.fuel_lines(chk.id('cf1')), format('fuel|300.00|%s', chk.id('cw2')));

select chk.err('a km reading above a later fill-up of the same car is refused',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-09-01', 1200, true, 100, 4.49, 0, 0, chk.id('cw1'), chk.id('cw1'))),
  'odometer higher than a later fill-up');
select chk.err('a km reading below an earlier fill-up of the same car is refused',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-10-05', 900, false, 100, 4.49, 0, 0, chk.id('cw1'), chk.id('cw1'))),
  'odometer lower than an earlier fill-up');

select chk.err('another user''s wallet is refused',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-10-06', null, false, 100, 4.49, 0, 0, chk.id('cwb'), chk.id('cw1'))),
  'wallet not found');
select chk.err('another user''s car is refused',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('ccb'), '2026-10-06', null, false, 100, 4.49, 0, 0, chk.id('cw1'), chk.id('cw1'))),
  'car not found');
select chk.err('a direct fill-up row on another user''s car is refused',
  format('insert into public.fill_ups (car_id, day, fuel_type, liters, price_per_liter, fuel_cost) values (%L, ''2026-10-06'', ''92'', 1, 22.25, 22.25)', chk.id('ccb')),
  'car not found');
select chk.eq('you see only your own cars', (select count(*)::text from public.cars where id = chk.id('ccb')), '0');
select chk.eq('you see only your own fuel prices', (select count(*)::text from public.fuel_prices), '0');

insert into public.fuel_prices (fuel_type, price, effective_from) values ('92', 23, '2026-11-01');
select chk.err('one price per fuel type and date',
  'insert into public.fuel_prices (fuel_type, price, effective_from) values (''92'', 24, ''2026-11-01'')', 'duplicate key');
select chk.err('a fuel type outside 80, 92 and 95 is refused',
  'insert into public.fuel_prices (fuel_type, price, effective_from) values (''98'', 24, ''2026-11-02'')', 'check');

select chk.err('a car with fill-ups can''t be deleted', format('delete from public.cars where id = %L', chk.id('cca')), 'foreign key');
delete from public.fill_ups where id = chk.id('cf1');
select chk.eq('deleting a fill-up deletes its lines', chk.fuel_lines(chk.id('cf1')), 'none');

update public.settings set base_currency = 'USD' where user_id = auth.uid();
select chk.err('fill-ups need EGP as the main currency',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-10-06', null, false, 100, 4.49, 0, 0, chk.id('cw1'), chk.id('cw1'))),
  'fuel needs EGP');
update public.settings set base_currency = 'EGP' where user_id = auth.uid();
reset role;

select chk.eq('anon has no right on the car tables',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in ('cars', 'fill_ups', 'fuel_prices')
     and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'))), '0');

-- ───────── official prices, read from the Ministry of Petroleum page (as the database owner, like the daily job)
reset role;
select chk.eq('the ministry page''s three gasoline rows are read',
  public.apply_official_fuel_prices('<tr><td><img src=''a.png'' /></td><td>solar</td><td>20.5</td> <td>LE/liter</td></tr>'
    || '<tr><td><img src=''b.png'' /></td><td>Gasoline 80</td><td>20.75</td> <td>piaster/liter</td></tr>'
    || '<tr><td><img src=''c.png'' /></td><td>Gasoline 95</td><td>24</td> <td>LE/liter</td></tr>'
    || '<tr><td><img src=''d.png'' /></td><td>Gasoline 92</td><td>22.25</td> <td>LE/liter</td></tr>')::text, '3');
select chk.eq('the official prices are stored',
  (select string_agg(fuel_type || '=' || price, ',' order by fuel_type) from public.official_fuel_prices), '80=20.75,92=22.25,95=24.00');
select chk.eq('a page missing one price changes nothing',
  public.apply_official_fuel_prices('<td>Gasoline 80</td><td>21</td><td>Gasoline 92</td><td>23</td>')::text, '0');
select chk.eq('a price out of range changes nothing',
  public.apply_official_fuel_prices('<td>Gasoline 80</td><td>20.75</td><td>Gasoline 92</td><td>2225</td><td>Gasoline 95</td><td>24</td>')::text, '0');
select chk.eq('the stored official prices stay as they were',
  (select string_agg(fuel_type || '=' || price, ',' order by fuel_type) from public.official_fuel_prices), '80=20.75,92=22.25,95=24.00');
select chk.eq('apply_official_fuel_prices is not callable by signed-in users',
  has_function_privilege('authenticated', 'public.apply_official_fuel_prices(text)', 'EXECUTE')::text, 'false');
select chk.eq('refresh_fuel_prices is not callable by signed-in users',
  has_function_privilege('authenticated', 'public.refresh_fuel_prices()', 'EXECUTE')::text, 'false');
set role authenticated;
select set_config('request.jwt.claim.sub', '6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a', false);
select chk.eq('signed-in users read the official prices', (select count(*)::text from public.official_fuel_prices), '3');
select chk.err('signed-in users can''t write the official prices',
  'insert into public.official_fuel_prices (fuel_type, price) values (''92'', 1)', 'permission denied');
reset role;

-- ───────── the demo has a car with four fill-ups; Reset demo gives the same again (chk.sign_in comes from 98_demo_checks)
select chk.sign_in('77777777-7777-4777-8777-777777777777', true);
set role authenticated;
select public.fill_demo();
select chk.eq('the demo has one car', (select count(*)::text from public.cars), '1');
select chk.eq('the demo car has four fill-ups with their fuel and tips lines',
  (select count(*) || '|' || (select count(*) from public.transactions where source_type = 'fuel')
     || '|' || (select count(*) from public.transactions where source_type = 'fuel_tips') from public.fill_ups), '4|4|4');
select public.fill_demo();
select chk.eq('Reset demo gives the same car and fill-ups again',
  (select count(*) from public.cars) || '|' || (select count(*) from public.fill_ups), '1|4');
reset role;

-- ───────── review fix: with wallets, a fill-up must say which wallet paid (as Expenses asks), so no wallet drifts
set role authenticated;
select set_config('request.jwt.claim.sub', '6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a', false);
select chk.err('a fill-up with no fuel wallet is refused once there are wallets',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-10-07', null, false, 100, 4.49, 0, 0, null, null)),
  'choose a wallet');
select chk.err('tips with no tips wallet are refused once there are wallets',
  format('select public.save_fill_up(%L)', chk.fu(gen_random_uuid(), chk.id('cca'), '2026-10-07', null, false, 100, 4.49, 5, 0, chk.id('cw1'), null)),
  'choose a wallet');
select chk.eq('no tips need no tips wallet',
  (public.save_fill_up(chk.fu(chk.keep('cf9', gen_random_uuid()), chk.id('cca'), '2026-10-07', null, false, 100, 4.49, 0, 0, chk.id('cw1'), null)) = chk.id('cf9'))::text, 'true');
delete from public.fill_ups where id = chk.id('cf9');
reset role;
