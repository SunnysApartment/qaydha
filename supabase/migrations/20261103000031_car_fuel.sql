-- Car and fuel ("عبي بنزين"), stage 1: cars, fill-ups and the account's fuel price list.
-- A fill-up's fuel cost is one expense line (source 'fuel') and its tips another ('fuel_tips', only while above 0), both
-- found by source_id = the fill-up's id: saving the same fill-up again (an offline replay) changes nothing, and wallets
-- move exactly as with any other expense.

-- ───────── cars
create table public.cars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (btrim(name) <> ''),
  make text,
  model text,
  year int check (year between 1950 and 2100),
  plate text,
  color text,
  fuel_type text not null default '92' check (fuel_type in ('80','92','95')),
  tank_liters numeric(6,1) check (tank_liters > 0),
  person_id uuid references public.people on delete set null,  -- who drives it
  photo_path text check (photo_path is null or split_part(photo_path, '/', 1) = user_id::text),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.cars (user_id, sort_order);
create index on public.cars (person_id);

-- ───────── fill-ups: each keeps the price it was saved with, so a later price change never touches it
create table public.fill_ups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  car_id uuid not null references public.cars on delete restrict,
  filled_at timestamptz not null default now(),
  day date not null,  -- the fill-up's date where the user is, used for its expense lines and the month totals
  fuel_type text not null check (fuel_type in ('80','92','95')),
  liters numeric(8,2) not null check (liters > 0),
  price_per_liter numeric(8,2) not null check (price_per_liter > 0),
  fuel_cost numeric(14,2) not null check (fuel_cost > 0),
  full_tank boolean not null default false,
  odometer int check (odometer >= 0),
  attendant_tip numeric(14,2) not null default 0 check (attendant_tip >= 0),
  windshield_tip numeric(14,2) not null default 0 check (windshield_tip >= 0),
  fuel_wallet_id uuid references public.wallets on delete restrict,
  tips_wallet_id uuid references public.wallets on delete restrict,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.fill_ups (user_id, day);
create index on public.fill_ups (car_id, filled_at);
create index on public.fill_ups (fuel_wallet_id);
create index on public.fill_ups (tips_wallet_id);

-- ───────── the account's price list: a change is a new row from a date, so the history stays
create table public.fuel_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  fuel_type text not null check (fuel_type in ('80','92','95')),
  price numeric(8,2) not null check (price > 0),
  effective_from date not null,
  created_at timestamptz not null default now(),
  unique (user_id, fuel_type, effective_from)
);

create trigger cars_updated_at before update on public.cars
  for each row execute function public.set_updated_at();
create trigger fill_ups_updated_at before update on public.fill_ups
  for each row execute function public.set_updated_at();
alter table public.cars enable row level security;
alter table public.fill_ups enable row level security;
alter table public.fuel_prices enable row level security;
create policy "owner access" on public.cars for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "owner access" on public.fill_ups for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "owner access" on public.fuel_prices for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- the driver, the car and the wallets named on a row must be the caller's (RLS checks user_id only; foreign keys ignore RLS)
create trigger cars_person_owned before insert or update of person_id on public.cars
  for each row execute function public.check_row_person();

create or replace function public.check_row_fill_up()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if not exists (select 1 from public.cars where id = new.car_id) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(new.fuel_wallet_id);
  perform public.check_wallet_owned(new.tips_wallet_id);
  return new;
end $$;
create trigger fill_ups_refs_owned before insert or update of car_id, fuel_wallet_id, tips_wallet_id on public.fill_ups
  for each row execute function public.check_row_fill_up();
revoke execute on function public.check_row_fill_up() from public, anon, authenticated;

-- ───────── the expense lines
alter table public.transactions drop constraint transactions_source_type_check;
alter table public.transactions add constraint transactions_source_type_check check (source_type in
  ('manual','recurring','salla','freelance','gam3ya','shopping','pharmacy','fee','fuel','fuel_tips'));
-- one fuel line and one tips line per fill-up, even if two saves of it race
create unique index transactions_one_fuel_line on public.transactions (source_type, source_id)
  where source_type in ('fuel','fuel_tips');

-- The account's "Fuel" expense category (any letter case, or «بنزين»), made on the first fill-up.
create or replace function public.fuel_category()
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid;
begin
  select id into cid from public.categories
  where type = 'expense' and lower(btrim(name)) in ('fuel', 'بنزين') order by sort_order limit 1;
  if cid is null then
    insert into public.categories (name, type, sort_order) values ('Fuel', 'expense', 15) returning id into cid;
  end if;
  return cid;
