-- Car stage 2: other car costs, the car's papers and service schedule. A cost is one "Car" expense line (source 'car',
-- source_id = the cost's id), so saving it again changes nothing and wallets move as with any expense. A service cost
-- moves the car's last service forward (never back); a papers or insurance cost can set the new end date.

alter table public.cars
  add column license_ends date,
  add column insurance_ends date,
  add column service_every_km int check (service_every_km > 0),
  add column service_every_months int check (service_every_months between 1 and 120),
  add column last_service_date date,
  add column last_service_km int check (last_service_km >= 0);

create table public.car_costs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  car_id uuid not null references public.cars on delete restrict,
  type text not null check (type in ('service','wash','parking','repair','papers','insurance','fine','other')),
  amount numeric(14,2) not null check (amount > 0),
  day date not null,
  odometer int check (odometer >= 0),
  wallet_id uuid references public.wallets on delete restrict,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.car_costs (user_id, day);
create index on public.car_costs (car_id, day);
create index on public.car_costs (wallet_id);
create trigger car_costs_updated_at before update on public.car_costs
  for each row execute function public.set_updated_at();
alter table public.car_costs enable row level security;
create policy "owner access" on public.car_costs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- the car and the wallet named on a row must be the caller's (RLS checks user_id only; foreign keys ignore RLS)
create or replace function public.check_row_car_cost()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if not exists (select 1 from public.cars where id = new.car_id) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(new.wallet_id);
  return new;
end $$;
create trigger car_costs_refs_owned before insert or update of car_id, wallet_id on public.car_costs
  for each row execute function public.check_row_car_cost();
revoke execute on function public.check_row_car_cost() from public, anon, authenticated;

-- ───────── the expense line
alter table public.transactions drop constraint transactions_source_type_check;
alter table public.transactions add constraint transactions_source_type_check check (source_type in
  ('manual','recurring','salla','freelance','gam3ya','shopping','pharmacy','fee','fuel','fuel_tips','car'));
create unique index transactions_one_car_line on public.transactions (source_type, source_id) where source_type = 'car';

-- The account's "Car" expense category (any letter case, or «السيارة»), made on the first car cost.
create or replace function public.car_category()
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid;
begin
  select id into cid from public.categories
  where type = 'expense' and lower(btrim(name)) in ('car', 'السيارة') order by sort_order limit 1;
  if cid is null then
    insert into public.categories (name, type, sort_order) values ('Car', 'expense', 16) returning id into cid;
  end if;
  return cid;
end $$;
revoke execute on function public.car_category() from public, anon;
grant execute on function public.car_category() to authenticated;

