-- Home recurring bills: a third kind next to Personal and Work, for bills the household shares (Netflix, Shahid).
-- Bills only: a salary is Personal or Work. Own user.
reset role;
insert into auth.users (id, email) values ('afafafaf-afaf-4faf-8faf-afafafafafaf', 'hk@example.test');

set role authenticated;
select set_config('request.jwt.claim.sub', 'afafafaf-afaf-4faf-8faf-afafafafafaf', false);
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('home', 'Shahid', 160, 'EGP', '2026-10-25', '2026-11-25') returning id) select chk.keep('hk', id) from s;
select chk.eq('a bill can be Home', (select kind from public.recurring_items where id = chk.id('hk')), 'home');
select chk.err('a salary can''t be Home', $$insert into public.recurring_items (kind, type, name, amount, currency, start_date, next_due_date)
  values ('home', 'income', 'Salary', 5000, 'EGP', '2026-11-05', '2026-11-05')$$, 'check');
select chk.err('a Home bill can''t become income', format('update public.recurring_items set type = %L where id = %L', 'income', chk.id('hk')), 'type is fixed');
select chk.err('an unknown kind is refused', format('update public.recurring_items set kind = %L where id = %L', 'family', chk.id('hk')), 'check');

with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date, group_name)
  values ('personal', 'Netflix', 300, 'EGP', '2026-10-10', '2026-11-10', 'TV') returning id) select chk.keep('hg', id) from s;
select public.set_bill_group('TV', jsonb_build_object('group_name', 'TV', 'kind', 'home', 'currency', 'EGP'));
select chk.eq('a group moves to Home in one go', (select kind from public.recurring_items where id = chk.id('hg')), 'home');
reset role;
