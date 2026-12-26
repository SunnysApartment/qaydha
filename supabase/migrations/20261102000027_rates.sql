-- Stage 4: any currency, and live exchange rates fetched once a day from open.er-api.com (free, no key).

-- ───────── any ISO 4217 code (three capital letters), not only EGP, SAR, USD and EUR; existing rows don't change
alter table public.clients drop constraint clients_currency_check;
alter table public.clients add constraint clients_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.exchange_rates drop constraint exchange_rates_currency_check;
alter table public.exchange_rates add constraint exchange_rates_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.gam3ya drop constraint gam3ya_currency_check;
alter table public.gam3ya add constraint gam3ya_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.pharmacy_items drop constraint pharmacy_items_currency_check;
alter table public.pharmacy_items add constraint pharmacy_items_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.projects drop constraint projects_currency_check;
alter table public.projects add constraint projects_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.recurring_items drop constraint recurring_items_currency_check;
alter table public.recurring_items add constraint recurring_items_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.settings drop constraint settings_base_currency_check;
alter table public.settings add constraint settings_base_currency_check check (base_currency ~ '^[A-Z]{3}$');
alter table public.shopping_items drop constraint shopping_items_currency_check;
alter table public.shopping_items add constraint shopping_items_currency_check check (currency ~ '^[A-Z]{3}$');
alter table public.transactions drop constraint transactions_currency_check;
alter table public.transactions add constraint transactions_currency_check check (currency ~ '^[A-Z]{3}$');

-- "Automatic rates" in Settings: off, only the rates the user typed are used (as before).
alter table public.settings add column auto_rates boolean not null default true;

-- ───────── live rates: one shared table every signed-in user reads; only the refresh below writes it
create table public.fx_rates (
  currency text primary key check (currency ~ '^[A-Z]{3}$'),
  per_usd numeric not null check (per_usd > 0),  -- this currency for 1 USD
  rate_date timestamptz not null,                -- when the source last updated it
  fetched_at timestamptz not null default now()
);
alter table public.fx_rates enable row level security;
create policy "signed in reads" on public.fx_rates for select to authenticated using (true);
revoke all on public.fx_rates from anon, authenticated;
grant select on public.fx_rates to authenticated;

-- The source's answer, checked and stored; odd entries are skipped. Only for the refresh (not callable by users).
create or replace function public.apply_fx_rates(payload jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  if payload->>'result' is distinct from 'success' or payload->>'base_code' is distinct from 'USD'
     or jsonb_typeof(payload->'rates') is distinct from 'object' then
    raise exception 'unexpected exchange-rate answer';
  end if;
  insert into public.fx_rates (currency, per_usd, rate_date, fetched_at)
  select key, value::numeric, to_timestamp(coalesce((payload->>'time_last_update_unix')::bigint, extract(epoch from now())::bigint)), now()
  from jsonb_each_text(payload->'rates')
  where key ~ '^[A-Z]{3}$' and value ~ '^[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$' and value::numeric > 0
  on conflict (currency) do update set per_usd = excluded.per_usd, rate_date = excluded.rate_date, fetched_at = excluded.fetched_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.apply_fx_rates(jsonb) from public, anon, authenticated;

-- Fetches the latest rates: the daily job, and "Refresh now" in Settings. At most once an hour, whoever asks, so the
-- free service is never pressed; a failure keeps the last rates and says why.
create or replace function public.refresh_fx_rates()
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  last timestamptz := (select max(fetched_at) from public.fx_rates);
  res record;
begin
  if last > now() - interval '1 hour' then
    return jsonb_build_object('ok', true, 'fetched_at', last, 'skipped', true);
  end if;
  perform http_set_curlopt('CURLOPT_TIMEOUT', '10');
  select status, content into res from http_get('https://open.er-api.com/v6/latest/USD');
  if res.status <> 200 then
    return jsonb_build_object('ok', false, 'fetched_at', last, 'error', 'status ' || res.status);
  end if;
  perform public.apply_fx_rates(res.content::jsonb);
  return jsonb_build_object('ok', true, 'fetched_at', now());
exception when others then
  return jsonb_build_object('ok', false, 'fetched_at', last, 'error', sqlerrm);
end $$;
revoke execute on function public.refresh_fx_rates() from public, anon;
grant execute on function public.refresh_fx_rates() to authenticated;

-- ───────── web access and the daily job, where the database has them (Supabase does; the local test copy doesn't)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'http') then
    create extension if not exists http with schema extensions;
    perform public.refresh_fx_rates();  -- first rates now, not tomorrow
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.unschedule(jobid) from cron.job where jobname = 'fx-daily';
    -- the source updates just after midnight UTC
    perform cron.schedule('fx-daily', '40 0 * * *', 'select public.refresh_fx_rates()');
  end if;
end $$;
