-- Onboarding progress: starts empty, the owner can save it, only an object of a sane size.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select chk.eq('onboarding starts empty', (select onboarding::text from public.settings where user_id = auth.uid()), '{}');
update public.settings set onboarding = '{"welcomed": true, "tours": {"menu": 2}}' where user_id = auth.uid();
select chk.eq('you can save your progress', (select onboarding->'tours'->>'menu' from public.settings where user_id = auth.uid()), '2');
select chk.err('progress must be an object', 'update public.settings set onboarding = ''[1]'' where user_id = auth.uid()', 'settings_onboarding_check');
select chk.err('progress can''t grow without end',
  format('update public.settings set onboarding = %L where user_id = auth.uid()', jsonb_build_object('x', repeat('a', 5000))), 'settings_onboarding_check');
reset role;
