-- A salary's first payday amount: income only, more than zero, kept through Mark received.
reset role;
insert into auth.users (id, email) values ('e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4', 'fa@example.test');
set role authenticated;
select set_config('request.jwt.claim.sub', 'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4', false);
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date, first_amount)
  values ('income', 'work', 'Massar', 15000, 'EGP', '2026-12-31', '2026-12-31', 7258.06) returning id) select chk.keep('fa', id) from s;
select chk.eq('a salary keeps its first payday amount', (select first_amount::text from public.recurring_items where id = chk.id('fa')), '7258.06');
select chk.err('zero is refused',
  format('update public.recurring_items set first_amount = 0 where id = %L', chk.id('fa')), 'check constraint');
select chk.err('a bill cannot have one',
  $$insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date, first_amount)
    values ('work', 'VPS', 6.4, 'USD', '2026-12-02', '2026-12-02', 3)$$, 'recurring_items_first_amount_income');
select public.pay_recurring(chk.id('fa'), 7258.06, '2026-12-31');
select chk.eq('Mark received moves on and keeps the anchor and the amount',
  (select next_due_date || '|' || start_date || '|' || first_amount from public.recurring_items where id = chk.id('fa')),
  '2027-01-31|2026-12-31|7258.06');
reset role;
