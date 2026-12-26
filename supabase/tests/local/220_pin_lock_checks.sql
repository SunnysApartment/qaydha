-- Whether the account uses the PIN lock: off to start with, and only your own row.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select chk.eq('the PIN lock starts off', (select pin_lock::text from public.settings where user_id = auth.uid()), 'false');
update public.settings set pin_lock = true;  -- no filter: RLS alone must keep it to your own row
select chk.eq('you can note that you use the PIN lock', (select pin_lock::text from public.settings where user_id = auth.uid()), 'true');
reset role;
select chk.eq('nobody else''s setting changed', (select count(*)::text from public.settings where pin_lock), '1');
