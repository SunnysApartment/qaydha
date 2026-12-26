-- Run after all migrations. Success = the error "GAM3YA_TESTS_PASSED" (everything rolls back).
-- On Supabase, run only the DO block (the grant below is what Supabase already has).
grant all on all tables in schema public to authenticated;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  base jsonb := jsonb_build_object(
    'id', '', 'name', 'Family', 'monthly_amount', 1000, 'currency', 'EGP', 'start_date', '2026-01-31',
    'number_of_months', 4, 'receiving_month', 2, 'pays_in_turn', true, 'expected_payout', 4000,
    'status', 'active', 'notes', '');
  gid uuid; running uuid; edited uuid; other uuid; tx uuid; r record;
begin
  insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) values
    ('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'g-a@example.invalid', now(), now()),
    ('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'g-b@example.invalid', now(), now());
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  -- create: one planned contribution per month (month-end safe) + one planned payout, in the Gam3ya categories
  gid := public.save_gam3ya(base);
  assert (select array_agg(date order by date) from public.transactions
          where source_id = gid and type = 'expense' and status = 'planned')
    = array['2026-01-31','2026-02-28','2026-03-31','2026-04-30']::date[], 'four month-end contributions';
  select * into r from public.transactions where source_id = gid and type = 'income';
  assert r.amount = 4000 and r.date = '2026-02-28' and r.status = 'planned' and r.description = 'Payout · Family', 'payout row';
  assert (select c.name || '/' || c.type from public.categories c where c.id = r.category_id) = 'Gam3ya/income', 'payout category';
  select * into r from public.transactions where source_id = gid and description = 'Month 3/4 · Family';
  assert r.amount = 1000 and r.source_type = 'gam3ya', 'contribution row';
  assert (select c.name || '/' || c.type from public.categories c where c.id = r.category_id) = 'Gam3ya/expense', 'contribution category';
  assert (select status from public.gam3ya where id = gid) = 'active', 'new gam3ya is active';

  -- labels follow the UI language
  gid := public.save_gam3ya(base || '{"name":"عائلة","month_label":"شهر","payout_label":"القبض"}');
  assert exists (select 1 from public.transactions where source_id = gid and description = 'شهر 1/4 · عائلة'), 'arabic month label';
  assert exists (select 1 from public.transactions where source_id = gid and description = 'القبض · عائلة'), 'arabic payout label';

  -- share deducted: no payment in the turn month
  gid := public.save_gam3ya(base || '{"name":"Deducted","pays_in_turn":false,"expected_payout":3000}');
  assert (select array_agg(description order by date) from public.transactions where source_id = gid and type = 'expense')
    = array['Month 1/4 · Deducted','Month 3/4 · Deducted','Month 4/4 · Deducted'], 'turn month skipped';

  -- already partly paid when added: first k paid on their due dates; payout received early
  running := public.save_gam3ya(base || '{"name":"Running"}', 3, true);
  assert (select array_agg(date order by date) from public.transactions
          where source_id = running and type = 'expense' and status = 'completed')
    = array['2026-01-31','2026-02-28','2026-03-31']::date[], 'paid on due dates';
  assert (select status from public.transactions where source_id = running and type = 'income') = 'completed', 'payout received';
  assert (select count(*) from public.transactions where source_id = running and status = 'planned') = 1, 'one month left';
  assert (select status from public.gam3ya where id = running) = 'active', 'still active with a month left';

  -- readable rejections
  begin
    perform public.save_gam3ya(base || '{"name":"Too many"}', 5);
    raise exception 'paid range allowed';
  exception when raise_exception then
    if sqlerrm = 'paid range allowed' then raise; end if;
    assert sqlerrm = 'months already paid must be between 0 and 4', sqlerrm;
  end;
  begin
    perform public.save_gam3ya(base || '{"receiving_month":5}');
    raise exception 'turn allowed';
  exception when raise_exception then
    if sqlerrm = 'turn allowed' then raise; end if;
    assert sqlerrm = 'your turn must be between 1 and 4', sqlerrm;
  end;
  begin
    perform public.save_gam3ya(base || '{"number_of_months":1,"receiving_month":1}');
    raise exception 'one month allowed';
  exception when raise_exception then
    if sqlerrm = 'one month allowed' then raise; end if;
    assert sqlerrm = 'number of months must be between 2 and 60', sqlerrm;
  end;
  begin
    perform public.save_gam3ya(base || jsonb_build_object('id', running, 'name', 'Running', 'number_of_months', 2));
    raise exception 'shrink allowed';
  exception when raise_exception then
    if sqlerrm = 'shrink allowed' then raise; end if;
    assert sqlerrm = 'already paid 3 months; number of months can''t be less', sqlerrm;
  end;

  -- edit rebuilds only unpaid rows; paid money is never touched
  edited := public.save_gam3ya(base || '{"name":"Edit"}');
  select id into tx from public.transactions where source_id = edited and description = 'Month 1/4 · Edit';
  perform public.receive_transaction(tx, 950, '2026-02-02');
  perform public.save_gam3ya(base || jsonb_build_object('id', edited, 'name', 'Edit', 'monthly_amount', 1500, 'expected_payout', 6000));
  select * into r from public.transactions where id = tx;
  assert r.status = 'completed' and r.amount = 950 and r.date = '2026-02-02', 'paid row untouched';
  assert (select array_agg(description || '=' || amount order by date) from public.transactions
          where source_id = edited and type = 'expense' and status = 'planned')
    = array['Month 2/4 · Edit=1500.00','Month 3/4 · Edit=1500.00','Month 4/4 · Edit=1500.00'], 'unpaid rebuilt at the new amount';
  assert (select amount from public.transactions where source_id = edited and type = 'income') = 6000, 'payout rebuilt';
  begin
    perform public.save_gam3ya(base || jsonb_build_object('id', edited, 'name', 'Edit', 'currency', 'USD'));
    raise exception 'currency change allowed';
  exception when raise_exception then
    if sqlerrm = 'currency change allowed' then raise; end if;
    assert sqlerrm = 'currency can''t change after a payment', sqlerrm;
  end;

  -- paid out of order (Pay on the Expenses page): an edit keeps that month paid and re-plans the open ones
  other := public.save_gam3ya(base || '{"name":"Order"}');
  select id into tx from public.transactions where source_id = other and description = 'Month 3/4 · Order';
  perform public.receive_transaction(tx, 1000, '2026-03-30');
  perform public.save_gam3ya(base || jsonb_build_object('id', other, 'name', 'Order', 'notes', 'edited'));
  assert (select array_agg(description order by date) from public.transactions
          where source_id = other and type = 'expense' and status = 'planned')
    = array['Month 1/4 · Order','Month 2/4 · Order','Month 4/4 · Order'], 'out-of-order paid month stays paid';

  -- a paid month that leaves the schedule (share now deducted in that month) covers the earliest open month
  other := public.save_gam3ya(base || '{"name":"Turn","receiving_month":1}');
  select id into tx from public.transactions where source_id = other and description = 'Month 1/4 · Turn';
  perform public.receive_transaction(tx, 1000, '2026-01-31');
  perform public.save_gam3ya(base || jsonb_build_object('id', other, 'name', 'Turn', 'receiving_month', 1,
    'pays_in_turn', false, 'expected_payout', 3000));
  assert (select array_agg(description order by date) from public.transactions
          where source_id = other and type = 'expense' and status = 'planned')
    = array['Month 3/4 · Turn','Month 4/4 · Turn'], 'paid month outside the schedule covers the earliest open one';

  -- last unpaid row in → completed; an edit that adds a month → active again, payout not duplicated
  select id into tx from public.transactions where source_id = running and status = 'planned';
  perform public.receive_transaction(tx, 1000, '2026-04-30');
  assert (select status from public.gam3ya where id = running) = 'completed', 'last payment completes it';
  perform public.save_gam3ya(base || jsonb_build_object('id', running, 'name', 'Running', 'number_of_months', 5,
    'expected_payout', 5000, 'status', 'completed'));
  assert (select status from public.gam3ya where id = running) = 'active', 'more months → active again';
  assert (select array_agg(description) from public.transactions where source_id = running and status = 'planned')
    = array['Month 5/5 · Running'], 'only the new month is planned';
  assert (select count(*) from public.transactions where source_id = running and type = 'income') = 1, 'payout not duplicated';

  -- cancel: unpaid rows go, paid stay
  perform public.save_gam3ya(base || jsonb_build_object('id', edited, 'name', 'Edit', 'monthly_amount', 1500,
    'expected_payout', 6000, 'status', 'cancelled'));
  assert (select status from public.gam3ya where id = edited) = 'cancelled', 'cancelled';
  assert not exists (select 1 from public.transactions where source_id = edited and status = 'planned'), 'cancel removes unpaid';
  assert exists (select 1 from public.transactions where source_id = edited and status = 'completed'), 'cancel keeps paid';

  -- delete: unpaid rows go, paid stay (real money)
  delete from public.gam3ya where id = running;
  assert not exists (select 1 from public.transactions where source_id = running and status = 'planned'), 'delete removes unpaid';
  assert (select count(*) from public.transactions where source_id = running and status = 'completed') = 5, 'delete keeps paid';

  -- Gam3ya categories deleted in Settings: rows still save, uncategorized
  delete from public.categories where lower(name) = 'gam3ya';
  gid := public.save_gam3ya(base || '{"name":"NoCat"}');
  assert (select count(*) from public.transactions where source_id = gid and category_id is null) = 5, 'saved without categories';

  -- another user sees nothing and can't pay or edit
  perform set_config('request.jwt.claim.sub', b::text, true);
  assert (select count(*) from public.gam3ya) = 0, 'B sees gam3yas';
  assert (select count(*) from public.transactions) = 0, 'B sees rows';
  begin
    perform public.receive_transaction(tx, 1, '2026-10-01');
    raise exception 'B paid A';
  exception when raise_exception then
    if sqlerrm = 'B paid A' then raise; end if;
  end;
  begin
    perform public.save_gam3ya(base || jsonb_build_object('id', gid, 'name', 'Hijack'));
    raise exception 'B edited A';
  exception when raise_exception then
    if sqlerrm = 'B edited A' then raise; end if;
    assert sqlerrm = 'gam3ya not found', sqlerrm;
  end;

  raise exception 'GAM3YA_TESTS_PASSED';
end $$;
