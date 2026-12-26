-- Bill groups: a bill's items name their group in group_name; a payment reads "Group · item"; "Edit group" changes the
-- shared fields of that group's items only, and only the caller's. Two users of its own.
reset role;
insert into auth.users (id, email) values
  ('7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', 'ga@example.test'), ('7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b', 'gb@example.test');

select chk.fn('public.set_bill_group(text,jsonb)');

set role authenticated;
-- user B: a group of their own, also called SpaceMail
select set_config('request.jwt.claim.sub', '7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b', false);
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date, group_name)
  values ('work', 'B mailbox', 1, 'USD', '2026-10-01', '2026-11-01', 'SpaceMail') returning id) select chk.keep('gb1', id) from s;

-- user A: SpaceMail with two mailboxes, a Hosting group, and a bill on its own
select set_config('request.jwt.claim.sub', '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', false);
with s as (insert into public.recurring_items (kind, name, plan, amount, currency, start_date, next_due_date, group_name)
  values ('work', 'SpaceMail', 'Pro', 0.98, 'USD', '2026-10-19', '2026-11-19', 'SpaceMail') returning id) select chk.keep('ga1', id) from s;
with s as (insert into public.recurring_items (kind, name, plan, amount, currency, start_date, next_due_date, group_name)
  values ('work', 'domain2', 'Pro', 0.98, 'USD', '2026-10-05', '2026-11-05', 'SpaceMail') returning id) select chk.keep('ga2', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date, group_name)
  values ('work', 'VPS 1', 10, 'USD', '2026-10-01', '2026-11-01', 'Hosting') returning id) select chk.keep('ga3', id) from s;
with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('personal', 'Gym', 600, 'EGP', '2026-10-01', '2026-11-01') returning id) select chk.keep('ga4', id) from s;

select chk.keep('gp2', public.pay_recurring(chk.id('ga2'), 0.98, '2026-11-05'));
select chk.keep('gp1', public.pay_recurring(chk.id('ga1'), 0.98, '2026-11-19'));
select chk.keep('gp4', public.pay_recurring(chk.id('ga4'), 600, '2026-11-01'));
select chk.eq('paying an item of a group reads "Group · item"',
  (select description from public.transactions where id = chk.id('gp2')), 'SpaceMail · domain2');
select chk.eq('paying the item named like its group reads just the name',
  (select description from public.transactions where id = chk.id('gp1')), 'SpaceMail');
select chk.eq('paying a bill with no group reads its name, as before',
  (select description from public.transactions where id = chk.id('gp4')), 'Gym');

select chk.eq('Edit group changes both SpaceMail items',
  public.set_bill_group('SpaceMail', '{"group_name": "SpaceMail", "kind": "work", "provider": "SpaceShip", "category_id": null, "currency": "EUR", "person_id": null}')::text, '2');
select chk.eq('both SpaceMail items are now EUR with the provider',
  (select string_agg(currency || '/' || provider, ',' order by name) from public.recurring_items where group_name = 'SpaceMail'), 'EUR/SpaceShip,EUR/SpaceShip');
select chk.eq('the Hosting group is unchanged', (select currency from public.recurring_items where id = chk.id('ga3')), 'USD');
select public.set_bill_group('SpaceMail', '{"group_name": "Mail", "kind": "work", "provider": "SpaceShip", "category_id": null, "currency": "EUR", "person_id": null}');
select chk.eq('Edit group can rename the group', (select count(*)::text from public.recurring_items where group_name = 'Mail'), '2');
select chk.err('a group that does not exist is refused',
  'select public.set_bill_group(''Nope'', ''{"group_name": "Nope", "kind": "work", "currency": "USD"}'')', 'group not found');
select chk.err('a blank group name is refused',
  format('update public.recurring_items set group_name = %L where id = %L', '  ', chk.id('ga4')), 'check');
reset role;

select chk.eq('another user''s group with the same name is unchanged',
  (select currency || '|' || group_name from public.recurring_items where id = chk.id('gb1')), 'USD|SpaceMail');

-- ───────── review fix: renaming a group onto another group's name is refused (merging would mix their currency and kind)
set role authenticated;
select set_config('request.jwt.claim.sub', '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', false);
select chk.err('renaming a group to an existing group''s name is refused',
  'select public.set_bill_group(''Hosting'', ''{"group_name": "Mail", "kind": "work", "currency": "USD"}'')', 'a group with this name already exists');
select chk.eq('the Hosting group is untouched after the refusal', (select group_name || '|' || currency from public.recurring_items where id = chk.id('ga3')), 'Hosting|USD');
select chk.eq('saving a group under its own name still works',
  public.set_bill_group('Hosting', '{"group_name": "Hosting", "kind": "work", "currency": "USD"}')::text, '1');
reset role;
