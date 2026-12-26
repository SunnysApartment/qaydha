-- Guards: a category, client or project named on a row must be the caller's; new functions aren't executable by
-- everyone; stray receipt files are listed for their owner only. Runs after the other checks (user A has expense tx1).
reset role;
set role authenticated;

-- user B: a category, a client and a project of their own
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
with s as (insert into public.categories (name, type) values ('B only', 'expense') returning id) select chk.keep('gcb', id) from s;
with s as (insert into public.clients (name) values ('B client') returning id) select chk.keep('gclb', id) from s;
with s as (insert into public.projects (type, title, amount) values ('freelance', 'B site', 100) returning id) select chk.keep('gpb', id) from s;

-- user A
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
with s as (insert into public.categories (name, type) values ('A only', 'expense') returning id) select chk.keep('gca', id) from s;
with s as (insert into public.clients (name) values ('A client') returning id) select chk.keep('gcla', id) from s;
with s as (insert into public.projects (type, title, amount, client_id) values ('freelance', 'A site', 100, chk.id('gcla')) returning id)
  select chk.keep('gpa', id) from s;
select chk.ok('a project for your own client is saved', chk.id('gpa') is not null);
with s as (insert into public.transactions (type, amount, date, description, status, category_id)
  values ('expense', 10, '2026-10-20', 'own category', 'completed', chk.id('gca')) returning id) select chk.keep('gtx', id) from s;
select chk.ok('an expense in your own category is saved', chk.id('gtx') is not null);
insert into public.tasks (title, client_id, project_id) values ('own task', chk.id('gcla'), chk.id('gpa'));
select chk.eq('a task for your own client and project is saved', (select count(*)::text from public.tasks where title = 'own task'), '1');

select chk.err('an expense in another user''s category is refused',
  format($q$insert into public.transactions (type, amount, date, description, status, category_id)
    values ('expense', 10, '2026-10-20', 'x', 'completed', %L)$q$, chk.id('gcb')), 'category not found');
select chk.err('moving an expense into another user''s category is refused',
  format('update public.transactions set category_id = %L where id = %L', chk.id('gcb'), chk.id('gtx')), 'category not found');
select chk.err('a recurring item in another user''s category is refused',
  format($q$insert into public.recurring_items (name, amount, start_date, next_due_date, category_id)
    values ('x', 10, '2026-10-01', '2026-11-01', %L)$q$, chk.id('gcb')), 'category not found');
select chk.err('a project for another user''s client is refused',
  format($q$insert into public.projects (type, title, amount, client_id) values ('freelance', 'x', 10, %L)$q$, chk.id('gclb')), 'client not found');
select chk.err('a task for another user''s client is refused',
  format('insert into public.tasks (title, client_id) values (''x'', %L)', chk.id('gclb')), 'client not found');
select chk.err('a task for another user''s project is refused',
  format('insert into public.tasks (title, project_id) values (''x'', %L)', chk.id('gpb')), 'project not found');
with s as (insert into public.transactions (type, amount, date, description, status)
  values ('expense', 5, '2026-10-20', 'no category', 'completed') returning id) select chk.keep('gtx2', id) from s;
select chk.ok('an expense with no category is saved', chk.id('gtx2') is not null);

-- stray receipt files: A's old file with no row is listed; a file with a row, a new file and B's file are not
insert into public.attachments (transaction_id, path, name, mime, size)
values (chk.id('gtx'), auth.uid()::text || '/' || chk.id('gtx')::text || '/kept.pdf', 'kept.pdf', 'application/pdf', 10);
insert into storage.objects (bucket_id, name, created_at) values
  ('receipts', auth.uid()::text || '/' || chk.id('gtx')::text || '/kept.pdf', now() - interval '3 days'),
  ('receipts', auth.uid()::text || '/' || chk.id('gtx')::text || '/stray.pdf', now() - interval '3 days'),
  ('receipts', auth.uid()::text || '/' || chk.id('gtx')::text || '/uploading.pdf', now());
reset role;
insert into storage.objects (bucket_id, name, created_at)
  values ('receipts', '22222222-2222-4222-8222-222222222222/x/b-stray.pdf', now() - interval '3 days');
set role authenticated;
select chk.eq('stray_receipts lists only your own old files with no attachment row',
  (select string_agg(split_part(s, '/', 3), ',') from public.stray_receipts() s), 'stray.pdf');
reset role;

-- a function created after the migrations: anon gets nothing, authenticated keeps EXECUTE
create function public.chk_new_fn() returns int language sql as 'select 1';
select chk.eq('a new function is not executable by anon', has_function_privilege('anon', 'public.chk_new_fn()', 'EXECUTE')::text, 'false');
select chk.eq('a new function is executable by authenticated', has_function_privilege('authenticated', 'public.chk_new_fn()', 'EXECUTE')::text, 'true');
drop function public.chk_new_fn();
select chk.eq('stray_receipts is not executable by anon', has_function_privilege('anon', 'public.stray_receipts()', 'EXECUTE')::text, 'false');
select chk.eq('check_row_refs is not callable directly', has_function_privilege('authenticated', 'public.check_row_refs()', 'EXECUTE')::text, 'false');
