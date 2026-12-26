-- Any currency, and live exchange rates: one shared table everyone signed in reads and nobody writes but the refresh.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);

with s as (insert into public.transactions (type, amount, currency, date, description, status)
  values ('expense', 10, 'GBP', '2026-10-20', 'in pounds', 'completed') returning id) select chk.keep('gbp', id) from s;
select chk.ok('a payment in any currency code is saved (GBP)', chk.id('gbp') is not null);
select chk.err('a currency code in small letters is refused',
  $q$insert into public.transactions (type, amount, currency, date, description, status) values ('expense', 1, 'gbp', '2026-10-20', 'x', 'completed')$q$,
  'transactions_currency_check');
select chk.err('a currency code that isn''t 3 letters is refused',
  'update public.settings set base_currency = ''EURO'' where user_id = auth.uid()', 'settings_base_currency_check');
update public.settings set base_currency = 'SAR' where user_id = auth.uid();
select chk.eq('the display currency can be any code', (select base_currency from public.settings where user_id = auth.uid()), 'SAR');
select chk.eq('automatic rates start on', (select auto_rates::text from public.settings where user_id = auth.uid()), 'true');

select chk.err('a user can''t write live rates',
  'insert into public.fx_rates (currency, per_usd, rate_date) values (''EGP'', 1, now())', 'permission denied');
select chk.err('a user can''t store a rates answer directly',
  $q$select public.apply_fx_rates('{"result":"success","base_code":"USD","time_last_update_unix":1,"rates":{"EGP":1}}')$q$, 'permission denied');
select chk.eq('Refresh now without the web (here) answers, without failing',
  (select (public.refresh_fx_rates()->>'ok')), 'false');
reset role;

-- the source's answer is checked: odd entries are skipped, a wrong answer stores nothing
select chk.eq('a good answer is stored (odd entries skipped)',
  public.apply_fx_rates('{"result":"success","base_code":"USD","time_last_update_unix":1793491351,
    "rates":{"USD":1,"EGP":56.030715,"SAR":3.75,"bad":5,"XXX":0,"YYY":"abc","EUR":0.895556}}')::text, '4');
select chk.err('an answer that isn''t a success is refused',
  $q$select public.apply_fx_rates('{"result":"error","error-type":"quota-reached"}')$q$, 'unexpected exchange-rate answer');
select chk.err('an answer for another base currency is refused',
  $q$select public.apply_fx_rates('{"result":"success","base_code":"EUR","rates":{"USD":1.1}}')$q$, 'unexpected exchange-rate answer');
set role authenticated;
select chk.eq('everyone signed in reads the live rates',
  (select string_agg(currency || '=' || per_usd::text, ',' order by currency) from public.fx_rates), 'EGP=56.030715,EUR=0.895556,SAR=3.75,USD=1');
select chk.eq('Refresh now right after a refresh is skipped (at most once an hour)',
  (select (public.refresh_fx_rates()->>'skipped')), 'true');
reset role;
select chk.eq('anon can''t read live rates', has_table_privilege('anon', 'public.fx_rates', 'SELECT')::text, 'false');