-- Saves a car cost (new or changed) with its line, then what it changes on the car. The label comes from the app.
create or replace function public.save_car_cost(c jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid := nullif(c->>'id', '')::uuid;
  v_car uuid := nullif(c->>'car_id', '')::uuid;
  v_type text := c->>'type';
  v_amount numeric := (c->>'amount')::numeric;
  v_day date := (c->>'day')::date;
  v_odo int := nullif(c->>'odometer', '')::int;
  v_wallet uuid := nullif(c->>'wallet_id', '')::uuid;
  v_end date := nullif(c->>'new_end', '')::date;
begin
  if cid is null then raise exception 'car cost id missing'; end if;
  if coalesce((select base_currency from public.settings limit 1), 'EGP') <> 'EGP' then raise exception 'fuel needs EGP'; end if;
  if not exists (select 1 from public.cars where id = v_car) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(v_wallet);
  -- as in Expenses: once there are wallets, money paid says which wallet it came from
  if v_wallet is null and exists (select 1 from public.wallets where not archived) then raise exception 'choose a wallet'; end if;

  insert into public.car_costs (id, car_id, type, amount, day, odometer, wallet_id, notes)
  values (cid, v_car, v_type, v_amount, v_day, v_odo, v_wallet, nullif(btrim(c->>'notes'), ''))
  on conflict (id) do update set
    car_id = excluded.car_id, type = excluded.type, amount = excluded.amount, day = excluded.day,
    odometer = excluded.odometer, wallet_id = excluded.wallet_id, notes = excluded.notes;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
  values ('expense', v_amount, 'EGP', public.car_category(), v_day, c->>'label', 'car', cid, 'completed', v_wallet)
  on conflict (source_type, source_id) where source_type = 'car' do update set
    amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
    description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;

  if v_type = 'service' then
    update public.cars set last_service_date = v_day, last_service_km = coalesce(v_odo, last_service_km)
    where id = v_car and (last_service_date is null or v_day >= last_service_date);
  elsif v_type = 'papers' and v_end is not null then
    update public.cars set license_ends = v_end where id = v_car;
  elsif v_type = 'insurance' and v_end is not null then
    update public.cars set insurance_ends = v_end where id = v_car;
  end if;
  return cid;
end $$;
revoke execute on function public.save_car_cost(jsonb) from public, anon;
grant execute on function public.save_car_cost(jsonb) to authenticated;

-- deleting a cost deletes its line, so the wallet goes back; what it changed on the car stays (edited in "Edit car")
create or replace function public.delete_car_cost_rows()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions where source_type = 'car' and source_id = old.id;
  return old;
end $$;
create trigger car_costs_delete_rows before delete on public.car_costs
  for each row execute function public.delete_car_cost_rows();
revoke execute on function public.delete_car_cost_rows() from public, anon, authenticated;

-- ───────── the demo: as in 20261103000033_recurring_groups.sql, with the car's papers, service schedule and two costs
create or replace function public.fill_demo()
returns void
language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  t date := current_date;  -- every sample date is relative to today
  w jsonb;                 -- wallet ids by name
  c jsonb;                 -- category ids by "type:name"
  v_cash uuid;
  v_bank uuid;
  v_voda uuid;
  v_piggy uuid;
  v_layla uuid;
  v_client uuid;
  v_project uuid;
  v_net uuid;
  v_gym uuid;
  v_ahmed uuid;
  v_car uuid;
begin
  if not coalesce((select (auth.jwt()->>'is_anonymous')::boolean), false) or not public.caller_is_demo() then
    raise exception 'demo only';
  end if;
  -- one fill at a time per account, so a double tap on Reset demo can't interleave two refills into duplicates
  perform pg_advisory_xact_lock(hashtext(uid::text));

  -- Empty the account, children before parents.
  delete from public.fill_ups where user_id = uid;  -- its expense lines go with it
  delete from public.fuel_prices where user_id = uid;
  delete from public.car_costs where user_id = uid;  -- its expense lines go with it
  delete from public.cars where user_id = uid;
  delete from public.loan_payments where user_id = uid;
  delete from public.loans where user_id = uid;
  delete from public.attachments where user_id = uid;
  delete from public.transfers where user_id = uid;
  delete from public.transactions where user_id = uid;
  delete from public.recurring_items where user_id = uid;
  delete from public.gam3ya where user_id = uid;
  delete from public.tasks where user_id = uid;
  delete from public.projects where user_id = uid;
  delete from public.clients where user_id = uid;
  delete from public.shopping_items where user_id = uid;
  delete from public.pharmacy_items where user_id = uid;
  delete from public.notes where user_id = uid;
  delete from public.people where user_id = uid;
  delete from public.exchange_rates where user_id = uid;
  delete from public.wallets where user_id = uid;
  update public.profiles set full_name = 'Demo' where user_id = uid;

  -- Wallets, all opened 60 days ago. The piggy goal has a target and a date.
  with n as (
    insert into public.wallets (name, kind, opening_balance, opening_date, sort_order, target_amount, target_date)
    values ('Cash', 'cash', 3500, t - 60, 1, null, null),
           ('Bank card', 'card', 9000, t - 60, 2, null, null),
           ('Vodafone Cash', 'wallet', 1200, t - 60, 3, null, null),
           ('Summer trip', 'piggy', 0, t - 60, 4, 15000, t + 120)
    returning id, name
  )
  select jsonb_object_agg(n.name, n.id) into w from n;
  v_cash := (w->>'Cash')::uuid;
  v_bank := (w->>'Bank card')::uuid;
  v_voda := (w->>'Vodafone Cash')::uuid;
  v_piggy := (w->>'Summer trip')::uuid;

  select jsonb_object_agg(x.type || ':' || x.name, x.id) into c from public.categories x where x.user_id = uid;

  -- People, client work and recurring bills
  insert into public.people (name, color, birthday, clothes_size, shoe_size, sort_order)
  values ('Layla', 'rose', date '2017-09-14', '8 years', '32', 1)
  returning id into v_layla;

  insert into public.clients (name, currency, payment_terms, deposit_percent, notes)
  values ('Nour Bakery', 'EGP', 'deposit', 50, 'A bakery in Maadi: a logo and posts for Instagram')
  returning id into v_client;
  insert into public.projects (type, client_id, title, description, amount, currency, start_date, due_date,
                               actual_payment_date, status)
  values ('freelance', v_client, 'Logo and social media kit', 'Logo, three post templates and brand colours',
          6000, 'EGP', t - 30, t - 5, t - 4, 'paid')
  returning id into v_project;

  -- a bill group: the internet line and the router rental, each paid on its own date
  insert into public.recurring_items (name, plan, amount, currency, category_id, frequency, "interval", start_date,
                                      next_due_date, status, group_name)
  values ('Internet', 'Home internet', 750, 'EGP', (c->>'expense:Internet')::uuid, 'monthly', 1, t - 60,
          public.next_occurrence(t - 60, t - 1, 'monthly', 1), 'active', 'Home internet')
  returning id into v_net;
  insert into public.recurring_items (name, amount, currency, category_id, frequency, "interval", start_date,
                                      next_due_date, status, group_name)
  values ('Router rental', 50, 'EGP', (c->>'expense:Internet')::uuid, 'monthly', 1, t - 50,
          public.next_occurrence(t - 50, t - 1, 'monthly', 1), 'active', 'Home internet');
  insert into public.recurring_items (name, plan, amount, currency, category_id, frequency, "interval", start_date,
                                      next_due_date, status)
  values ('Gym', 'Monthly membership', 600, 'EGP', (c->>'expense:Personal')::uuid, 'monthly', 1, t - 45,
          public.next_occurrence(t - 45, t - 1, 'monthly', 1), 'active')
  returning id into v_gym;

  -- Expenses (completed), two salaries and the freelance payment, then the salary due soon and this month's bill
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id,
                                   status, wallet_id, person_id)
  values
    ('expense', 1450, 'EGP', (c->>'expense:Groceries')::uuid, t - 52, 'Supermarket weekly shop', 'manual', null, 'completed', v_bank, null),
    ('expense', 380.50, 'EGP', (c->>'expense:Groceries')::uuid, t - 37, 'Supermarket top-up', 'manual', null, 'completed', v_cash, null),
    ('expense', 1212.75, 'EGP', (c->>'expense:Groceries')::uuid, t - 22, 'Supermarket weekly shop', 'manual', null, 'completed', v_bank, null),
    ('expense', 165, 'EGP', (c->>'expense:Groceries')::uuid, t - 8, 'Fruit and vegetables', 'manual', null, 'completed', v_cash, null),
    ('expense', 85, 'EGP', (c->>'expense:Food')::uuid, t - 50, 'Koshary place', 'manual', null, 'completed', v_cash, null),
    ('expense', 245, 'EGP', (c->>'expense:Food')::uuid, t - 27, 'Food delivery order', 'manual', null, 'completed', v_bank, null),
    ('expense', 120, 'EGP', (c->>'expense:Food')::uuid, t - 5, 'Coffee with friends', 'manual', null, 'completed', v_cash, null),
    ('expense', 95, 'EGP', (c->>'expense:Transportation')::uuid, t - 47, 'Ride to work', 'manual', null, 'completed', v_voda, null),
    ('expense', 500, 'EGP', (c->>'expense:Transportation')::uuid, t - 19, 'Fuel', 'manual', null, 'completed', v_cash, null),
    ('expense', 110, 'EGP', (c->>'expense:Transportation')::uuid, t - 12, 'Ride to work', 'manual', null, 'completed', v_voda, null),
    ('expense', 480, 'EGP', (c->>'expense:Utilities')::uuid, t - 28, 'Electricity bill', 'manual', null, 'completed', v_bank, null),
    ('expense', 135, 'EGP', (c->>'expense:Utilities')::uuid, t - 33, 'Water bill', 'manual', null, 'completed', v_cash, null),
    ('expense', 350, 'EGP', (c->>'expense:Maintenance')::uuid, t - 24, 'AC service', 'manual', null, 'completed', v_bank, null),
    ('expense', 265.50, 'EGP', (c->>'expense:Pharmacy')::uuid, t - 16, 'Vitamins and cough syrup', 'manual', null, 'completed', v_cash, null),
    ('expense', 150, 'EGP', (c->>'expense:Personal')::uuid, t - 10, 'Haircut', 'manual', null, 'completed', v_bank, null),
    ('expense', 420, 'EGP', (c->>'expense:Shopping')::uuid, t - 9, 'School uniform', 'manual', null, 'completed', v_bank, v_layla),
    ('expense', 90, 'EGP', (c->>'expense:Home')::uuid, t - 3, 'Cleaning supplies', 'manual', null, 'completed', v_cash, null),
    ('expense', 750, 'EGP', (c->>'expense:Internet')::uuid, t - 30, 'Internet', 'recurring', v_net, 'completed', v_bank, null),
    ('expense', 600, 'EGP', (c->>'expense:Personal')::uuid, t - 15, 'Gym', 'recurring', v_gym, 'completed', v_bank, null),
    ('income', 18500, 'EGP', (c->>'income:Salary')::uuid, t - 55, 'Salary', 'manual', null, 'completed', v_bank, null),
    ('income', 18500, 'EGP', (c->>'income:Salary')::uuid, t - 25, 'Salary', 'manual', null, 'completed', v_bank, null),
    ('income', 6000, 'EGP', (c->>'income:Freelance')::uuid, t - 4, 'Logo and social media kit', 'freelance', v_project, 'completed', v_bank, null),
    ('income', 18500, 'EGP', (c->>'income:Salary')::uuid, t + 5, 'Salary', 'manual', null, 'planned', v_bank, null),
    ('expense', 520, 'EGP', (c->>'expense:Utilities')::uuid, t + 3, 'Electricity bill', 'manual', null, 'pending', v_bank, null);

  -- Moving money between wallets: a top-up, an ATM withdrawal, and two savings transfers into the piggy goal
  insert into public.transfers (from_wallet_id, to_wallet_id, amount, date, note)
  values (v_bank, v_voda, 1500, t - 20, 'Top up Vodafone Cash'),
         (v_bank, v_cash, 2000, t - 15, 'ATM withdrawal'),
         (v_bank, v_piggy, 3000, t - 30, 'Summer trip savings'),
         (v_bank, v_piggy, 2000, t - 9, 'Summer trip savings');

  -- Loans: money lent to Ahmed (one part paid back) and borrowed from Sara
  insert into public.loans (direction, person, amount, date, due_date, wallet_id, note)
  values ('lent', 'Ahmed', 2000, t - 35, t + 25, v_bank, 'For his car repair')
  returning id into v_ahmed;
  insert into public.loans (direction, person, amount, date, due_date, wallet_id, note)
  values ('borrowed', 'Sara', 1500, t - 18, t + 40, v_voda, 'Eid expenses');
  insert into public.loan_payments (loan_id, amount, date, wallet_id, note)
  values (v_ahmed, 500, t - 10, v_bank, 'First part back');

  -- Tasks: one overdue, one done, one repeating
  insert into public.tasks (title, category, priority, frequency, due_date, anchor_date, completed, completed_at)
  values ('Renew car insurance', 'Car', 'high', 'once', t - 3, null, false, null),
         ('Book the dentist for Layla', 'Family', 'medium', 'once', t + 6, null, false, null),
         ('Call the plumber about the kitchen tap', 'Home', 'medium', 'once', t - 2, null, true, now() - interval '2 days'),
         ('Water the plants', 'Home', 'low', 'weekly', t + 1, t + 1, false, null);

  insert into public.shopping_items (name, category, quantity, estimated_price, priority, due_date, person_id)
  values ('Laundry detergent', 'Home', 2, 180, 'medium', t + 4, null),
         ('School shoes', 'Clothes', 1, 650, 'high', t + 10, v_layla),
         ('Olive oil 1 L', 'Groceries', 3, 180, 'medium', t + 3, null);

  insert into public.notes (title, content, category, reminder_date)
  values ('Birthday ideas for Layla', 'Small party at home, a cake from the bakery on the corner, invite the cousins.',
          'Family', t + 20);

  -- A car with four fill-ups: two full tanks with km, so km per liter shows (car stage 1)
  insert into public.cars (name, make, model, year, plate, color, fuel_type, tank_liters, person_id, license_ends,
                           insurance_ends, service_every_km, service_every_months, last_service_date, last_service_km)
  values ('Kia Cerato', 'Kia', 'Cerato', 2019, 'ق ط ر 1234', 'Silver', '92', 50, v_layla, t + 20,
          t + 200, 10000, 6, t - 55, 37500)
  returning id into v_car;
  perform public.save_fill_up(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'filled_at', ((t - 38) + time '09:30')::timestamptz,
    'day', t - 38, 'fuel_type', '92', 'liters', 40, 'price_per_liter', 22.25, 'fuel_cost', 890, 'full_tank', true, 'odometer', 41200,
    'attendant_tip', 10, 'windshield_tip', 5, 'fuel_wallet_id', v_bank, 'tips_wallet_id', v_cash,
    'fuel_label', 'Fuel 92 · 40 L', 'tips_label', 'Fuel tips'));
  perform public.save_fill_up(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'filled_at', ((t - 27) + time '18:10')::timestamptz,
    'day', t - 27, 'fuel_type', '92', 'liters', 13.48, 'price_per_liter', 22.25, 'fuel_cost', 300, 'full_tank', false, 'odometer', null,
    'attendant_tip', 10, 'windshield_tip', 5, 'fuel_wallet_id', v_voda, 'tips_wallet_id', v_cash,
    'fuel_label', 'Fuel 92 · 13.48 L', 'tips_label', 'Fuel tips'));
  perform public.save_fill_up(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'filled_at', ((t - 15) + time '08:45')::timestamptz,
    'day', t - 15, 'fuel_type', '92', 'liters', 30, 'price_per_liter', 22.25, 'fuel_cost', 667.5, 'full_tank', true, 'odometer', 41760,
    'attendant_tip', 10, 'windshield_tip', 5, 'fuel_wallet_id', v_bank, 'tips_wallet_id', v_cash,
    'fuel_label', 'Fuel 92 · 30 L', 'tips_label', 'Fuel tips'));
  perform public.save_fill_up(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'filled_at', ((t - 4) + time '20:20')::timestamptz,
    'day', t - 4, 'fuel_type', '92', 'liters', 17.98, 'price_per_liter', 22.25, 'fuel_cost', 400, 'full_tank', false, 'odometer', 41900,
    'attendant_tip', 10, 'windshield_tip', 5, 'fuel_wallet_id', v_cash, 'tips_wallet_id', v_cash,
    'fuel_label', 'Fuel 92 · 17.98 L', 'tips_label', 'Fuel tips'));
  -- Two other car costs (car stage 2): the last service and a wash
  perform public.save_car_cost(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'type', 'service', 'amount', 1450,
    'day', t - 55, 'odometer', 37500, 'wallet_id', v_bank, 'label', 'Car · Oil change / service'));
  perform public.save_car_cost(jsonb_build_object('id', gen_random_uuid(), 'car_id', v_car, 'type', 'wash', 'amount', 100,
    'day', t - 6, 'odometer', null, 'wallet_id', v_cash, 'label', 'Car · Wash'));
end $$;
