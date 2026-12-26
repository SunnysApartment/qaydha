-- Run after all migrations. Success = the error "CLIENT_WORK_TESTS_PASSED" (everything rolls back).
-- On Supabase, run only the DO block (the grant below is what Supabase already has).
grant all on all tables in schema public to authenticated;

do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  cid uuid; pid uuid; dep uuid; tid uuid; nid uuid; n int; r record;
begin
  insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) values
    ('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'cw-a@example.invalid', now(), now()),
    ('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'cw-b@example.invalid', now(), now());
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  insert into public.clients (name, currency, payment_terms, deposit_percent)
  values ('Acme', 'SAR', 'deposit', 50) returning id into cid;

  -- create: deposit + final become two planned income rows in the Freelance category
  pid := public.save_project(
    jsonb_build_object('id', '', 'type', 'freelance', 'client_id', cid, 'title', 'Site', 'amount', 3000, 'currency', 'SAR',
      'start_date', '2026-10-01', 'due_date', '2026-10-20', 'status', 'in_progress'),
    '[{"label":"Deposit","amount":1500,"due_date":"2026-10-01"},{"label":"Final","amount":1500,"due_date":"2026-10-20"}]');
  select count(*) into n from public.transactions where source_id = pid and status = 'planned' and type = 'income';
  assert n = 2, 'two installments, got ' || n;
  select id into dep from public.transactions where source_id = pid and description = 'Deposit · Site';
  assert dep is not null, 'description format';
  assert (select c.name from public.transactions t join public.categories c on c.id = t.category_id where t.id = dep) = 'Freelance', 'category';

  -- rows must add up to the total
  begin
    perform public.save_project(
      jsonb_build_object('id', pid, 'type', 'freelance', 'client_id', cid, 'title', 'Site', 'amount', 3000, 'currency', 'SAR', 'status', 'in_progress'),
      '[{"label":"Deposit","amount":1000,"due_date":"2026-10-01"}]');
    raise exception 'mismatch allowed';
  exception when raise_exception then
    if sqlerrm = 'mismatch allowed' then raise; end if;
    assert sqlerrm like 'installments must add up to the total%', sqlerrm;
  end;

  -- receive the deposit, then reschedule: the received row is untouched
  perform public.receive_transaction(dep, 1500, '2026-10-02');
  perform public.save_project(
    jsonb_build_object('id', pid, 'type', 'freelance', 'client_id', cid, 'title', 'Site v2', 'amount', 3000, 'currency', 'SAR', 'status', 'in_progress'),
    '[{"label":"Final A","amount":750,"due_date":"2026-10-15"},{"label":"Final B","amount":750,"due_date":"2026-10-25"}]');
  select * into r from public.transactions where id = dep;
  assert r.status = 'completed' and r.amount = 1500 and r.date = '2026-10-02' and r.description = 'Deposit · Site', 'received untouched';
  select count(*) into n from public.transactions where source_id = pid and status = 'planned';
  assert n = 2, 'replaced, got ' || n;

  -- currency is locked once money was received
  begin
    perform public.save_project(
      jsonb_build_object('id', pid, 'type', 'freelance', 'client_id', cid, 'title', 'Site v2', 'amount', 3000, 'currency', 'USD', 'status', 'in_progress'),
      '[{"label":"Final","amount":1500,"due_date":"2026-10-20"}]');
    raise exception 'currency change allowed';
  exception when raise_exception then
    if sqlerrm = 'currency change allowed' then raise; end if;
  end;

  -- receiving the last installment marks the project paid
  for r in select id, amount from public.transactions where source_id = pid and status = 'planned' order by date loop
    assert (select status from public.projects where id = pid) = 'in_progress', 'not paid early';
    perform public.receive_transaction(r.id, r.amount, '2026-10-26');
  end loop;
  select * into r from public.projects where id = pid;
  assert r.status = 'paid' and r.actual_payment_date = '2026-10-26', 'project paid';
  begin
    perform public.receive_transaction(dep, 1, '2026-10-27');
    raise exception 'double receive allowed';
  exception when raise_exception then
    if sqlerrm = 'double receive allowed' then raise; end if;
  end;

  -- a lead gets no installments; becoming active creates them; cancel drops only unreceived; delete keeps received
  pid := public.save_project(
    jsonb_build_object('id', '', 'type', 'salla', 'client_id', cid, 'title', 'Maybe', 'amount', 500, 'currency', 'SAR', 'status', 'lead'),
    '[{"label":"Deposit","amount":500,"due_date":"2026-10-01"}]');
  select count(*) into n from public.transactions where source_id = pid;
  assert n = 0, 'lead has none';
  perform public.save_project(
    jsonb_build_object('id', pid, 'type', 'salla', 'client_id', cid, 'title', 'Maybe', 'amount', 500, 'currency', 'SAR', 'status', 'in_progress'),
    '[{"label":"Deposit","amount":200,"due_date":"2026-10-01"},{"label":"Final","amount":300,"due_date":"2026-10-30"}]');
  select id into dep from public.transactions where source_id = pid and description like 'Deposit%';
  perform public.receive_transaction(dep, 200, '2026-10-01');
  perform public.save_project(
    jsonb_build_object('id', pid, 'type', 'salla', 'client_id', cid, 'title', 'Maybe', 'amount', 500, 'currency', 'SAR', 'status', 'cancelled'),
    '[]');
  select count(*) into n from public.transactions where source_id = pid and status = 'planned';
  assert n = 0, 'cancel removed unreceived';
  delete from public.projects where id = pid;
  select count(*) into n from public.transactions where id = dep;
  assert n = 1, 'received income kept after delete';

  -- invalid rows are rejected with a readable message
  begin
    perform public.save_project(
      jsonb_build_object('id', '', 'type', 'freelance', 'title', 'Bad', 'amount', 100, 'currency', 'EGP', 'status', 'in_progress'),
      '[{"label":"X","amount":100}]');
    raise exception 'missing due date allowed';
  exception when raise_exception then
    if sqlerrm = 'missing due date allowed' then raise; end if;
    assert sqlerrm like 'each installment needs%', sqlerrm;
  end;

  -- paid in full early: removing the leftover rows must mark the project paid
  pid := public.save_project(
    jsonb_build_object('id', '', 'type', 'freelance', 'client_id', cid, 'title', 'Early', 'amount', 1000, 'currency', 'SAR', 'status', 'in_progress'),
    '[{"label":"Deposit","amount":500,"due_date":"2026-10-01"},{"label":"Final","amount":500,"due_date":"2026-10-20"}]');
  select id into dep from public.transactions where source_id = pid and description like 'Deposit%';
  perform public.receive_transaction(dep, 1000, '2026-10-03');
  perform public.save_project(
    jsonb_build_object('id', pid, 'type', 'freelance', 'client_id', cid, 'title', 'Early', 'amount', 1000, 'currency', 'SAR', 'status', 'in_progress'),
    '[]');
  select * into r from public.projects where id = pid;
  assert r.status = 'paid' and r.actual_payment_date = '2026-10-03', 'fully received early → paid, got ' || r.status;

  -- the next instance of a repeating task keeps its client
  insert into public.tasks (title, frequency, due_date, client_id) values ('Weekly check', 'weekly', '2026-10-01', cid) returning id into tid;
  nid := public.complete_task(tid);
  assert (select client_id from public.tasks where id = nid) = cid, 'task keeps client';

  -- another user sees nothing and can't receive
  perform set_config('request.jwt.claim.sub', b::text, true);
  select count(*) into n from public.clients; assert n = 0, 'B sees clients';
  select count(*) into n from public.projects; assert n = 0, 'B sees projects';
  select count(*) into n from public.transactions; assert n = 0, 'B sees transactions';
  begin
    perform public.receive_transaction(dep, 1, '2026-10-01');
    raise exception 'B received A';
  exception when raise_exception then
    if sqlerrm = 'B received A' then raise; end if;
  end;

  raise exception 'CLIENT_WORK_TESTS_PASSED';
end $$;
