-- A job left keeps its salary with a reason; only an income item that stopped can carry one.
-- Uses the user from 190_salary_advance_checks.sql.
set role authenticated;
select set_config('request.jwt.claim.sub', 'dededede-dede-4ede-8ede-dededededede', false);
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date)
  values ('income', 'work', 'Initech', 6000, 'EGP', '2026-11-03', '2027-01-03') returning id) select chk.keep('pj', id) from s;

update public.recurring_items set status = 'cancelled', end_date = '2026-12-01', end_reason = 'laid_off' where id = chk.id('pj');
select chk.eq('a job left keeps its reason, last day and status',
  (select end_reason || '|' || end_date || '|' || status from public.recurring_items where id = chk.id('pj')),
  'laid_off|2026-12-01|cancelled');
select chk.err('an unknown reason is refused',
  format('update public.recurring_items set end_reason = %L where id = %L', 'bored', chk.id('pj')), 'check constraint');
select chk.err('a job made active again must drop its reason',
  format('update public.recurring_items set status = %L where id = %L', 'active', chk.id('pj')), 'recurring_items_end_reason_income');
update public.recurring_items set status = 'active', end_reason = null, end_date = null where id = chk.id('pj');
select chk.eq('back at the job: active, no reason', (select status || '|' || coalesce(end_reason, '-') from public.recurring_items where id = chk.id('pj')), 'active|-');

-- left before its schedule's anchor day: the app moves the anchor back to the last day
with s as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date)
  values ('income', 'work', 'Late', 6000, 'EGP', '2026-12-10', '2027-01-10') returning id) select chk.keep('pjl', id) from s;
select chk.err('a last day before the anchor alone is refused',
  format('update public.recurring_items set status = %L, end_date = %L where id = %L', 'cancelled', '2026-12-01', chk.id('pjl')), 'check constraint');
update public.recurring_items set status = 'cancelled', end_date = '2026-12-01', start_date = '2026-12-01', end_reason = 'resigned'
  where id = chk.id('pjl');
select chk.eq('with the anchor moved back it is saved', (select end_reason || '|' || start_date from public.recurring_items where id = chk.id('pjl')),
  'resigned|2026-12-01');

with b as (insert into public.recurring_items (type, kind, name, amount, currency, start_date, next_due_date, status)
  values ('expense', 'personal', 'Gym', 500, 'EGP', '2026-11-03', '2026-12-03', 'cancelled') returning id) select chk.keep('pjb', id) from b;
select chk.err('a bill cannot carry a job reason',
  format('update public.recurring_items set end_reason = %L where id = %L', 'other', chk.id('pjb')), 'recurring_items_end_reason_income');
reset role;
