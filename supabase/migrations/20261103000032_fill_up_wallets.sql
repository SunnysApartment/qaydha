-- Car stage 1, review fix: a fill-up names the wallet that paid for the fuel (and for the tips, when there are any) once
-- the account has wallets, as an expense does; otherwise its expense lines would move no wallet and balances would drift.

-- Saves a fill-up (new or changed) and keeps its lines in step. The labels come from the app, in the user's language.
create or replace function public.save_fill_up(f jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  fid uuid := nullif(f->>'id', '')::uuid;
  v_car uuid := nullif(f->>'car_id', '')::uuid;
  v_at timestamptz := coalesce(nullif(f->>'filled_at', '')::timestamptz, now());
  v_day date := (f->>'day')::date;
  v_odo int := nullif(f->>'odometer', '')::int;
  v_fw uuid := nullif(f->>'fuel_wallet_id', '')::uuid;
  v_tw uuid := nullif(f->>'tips_wallet_id', '')::uuid;
  v_cost numeric := (f->>'fuel_cost')::numeric;
  v_att numeric := coalesce(nullif(f->>'attendant_tip', '')::numeric, 0);
  v_wind numeric := coalesce(nullif(f->>'windshield_tip', '')::numeric, 0);
  cat uuid;
begin
  if fid is null then raise exception 'fill-up id missing'; end if;
  if coalesce((select base_currency from public.settings limit 1), 'EGP') <> 'EGP' then raise exception 'fuel needs EGP'; end if;
  if not exists (select 1 from public.cars where id = v_car) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(v_fw);
  perform public.check_wallet_owned(v_tw);
  -- as in Expenses: once there are wallets, money paid says which wallet it came from, so no wallet drifts
  if exists (select 1 from public.wallets where not archived)
     and (v_fw is null or (v_att + v_wind > 0 and v_tw is null)) then
    raise exception 'choose a wallet';
  end if;
  if v_odo is not null then
    if exists (select 1 from public.fill_ups where car_id = v_car and id <> fid and odometer is not null
               and filled_at < v_at and odometer > v_odo) then
      raise exception 'odometer lower than an earlier fill-up';
    end if;
    if exists (select 1 from public.fill_ups where car_id = v_car and id <> fid and odometer is not null
               and filled_at > v_at and odometer < v_odo) then
      raise exception 'odometer higher than a later fill-up';
    end if;
  end if;

  insert into public.fill_ups (id, car_id, filled_at, day, fuel_type, liters, price_per_liter, fuel_cost, full_tank, odometer,
                               attendant_tip, windshield_tip, fuel_wallet_id, tips_wallet_id, notes)
  values (fid, v_car, v_at, v_day, f->>'fuel_type', (f->>'liters')::numeric, (f->>'price_per_liter')::numeric, v_cost,
          coalesce((f->>'full_tank')::boolean, false), v_odo, v_att, v_wind, v_fw, v_tw, nullif(btrim(f->>'notes'), ''))
  on conflict (id) do update set
    car_id = excluded.car_id, filled_at = excluded.filled_at, day = excluded.day, fuel_type = excluded.fuel_type,
    liters = excluded.liters, price_per_liter = excluded.price_per_liter, fuel_cost = excluded.fuel_cost,
    full_tank = excluded.full_tank, odometer = excluded.odometer, attendant_tip = excluded.attendant_tip,
    windshield_tip = excluded.windshield_tip, fuel_wallet_id = excluded.fuel_wallet_id,
    tips_wallet_id = excluded.tips_wallet_id, notes = excluded.notes;

  cat := public.fuel_category();
  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
  values ('expense', v_cost, 'EGP', cat, v_day, f->>'fuel_label', 'fuel', fid, 'completed', v_fw)
  on conflict (source_type, source_id) where source_type in ('fuel','fuel_tips') do update set
    amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
    description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;

  if v_att + v_wind > 0 then
    insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
    values ('expense', v_att + v_wind, 'EGP', cat, v_day, f->>'tips_label', 'fuel_tips', fid, 'completed', v_tw)
    on conflict (source_type, source_id) where source_type in ('fuel','fuel_tips') do update set
      amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
      description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;
  else
    delete from public.transactions where source_type = 'fuel_tips' and source_id = fid;
  end if;
  return fid;
end $$;
revoke execute on function public.save_fill_up(jsonb) from public, anon;
grant execute on function public.save_fill_up(jsonb) to authenticated;
