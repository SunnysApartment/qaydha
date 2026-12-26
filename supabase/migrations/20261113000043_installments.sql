-- Installments (أقساط): something paid monthly, like a phone on valU, a card plan, a bank loan or paying a person back.
-- The plan is a row in installments. Each payment is an expense line (source 'installment_payment', source_id = the plan,
-- plan_seq = its number): unpaid ones are planned lines, so every money total already counts them, and paying one anywhere
-- pays the installment. A down payment paid from a wallet is one paid line ('installment_down'). Borrowed money (a bank
-- loan, or money a person lent) can go into a wallet as a wallet move in the app, never as income; each payment pays back
-- an equal share of it (loan_part), and only the rest of the payment counts as spending.

create table public.installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('shop','card','bank','person')),
  paid_to text,
  monthly_amount numeric(14,2) not null check (monthly_amount > 0),
  currency text not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  payments int not null check (payments between 1 and 600),
  first_date date not null,  -- the first payment still to pay: with already_paid > 0, the next one
  already_paid int not null default 0 check (already_paid >= 0 and already_paid < payments),
  down_payment numeric(14,2) check (down_payment > 0),
  cash_price numeric(14,2) check (cash_price > 0),
  loan_amount numeric(14,2) check (loan_amount > 0),
  loan_wallet_id uuid references public.wallets on delete restrict,
  started_on date not null default current_date,  -- the day it was bought or borrowed: the down payment and loan money's date
  category_id uuid references public.categories on delete set null,
  notes text,
  paid_off_on date,  -- "Pay the rest": paid off early that day
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cash_price is null or kind in ('shop','card')),
  check (loan_amount is null or kind in ('bank','person')),
  check (kind <> 'bank' or loan_amount is not null),
  check (loan_wallet_id is null or loan_amount is not null)
);
create index on public.installments (user_id);
create index on public.installments (loan_wallet_id);
create index on public.installments (category_id);
create trigger installments_updated_at before update on public.installments
  for each row execute function public.set_updated_at();
alter table public.installments enable row level security;
create policy "owner access" on public.installments for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- the category and the wallet named on a row must be the caller's (RLS checks user_id only; foreign keys ignore RLS)
create or replace function public.check_row_installment()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.category_id is not null and not exists (select 1 from public.categories where id = new.category_id) then
    raise exception 'category not found';
  end if;
  perform public.check_wallet_owned(new.loan_wallet_id);
  return new;
end $$;
create trigger installments_refs_owned before insert or update of category_id, loan_wallet_id on public.installments
  for each row execute function public.check_row_installment();
revoke execute on function public.check_row_installment() from public, anon, authenticated;

-- ───────── the lines
alter table public.transactions
  add column plan_seq int,
  add column loan_part numeric(14,2);
alter table public.transactions drop constraint transactions_source_type_check;
alter table public.transactions add constraint transactions_source_type_check check (source_type in
  ('manual','recurring','salla','freelance','gam3ya','shopping','pharmacy','fee','fuel','fuel_tips','car','home_bill',
   'installment_payment','installment_down'));
alter table public.transactions add constraint transactions_plan_seq check ((source_type = 'installment_payment') = (plan_seq is not null));
alter table public.transactions add constraint transactions_loan_part check
  (loan_part is null or (source_type = 'installment_payment' and loan_part >= 0));
alter table public.transactions add constraint transactions_installment_status check
  (source_type <> 'installment_payment' or status in ('planned','completed'));
alter table public.transactions add constraint transactions_installment_down_paid check
  (source_type <> 'installment_down' or status = 'completed');
create unique index transactions_one_installment_down on public.transactions (source_id) where source_type = 'installment_down';

-- The account's "Installments" expense category (any letter case, or in Arabic), made on the first installment if it's gone.
create or replace function public.installments_category()
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid;
begin
  select id into cid from public.categories
  where type = 'expense' and lower(btrim(name)) in ('installments', 'أقساط', 'الأقساط') order by sort_order limit 1;
  if cid is null then
    insert into public.categories (name, type, sort_order) values ('Installments', 'expense', 17) returning id into cid;
  end if;
  return cid;
