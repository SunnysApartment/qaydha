-- Wallet amounts: a line in another currency keeps what it really took from (or put into) its wallet, in the base
-- currency, through Add expense, Mark paid and Receive. Older apps that don't send it keep working. Own user.
reset role;
insert into auth.users (id, email) values ('aeaeaeae-aeae-4eae-8eae-aeaeaeaeaeae', 'wa@example.test');

select chk.fn('public.pay_recurring(uuid,numeric,date,uuid,numeric,numeric,boolean,uuid,numeric)');  -- seven_changes added the fee
select chk.fn('public.receive_transaction(uuid,numeric,date,uuid,numeric,numeric)');
select chk.ok('the old pay and receive signatures are gone',
  to_regprocedure('public.pay_recurring(uuid,numeric,date,uuid)') is null and to_regprocedure('public.receive_transaction(uuid,numeric,date,uuid)') is null);

set role authenticated;
select set_config('request.jwt.claim.sub', 'aeaeaeae-aeae-4eae-8eae-aeaeaeaeaeae', false);
with s as (insert into public.wallets (name) values ('Meeza') returning id) select chk.keep('ww', id) from s;

select chk.keep('wt', public.save_transaction(jsonb_build_object('type', 'expense', 'amount', 6.40, 'currency', 'USD',
  'date', '2026-11-04', 'status', 'completed', 'wallet_id', chk.id('ww'), 'wallet_amount', 358.15), 0));
select chk.eq('an expense in dollars keeps the pounds it took', (select wallet_amount::text from public.transactions where id = chk.id('wt')), '358.15');
select public.save_transaction(jsonb_build_object('id', chk.id('wt'), 'type', 'expense', 'amount', 6.40, 'currency', 'USD',
  'date', '2026-11-04', 'status', 'completed', 'wallet_id', chk.id('ww')), 0);
select chk.eq('an edit from an older app that doesn''t send it keeps it', (select wallet_amount::text from public.transactions where id = chk.id('wt')), '358.15');
select public.save_transaction(jsonb_build_object('id', chk.id('wt'), 'type', 'expense', 'amount', 6.40, 'currency', 'USD',
  'date', '2026-11-04', 'status', 'completed', 'wallet_id', chk.id('ww'), 'wallet_amount', 360), 0);
select chk.eq('an edit can change it', (select wallet_amount::text from public.transactions where id = chk.id('wt')), '360.00');
select public.save_transaction(jsonb_build_object('id', chk.id('wt'), 'type', 'expense', 'amount', 350, 'currency', 'EGP',
  'date', '2026-11-04', 'status', 'completed', 'wallet_id', chk.id('ww'), 'wallet_amount', null), 0);
select chk.eq('switched to pounds, it''s cleared', (select (wallet_amount is null)::text from public.transactions where id = chk.id('wt')), 'true');

with s as (insert into public.recurring_items (kind, name, amount, currency, start_date, next_due_date)
  values ('work', 'VPS', 6.40, 'USD', '2026-10-04', '2026-11-04') returning id) select chk.keep('wr', id) from s;
select chk.keep('wp', public.pay_recurring(chk.id('wr'), 6.40, '2026-11-04', chk.id('ww'), 358.15));
select chk.eq('paying a dollar bill keeps the pounds it took', (select wallet_amount::text from public.transactions where id = chk.id('wp')), '358.15');
select chk.keep('wp2', public.pay_recurring(chk.id('wr'), 6.40, '2026-12-04', chk.id('ww')));
select chk.eq('paying from an older app leaves it empty', (select (wallet_amount is null)::text from public.transactions where id = chk.id('wp2')), 'true');

with s as (insert into public.transactions (type, amount, currency, date, status) values ('income', 100, 'USD', '2026-11-05', 'planned')
  returning id) select chk.keep('wi', id) from s;
select public.receive_transaction(chk.id('wi'), 100, '2026-11-06', chk.id('ww'), 5400);
select chk.eq('receiving dollars keeps the pounds that came in',
  (select status || '|' || wallet_amount from public.transactions where id = chk.id('wi')), 'completed|5400.00');

select chk.err('a wallet amount is above zero', format('update public.transactions set wallet_amount = 0 where id = %L', chk.id('wi')), 'check');
reset role;
