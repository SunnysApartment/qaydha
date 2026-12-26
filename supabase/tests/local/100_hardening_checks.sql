-- Hardening (Stage 7): an item can't point at another user's expense, nor a task at another user's task; the
-- updated_at trigger isn't callable. Two users of its own (earlier checks delete theirs).
reset role;
insert into auth.users (id, email) values
  ('5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a', 'ha@example.test'), ('5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b', 'hb@example.test');
set role authenticated;

-- user B: an expense and a task of their own
select set_config('request.jwt.claim.sub', '5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b', false);
with s as (insert into public.transactions (type, amount, date, description, status)
  values ('expense', 7, '2026-10-21', 'B expense', 'completed') returning id) select chk.keep('htxb', id) from s;
with s as (insert into public.tasks (title) values ('B task') returning id) select chk.keep('htb', id) from s;

-- user A
select set_config('request.jwt.claim.sub', '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a', false);
with s as (insert into public.transactions (type, amount, date, description, status)
  values ('expense', 7, '2026-10-21', 'A expense', 'completed') returning id) select chk.keep('htxa', id) from s;
with s as (insert into public.tasks (title) values ('A task') returning id) select chk.keep('hta', id) from s;
with s as (insert into public.shopping_items (name, expense_transaction_id) values ('A milk', chk.id('htxa')) returning id)
  select chk.keep('hsa', id) from s;
select chk.ok('a shopping item linked to your own expense is saved', chk.id('hsa') is not null);
insert into public.pharmacy_items (name, expense_transaction_id) values ('A pills', chk.id('htxa'));
select chk.eq('a pharmacy item linked to your own expense is saved',
  (select count(*)::text from public.pharmacy_items where name = 'A pills'), '1');
insert into public.tasks (title, parent_task_id) values ('A next', chk.id('hta'));
select chk.eq('a task following your own task is saved', (select count(*)::text from public.tasks where title = 'A next'), '1');

select chk.err('a shopping item linked to another user''s expense is refused',
  format('insert into public.shopping_items (name, expense_transaction_id) values (''x'', %L)', chk.id('htxb')), 'transaction not found');
select chk.err('relinking a shopping item to another user''s expense is refused',
  format('update public.shopping_items set expense_transaction_id = %L where id = %L', chk.id('htxb'), chk.id('hsa')), 'transaction not found');
select chk.err('a pharmacy item linked to another user''s expense is refused',
  format('insert into public.pharmacy_items (name, expense_transaction_id) values (''x'', %L)', chk.id('htxb')), 'transaction not found');
select chk.err('a task following another user''s task is refused',
  format('insert into public.tasks (title, parent_task_id) values (''x'', %L)', chk.id('htb')), 'task not found');
update public.shopping_items set expense_transaction_id = null where id = chk.id('hsa');
select chk.eq('unlinking an item is fine', (select coalesce(expense_transaction_id::text, 'none') from public.shopping_items where id = chk.id('hsa')), 'none');

reset role;
select chk.eq('set_updated_at is not executable by signed-in users',
  has_function_privilege('authenticated', 'public.set_updated_at()', 'EXECUTE')::text, 'false');
select chk.ok('the link indexes exist', (select count(*) from pg_indexes where schemaname = 'public' and indexname in (
  'attachments_user_id_idx', 'transactions_category_id_idx', 'recurring_items_category_id_idx', 'tasks_project_id_idx',
  'shopping_items_expense_transaction_id_idx', 'pharmacy_items_expense_transaction_id_idx')) = 6);