end $$;
revoke execute on function public.fuel_category() from public, anon;
grant execute on function public.fuel_category() to authenticated;

-- Saves a fill-up (new or changed) and keeps its lines in step. The labels come from the app, in the user's language.
create or replace function public.save_fill_up(f jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  fid uuid := nullif(f->>'id', '')::uuid;
  v_car uuid := nullif(f->>'car_id', '')::uuid;
  v_at timestamptz := coalesce(nullif(f->>'filled_at', '')::timestamptz, now());
  v_day date := (f->>'day')::date;
  v_odo int := nullif(f->>'odometer', '')::int;
  v_fw uuid := nullif(f->>'fuel_wallet_id', '')::uuid;
  v_tw uuid := nullif(f->>'tips_wallet_id', '')::uuid;
  v_cost numeric := (f->>'fuel_cost')::numeric;
  v_att numeric := coalesce(nullif(f->>'attendant_tip', '')::numeric, 0);
  v_wind numeric := coalesce(nullif(f->>'windshield_tip', '')::numeric, 0);
  cat uuid;
begin
  if fid is null then raise exception 'fill-up id missing'; end if;
  if coalesce((select base_currency from public.settings limit 1), 'EGP') <> 'EGP' then raise exception 'fuel needs EGP'; end if;
  if not exists (select 1 from public.cars where id = v_car) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(v_fw);
  perform public.check_wallet_owned(v_tw);
  if v_odo is not null then
    if exists (select 1 from public.fill_ups where car_id = v_car and id <> fid and odometer is not null
               and filled_at < v_at and odometer > v_odo) then
      raise exception 'odometer lower than an earlier fill-up';
    end if;
    if exists (select 1 from public.fill_ups where car_id = v_car and id <> fid and odometer is not null
               and filled_at > v_at and odometer < v_odo) then
      raise exception 'odometer higher than a later fill-up';
    end if;
  end if;

  insert into public.fill_ups (id, car_id, filled_at, day, fuel_type, liters, price_per_liter, fuel_cost, full_tank, odometer,
                               attendant_tip, windshield_tip, fuel_wallet_id, tips_wallet_id, notes)
  values (fid, v_car, v_at, v_day, f->>'fuel_type', (f->>'liters')::numeric, (f->>'price_per_liter')::numeric, v_cost,
          coalesce((f->>'full_tank')::boolean, false), v_odo, v_att, v_wind, v_fw, v_tw, nullif(btrim(f->>'notes'), ''))
  on conflict (id) do update set
    car_id = excluded.car_id, filled_at = excluded.filled_at, day = excluded.day, fuel_type = excluded.fuel_type,
    liters = excluded.liters, price_per_liter = excluded.price_per_liter, fuel_cost = excluded.fuel_cost,
    full_tank = excluded.full_tank, odometer = excluded.odometer, attendant_tip = excluded.attendant_tip,
    windshield_tip = excluded.windshield_tip, fuel_wallet_id = excluded.fuel_wallet_id,
    tips_wallet_id = excluded.tips_wallet_id, notes = excluded.notes;

  cat := public.fuel_category();
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
  values ('expense', v_cost, 'EGP', cat, v_day, f->>'fuel_label', 'fuel', fid, 'completed', v_fw)
  on conflict (source_type, source_id) where source_type in ('fuel','fuel_tips') do update set
    amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
    description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;

  if v_att + v_wind > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', v_att + v_wind, 'EGP', cat, v_day, f->>'tips_label', 'fuel_tips', fid, 'completed', v_tw)
    on conflict (source_type, source_id) where source_type in ('fuel','fuel_tips') do update set
      amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
      description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;
  else
    delete from public.transactions where source_type = 'fuel_tips' and source_id = fid;
  end if;
  return fid;
end $$;
revoke execute on function public.save_fill_up(jsonb) from public, anon;
grant execute on function public.save_fill_up(jsonb) to authenticated;

-- deleting a fill-up deletes its lines, so the wallets go back
create or replace function public.delete_fill_up_rows()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions where source_type in ('fuel','fuel_tips') and source_id = old.id;
  return old;
end $$;
create trigger fill_ups_delete_rows before delete on public.fill_ups
  for each row execute function public.delete_fill_up_rows();
revoke execute on function public.delete_fill_up_rows() from public, anon, authenticated;

-- ───────── official prices: one shared table every signed-in user reads; only the daily read below writes it.
-- Nothing here changes an account's own prices: the app offers "Use these prices" and the user decides.
create table public.official_fuel_prices (
  fuel_type text primary key check (fuel_type in ('80','92','95')),
  price numeric(8,2) not null check (price > 0),
  fetched_at timestamptz not null default now()  -- when the ministry page was last read successfully
);
alter table public.official_fuel_prices enable row level security;
create policy "signed in reads" on public.official_fuel_prices for select to authenticated using (true);
revoke all on public.official_fuel_prices from anon, authenticated;
grant select on public.official_fuel_prices to authenticated;

-- The English home page's table (rows like <td>Gasoline 92</td><td>22.25</td>). All three must be there and look
-- like prices (5–200 EGP), otherwise nothing is written: a changed page never brings wrong prices in.
create or replace function public.apply_official_fuel_prices(html text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  m text[];
  got jsonb := '{}';
begin
  for m in select regexp_matches(coalesce(html, ''), '<td>\s*Gasoline\s+(80|92|95)\s*</td>\s*<td>\s*([0-9]+(\.[0-9]+)?)\s*</td>', 'gi') loop
    if m[2]::numeric < 5 or m[2]::numeric > 200 then return 0; end if;
    got := got || jsonb_build_object(m[1], m[2]::numeric);
  end loop;
  if not (got ? '80' and got ? '92' and got ? '95') then return 0; end if;
  insert into public.official_fuel_prices (fuel_type, price, fetched_at)
  select key, value::numeric, now() from jsonb_each_text(got)
  on conflict (fuel_type) do update set price = excluded.price, fetched_at = excluded.fetched_at;
  return 3;
end $$;
revoke execute on function public.apply_official_fuel_prices(text) from public, anon, authenticated;

-- The daily read. At most once an hour; a failure keeps the last good prices and says why.
create or replace function public.refresh_fuel_prices()
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  last timestamptz := (select max(fetched_at) from public.official_fuel_prices);
  res record;
begin
  if last > now() - interval '1 hour' then
    return jsonb_build_object('ok', true, 'fetched_at', last, 'skipped', true);
  end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT', '10');
  select status, content into res from http_get('https://www.petroleum.gov.eg/en/Pages/HomePage.aspx');
  if res.status <> 200 then
    return jsonb_build_object('ok', false, 'fetched_at', last, 'error', 'status ' || res.status);
  end if;
  if public.apply_official_fuel_prices(res.content) = 0 then
    return jsonb_build_object('ok', false, 'fetched_at', last, 'error', 'prices not found');
  end if;
  return jsonb_build_object('ok', true, 'fetched_at', now());
exception when others then
  return jsonb_build_object('ok', false, 'fetched_at', last, 'error', sqlerrm);
end $$;
revoke execute on function public.refresh_fuel_prices() from public, anon, authenticated;

-- web access and the daily job, where the database has them (Supabase does; the local test copy doesn't)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'http') then
    create extension if not exists http with schema extensions;
    perform public.refresh_fuel_prices();  -- first prices now, not tomorrow
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.unschedule(jobid) from cron.job where jobname = 'fuel-daily';
    perform cron.schedule('fuel-daily', '15 6 * * *', 'select public.refresh_fuel_prices()');  -- 8:15 in Cairo
  end if;
end $$;

-- ───────── the demo: the same sample data as before (20261102000028_demo.sql), now with a car and four fill-ups;
-- Reset demo empties the car rows first, since fill-ups hold on to wallets.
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

  insert into public.recurring_items (name, plan, amount, currency, category_id, frequency, "interval", start_date,
                                      next_due_date, status)
  values ('Internet', 'Home internet', 750, 'EGP', (c->>'expense:Internet')::uuid, 'monthly', 1, t - 60,
          public.next_occurrence(t - 60, t - 1, 'monthly', 1), 'active')
  returning id into v_net;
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
  insert into public.cars (name, make, model, year, plate, color, fuel_type, tank_liters, person_id)
  values ('Kia Cerato', 'Kia', 'Cerato', 2019, 'ق ط ر 1234', 'Silver', '92', 50, v_layla)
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
end $$;