end $$;
revoke execute on function public.installments_category() from public, anon;
grant execute on function public.installments_category() to authenticated;

-- What payment `seq` of `n` pays back of a loan: an equal share, the last one what's left, so they add up to the loan.
create or replace function public.installment_share(loan numeric, n int, seq int)
returns numeric
language sql immutable set search_path = public as $$
  select case when loan is null then null
              when seq < n then round(loan / n, 2)
              else loan - round(loan / n, 2) * (n - 1) end
$$;
revoke execute on function public.installment_share(numeric, int, int) from public, anon;
grant execute on function public.installment_share(numeric, int, int) to authenticated;

-- Puts a plan's payment lines in step with it. Paid payments come first, numbered after the ones paid before the app;
-- the unpaid rows there are become the payments still to come (none once paid off), each on its date and at the monthly
-- amount, and missing ones are added. Rows are reused, never remade, so saving the same plan again changes nothing.
create or replace function public.installment_lines(pid uuid)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  p public.installments;
  made int;
  open_rows int;
begin
  select * into p from public.installments where id = pid for update;
  if not found then raise exception 'installment not found'; end if;

  with c as (
    select id, p.already_paid + row_number() over (order by plan_seq, date, id) as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'completed')
  update public.transactions t set plan_seq = c.seq from c where t.id = c.id and t.plan_seq <> c.seq;
  select p.already_paid + count(*) into made
  from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'completed';

  with u as (
    select id, made + row_number() over (order by plan_seq, date, id) as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned')
  delete from public.transactions t using u where t.id = u.id and (p.paid_off_on is not null or u.seq > p.payments);

  with u as (
    select id, (made + row_number() over (order by plan_seq, date, id))::int as seq
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned'),
  w as (
    select u.id, u.seq, (p.first_date + make_interval(months => u.seq - p.already_paid - 1))::date as d,
           public.installment_share(p.loan_amount, p.payments, u.seq) as share
    from u)
  update public.transactions t set plan_seq = w.seq, amount = p.monthly_amount, currency = p.currency, date = w.d, loan_part = w.share
  from w
  where t.id = w.id and (t.plan_seq, t.amount, t.currency, t.date, t.loan_part) is distinct from (w.seq, p.monthly_amount, p.currency, w.d, w.share);

  if p.paid_off_on is null then
    select count(*) into open_rows
    from public.transactions where source_type = 'installment_payment' and source_id = pid and status = 'planned';
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status,
                                     plan_seq, loan_part)
    select 'expense', p.monthly_amount, p.currency, p.category_id, (p.first_date + make_interval(months => s - p.already_paid - 1))::date,
           p.name || ' · ' || s || '/' || p.payments, 'installment_payment', pid, 'planned', s,
           public.installment_share(p.loan_amount, p.payments, s)
    from generate_series(made + open_rows + 1, p.payments) s;
  end if;

  update public.transactions set description = p.name || ' · ' || plan_seq || '/' || p.payments, category_id = p.category_id
  where source_type = 'installment_payment' and source_id = pid
    and (description, category_id) is distinct from (p.name || ' · ' || plan_seq || '/' || p.payments, p.category_id);
end $$;
revoke execute on function public.installment_lines(uuid) from public, anon;
grant execute on function public.installment_lines(uuid) to authenticated;

-- Saves an installment (new or changed) with its down payment line and its payments. A new one goes in "Installments"
-- unless a category is given; a changed one keeps the category given, even none. The down payment's label comes from
-- the app, in the user's language.
create or replace function public.save_installment(p jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  pid uuid := nullif(p->>'id', '')::uuid;
  v_name text := btrim(p->>'name');
  v_base text := coalesce((select base_currency from public.settings limit 1), 'EGP');
  v_currency text := coalesce(nullif(p->>'currency', ''), v_base);
  v_loan_wallet uuid := nullif(p->>'loan_wallet_id', '')::uuid;
  v_down numeric := nullif(p->>'down_payment', '')::numeric;
  v_down_wallet uuid := nullif(p->>'down_wallet_id', '')::uuid;
  v_category uuid := nullif(p->>'category_id', '')::uuid;
  v_started date := coalesce(nullif(p->>'started_on', '')::date, current_date);
begin
  if pid is null then raise exception 'installment id missing'; end if;
  -- wallet moves are in the base currency, so loan money goes into a wallet only in it
  if v_loan_wallet is not null and v_currency <> v_base then raise exception 'loan money needs the base currency'; end if;
  perform 1 from public.installments where id = pid for update;
  if not found then v_category := coalesce(v_category, public.installments_category()); end if;

  insert into public.installments (id, name, kind, paid_to, monthly_amount, currency, payments, first_date, already_paid,
                                   down_payment, cash_price, loan_amount, loan_wallet_id, started_on, category_id, notes)
  values (pid, v_name, p->>'kind', nullif(btrim(p->>'paid_to'), ''), (p->>'monthly_amount')::numeric, v_currency,
          (p->>'payments')::int, (p->>'first_date')::date, coalesce(nullif(p->>'already_paid', '')::int, 0), v_down,
          nullif(p->>'cash_price', '')::numeric, nullif(p->>'loan_amount', '')::numeric, v_loan_wallet, v_started, v_category,
          nullif(btrim(p->>'notes'), ''))
  on conflict (id) do update set
    name = excluded.name, kind = excluded.kind, paid_to = excluded.paid_to, monthly_amount = excluded.monthly_amount,
    currency = excluded.currency, payments = excluded.payments, first_date = excluded.first_date,
    already_paid = excluded.already_paid, down_payment = excluded.down_payment, cash_price = excluded.cash_price,
    loan_amount = excluded.loan_amount, loan_wallet_id = excluded.loan_wallet_id, started_on = excluded.started_on,
    category_id = excluded.category_id, notes = excluded.notes;

  if (select payments < already_paid + (select count(*) from public.transactions
                                         where source_type = 'installment_payment' and source_id = pid and status = 'completed')
      from public.installments where id = pid) then
    raise exception 'fewer payments than paid';
  end if;

  if v_down is not null and v_down_wallet is not null then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', v_down, v_currency, v_category, v_started,
            v_name || ' · ' || coalesce(nullif(btrim(p->>'down_label'), ''), 'Down payment'), 'installment_down', pid, 'completed',
            v_down_wallet)
    on conflict (source_id) where source_type = 'installment_down' do update set
      amount = excluded.amount, currency = excluded.currency, category_id = excluded.category_id, date = excluded.date,
      description = excluded.description, wallet_id = excluded.wallet_id;
  else
    delete from public.transactions where source_type = 'installment_down' and source_id = pid;
  end if;

  perform public.installment_lines(pid);
  return pid;
end $$;
revoke execute on function public.save_installment(jsonb) from public, anon;
grant execute on function public.save_installment(jsonb) to authenticated;

-- "Pay the rest": one payment for what was really paid, which pays back what's left of the loan. The payments that were
-- left go, and the installment is paid off that day. Undoing that payment brings them back.
create or replace function public.pay_installment_rest(p_id uuid, p_amount numeric, p_date date, p_wallet_id uuid default null,
                                                       p_wallet_amount numeric default null)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  p public.installments;
  first_open uuid;
  loan_left numeric;
begin
  select * into p from public.installments where id = p_id for update;
  if not found then raise exception 'installment not found'; end if;
  if p.paid_off_on is not null then raise exception 'already paid off'; end if;
  select id into first_open from public.transactions
  where source_type = 'installment_payment' and source_id = p_id and status = 'planned' order by plan_seq limit 1;
  if first_open is null then raise exception 'nothing left to pay'; end if;
  perform public.check_wallet_owned(p_wallet_id);

  select sum(loan_part) into loan_left from public.transactions
  where source_type = 'installment_payment' and source_id = p_id and status = 'planned';
  update public.transactions set status = 'completed', amount = p_amount, date = p_date, wallet_id = p_wallet_id,
    wallet_amount = p_wallet_amount, loan_part = loan_left
  where id = first_open;
  update public.installments set paid_off_on = p_date where id = p_id;
  perform public.installment_lines(p_id);
end $$;
revoke execute on function public.pay_installment_rest(uuid, numeric, date, uuid, numeric) from public, anon;
grant execute on function public.pay_installment_rest(uuid, numeric, date, uuid, numeric) to authenticated;

-- A paid payment back to unpaid: its wallet goes back, and it takes its date, amount and loan share from the plan again.
-- Once paid off early, only that last payment can be undone, which undoes the payoff.
create or replace function public.undo_installment_payment(tx_id uuid)
returns void
language plpgsql security invoker set search_path = public as $$
declare
  tx public.transactions;
  p public.installments;
begin
  select * into tx from public.transactions
  where id = tx_id and source_type = 'installment_payment' and status = 'completed' for update;
  if not found then raise exception 'payment not found'; end if;
  select * into p from public.installments where id = tx.source_id for update;
  if not found then raise exception 'installment not found'; end if;
  if p.paid_off_on is not null then
    if tx.plan_seq < (select max(plan_seq) from public.transactions
                      where source_type = 'installment_payment' and source_id = p.id and status = 'completed') then
      raise exception 'undo the early payoff first';
    end if;
    update public.installments set paid_off_on = null where id = p.id;
  end if;
  update public.transactions set status = 'planned', wallet_id = null, wallet_amount = null where id = tx_id;
  perform public.installment_lines(p.id);
end $$;
revoke execute on function public.undo_installment_payment(uuid) from public, anon;
grant execute on function public.undo_installment_payment(uuid) to authenticated;

-- deleting an installment deletes its payments and its down payment, so the wallets go back
create or replace function public.delete_installment_rows()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  delete from public.transactions where source_type in ('installment_payment','installment_down') and source_id = old.id;
  return old;
end $$;
create trigger installments_delete_rows before delete on public.installments
  for each row execute function public.delete_installment_rows();
revoke execute on function public.delete_installment_rows() from public, anon, authenticated;

-- ───────── the demo: as in 20261107000040_home_bill_rules.sql, with two installments
create or replace function public.fill_demo()
returns void
language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  t date := current_date;  -- every sample date is relative to today
  v_this date := date_trunc('month', t)::date;
  v_last date := (date_trunc('month', t) - interval '1 month')::date;
  v_before date := (date_trunc('month', t) - interval '2 months')::date;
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
  v_phone uuid := gen_random_uuid();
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
  delete from public.installments where user_id = uid;  -- its lines go with it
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
  -- the salary, set up once and received in two parts each month (recurring income)
  insert into public.recurring_items (type, kind, name, amount, currency, category_id, frequency, "interval", start_date,
                                      next_due_date, status, group_name)
  values ('income', 'work', 'Part 1', 12000, 'EGP', (c->>'income:Salary')::uuid, 'monthly', 1, t + 5, t + 5, 'active', 'Salary'),
         ('income', 'work', 'Part 2', 6500, 'EGP', (c->>'income:Salary')::uuid, 'monthly', 1, t + 20, t + 20, 'active', 'Salary');

  -- Expenses (completed), two salaries and the freelance payment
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
    ('expense', 350, 'EGP', (c->>'expense:Maintenance')::uuid, t - 24, 'AC service', 'manual', null, 'completed', v_bank, null),
    ('expense', 265.50, 'EGP', (c->>'expense:Pharmacy')::uuid, t - 16, 'Vitamins and cough syrup', 'manual', null, 'completed', v_cash, null),
    ('expense', 150, 'EGP', (c->>'expense:Personal')::uuid, t - 10, 'Haircut', 'manual', null, 'completed', v_bank, null),
    ('expense', 420, 'EGP', (c->>'expense:Shopping')::uuid, t - 9, 'School uniform', 'manual', null, 'completed', v_bank, v_layla),
    ('expense', 90, 'EGP', (c->>'expense:Home')::uuid, t - 3, 'Cleaning supplies', 'manual', null, 'completed', v_cash, null),
    ('expense', 750, 'EGP', (c->>'expense:Internet')::uuid, t - 30, 'Internet', 'recurring', v_net, 'completed', v_bank, null),
    ('expense', 600, 'EGP', (c->>'expense:Personal')::uuid, t - 15, 'Gym', 'recurring', v_gym, 'completed', v_bank, null),
    ('income', 18500, 'EGP', (c->>'income:Salary')::uuid, t - 55, 'Salary', 'manual', null, 'completed', v_bank, null),
    ('income', 18500, 'EGP', (c->>'income:Salary')::uuid, t - 25, 'Salary', 'manual', null, 'completed', v_bank, null),
    ('income', 6000, 'EGP', (c->>'income:Freelance')::uuid, t - 4, 'Logo and social media kit', 'freelance', v_project, 'completed', v_bank, null);

  -- Home bills: the last two months of all three paid, this month's electricity not paid yet
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, status, wallet_id,
                                   bill_kind, bill_month, meter_reading)
  values
    ('expense', 455, 'EGP', (c->>'expense:Utilities')::uuid, t - 58, 'Electricity · ' || to_char(v_before, 'Mon YYYY'), 'home_bill',
     'completed', v_bank, 'electricity', v_before, 12565),
    ('expense', 120, 'EGP', (c->>'expense:Utilities')::uuid, t - 56, 'Water · ' || to_char(v_before, 'Mon YYYY'), 'home_bill',
     'completed', v_cash, 'water', v_before, null),
    ('expense', 90, 'EGP', (c->>'expense:Utilities')::uuid, t - 57, 'Gas · ' || to_char(v_before, 'Mon YYYY'), 'home_bill',
     'completed', v_cash, 'gas', v_before, null),
    ('expense', 95, 'EGP', (c->>'expense:Utilities')::uuid, t - 29, 'Gas · ' || to_char(v_last, 'Mon YYYY'), 'home_bill',
     'completed', v_cash, 'gas', v_last, null),
    ('expense', 480, 'EGP', (c->>'expense:Utilities')::uuid, t - 28, 'Electricity · ' || to_char(v_last, 'Mon YYYY'), 'home_bill',
     'completed', v_bank, 'electricity', v_last, 12840),
    ('expense', 135, 'EGP', (c->>'expense:Utilities')::uuid, t - 33, 'Water · ' || to_char(v_last, 'Mon YYYY'), 'home_bill',
     'completed', v_cash, 'water', v_last, null),
    ('expense', 520, 'EGP', (c->>'expense:Utilities')::uuid, t - 2, 'Electricity · ' || to_char(v_this, 'Mon YYYY'), 'home_bill',
     'planned', null, 'electricity', v_this, 13115);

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

  -- Installments: a phone on valU, partly paid, and an old car loan with 10 payments made before the app
  perform public.save_installment(jsonb_build_object('id', v_phone, 'name', 'Samsung A55', 'kind', 'shop', 'paid_to', 'valU',
    'monthly_amount', 1250, 'currency', 'EGP', 'payments', 12, 'first_date', t - 50, 'already_paid', 0,
    'down_payment', 2000, 'down_wallet_id', v_bank, 'down_label', 'Down payment', 'cash_price', 15500, 'started_on', t - 55));
  update public.transactions set status = 'completed', wallet_id = v_bank
  where source_type = 'installment_payment' and source_id = v_phone and plan_seq <= 2;
  perform public.save_installment(jsonb_build_object('id', gen_random_uuid(), 'name', 'Car loan', 'kind', 'bank', 'paid_to', 'CIB',
    'monthly_amount', 3200, 'currency', 'EGP', 'payments', 36, 'first_date', t + 12, 'already_paid', 10,
    'loan_amount', 100000, 'started_on', t - 300, 'down_label', 'Down payment'));
end $$;
