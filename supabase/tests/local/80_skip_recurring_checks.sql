-- Skipping a recurring item's next due occurrence: it moves on like a payment would, records no expense, and a repeat of
-- the same skip does nothing. Runs after the other checks.
reset role;
set role authenticated;

-- user B: an item of their own
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
with s as (insert into public.recurring_items (name, amount, frequency, start_date, next_due_date)
  values ('B daily', 10, 'daily', '2026-10-31', '2026-11-01') returning id) select chk.keep('skb', id) from s;

-- user A
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
with s as (insert into public.recurring_items (name, amount, frequency, start_date, next_due_date)
  values ('Daily dose', 45, 'daily', '2026-10-31', '2026-11-01') returning id) select chk.keep('skd', id) from s;
with s as (insert into public.recurring_items (name, amount, frequency, start_date, next_due_date)
  values ('Rent', 1000, 'monthly', '2026-01-31', '2026-02-28') returning id) select chk.keep('skm', id) from s;
with s as (insert into public.recurring_items (name, amount, frequency, start_date, next_due_date, end_date)
  values ('Course', 200, 'weekly', '2026-10-01', '2026-10-29', '2026-11-01') returning id) select chk.keep('skw', id) from s;

select chk.eq('skipping a daily item moves it to the next day',
  (select public.skip_recurring(chk.id('skd'), '2026-11-01')::text), '2026-11-02');
select chk.eq('skipping records no expense',
  (select count(*)::text from public.transactions where source_id = chk.id('skd')), '0');
select chk.eq('the same skip again (a second tap) does nothing',
  (select public.skip_recurring(chk.id('skd'), '2026-11-01')::text || '|' || next_due_date::text
   from public.recurring_items where id = chk.id('skd')), '2026-11-02|2026-11-02');
select chk.eq('a monthly item stays on its day: skipping Feb 28 (started Jan 31) gives Mar 31',
  (select public.skip_recurring(chk.id('skm'), '2026-02-28')::text), '2026-03-31');
select public.skip_recurring(chk.id('skw'), '2026-10-29');
select chk.eq('skipping past the end date ends the item',
  (select next_due_date::text || '|' || status from public.recurring_items where id = chk.id('skw')), '2026-11-05|expired');
select chk.err('another user''s item can''t be skipped',
  format('select public.skip_recurring(%L, %L)', chk.id('skb'), '2026-11-01'), 'recurring item not found');
reset role;
select chk.eq('another user''s item is unchanged', (select next_due_date::text from public.recurring_items where id = chk.id('skb')), '2026-11-01');
select chk.eq('skip_recurring is not executable by anon', has_function_privilege('anon', 'public.skip_recurring(uuid, date)', 'EXECUTE')::text, 'false');
