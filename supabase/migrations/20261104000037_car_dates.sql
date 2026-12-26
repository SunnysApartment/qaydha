-- Car stage 2, small fixes: moving the latest service cost's date earlier moves the car's last service back, and a
-- papers or insurance cost only moves an end date later (a back-filled old cost no longer brings back a past date).

-- Saves a car cost (new or changed) with its line, then what it changes on the car. The label comes from the app.
create or replace function public.save_car_cost(c jsonb)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid := nullif(c->>'id', '')::uuid;
  v_car uuid := nullif(c->>'car_id', '')::uuid;
  v_type text := c->>'type';
  v_amount numeric := (c->>'amount')::numeric;
  v_day date := (c->>'day')::date;
  v_odo int := nullif(c->>'odometer', '')::int;
  v_wallet uuid := nullif(c->>'wallet_id', '')::uuid;
  v_end date := nullif(c->>'new_end', '')::date;
  old_type text;
  old_day date;
begin
  if cid is null then raise exception 'car cost id missing'; end if;
  if coalesce((select base_currency from public.settings limit 1), 'EGP') <> 'EGP' then raise exception 'fuel needs EGP'; end if;
  if not exists (select 1 from public.cars where id = v_car) then raise exception 'car not found'; end if;
  perform public.check_wallet_owned(v_wallet);
  -- as in Expenses: once there are wallets, money paid says which wallet it came from
  if v_wallet is null and exists (select 1 from public.wallets where not archived) then raise exception 'choose a wallet'; end if;

  select type, day into old_type, old_day from public.car_costs where id = cid;
  insert into public.car_costs (id, car_id, type, amount, day, odometer, wallet_id, notes)
  values (cid, v_car, v_type, v_amount, v_day, v_odo, v_wallet, nullif(btrim(c->>'notes'), ''))
  on conflict (id) do update set
    car_id = excluded.car_id, type = excluded.type, amount = excluded.amount, day = excluded.day,
    odometer = excluded.odometer, wallet_id = excluded.wallet_id, notes = excluded.notes;

  insert into public.transactions (type, amount, currency, category_id, date, description, source_type, source_id, status, wallet_id)
  values ('expense', v_amount, 'EGP', public.car_category(), v_day, c->>'label', 'car', cid, 'completed', v_wallet)
  on conflict (source_type, source_id) where source_type = 'car' do update set
    amount = excluded.amount, currency = 'EGP', category_id = excluded.category_id, date = excluded.date,
    description = excluded.description, status = 'completed', wallet_id = excluded.wallet_id;

  -- an edited service that was the car's last service: the last service is worked out again from the service costs,
  -- so moving its date earlier moves the last service back (the rule below only ever moves it forward)
  if old_type = 'service' and exists (select 1 from public.cars where id = v_car and last_service_date = old_day) then
    update public.cars c set last_service_date = s.day, last_service_km = coalesce(s.odometer, c.last_service_km)
    from (select day, odometer from public.car_costs where car_id = v_car and type = 'service'
          order by day desc, created_at desc limit 1) s
    where c.id = v_car;
  end if;

  if v_type = 'service' then
    -- without km, the car's highest known reading: keeping the old km would leave "service due" just after a service
    update public.cars set last_service_date = v_day, last_service_km = coalesce(v_odo,
      (select max(o) from (select odometer o from public.fill_ups where car_id = v_car
                           union all select odometer from public.car_costs where car_id = v_car) r),
      last_service_km)
    where id = v_car and (last_service_date is null or v_day >= last_service_date);
  elsif v_type = 'papers' and v_end is not null then
    -- only later: a back-filled old papers cost must not bring back an end date that has passed
    update public.cars set license_ends = v_end where id = v_car and (license_ends is null or v_end > license_ends);
  elsif v_type = 'insurance' and v_end is not null then
    update public.cars set insurance_ends = v_end where id = v_car and (insurance_ends is null or v_end > insurance_ends);
  end if;
  return cid;
end $$;
revoke execute on function public.save_car_cost(jsonb) from public, anon;
grant execute on function public.save_car_cost(jsonb) to authenticated;
