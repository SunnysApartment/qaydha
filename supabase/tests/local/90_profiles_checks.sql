-- Profiles (name, username, phone, picture) and deleting a whole account. Runs last: it deletes user A.
reset role;

-- a new user gets a profile, named from the sign-up form (or Google's "name")
insert into auth.users (id, email, raw_user_meta_data) values
  ('55555555-5555-4555-8555-555555555555', 'd@example.test', '{"full_name": " Dina Ali "}'),
  ('66666666-6666-4666-8666-666666666666', 'e@example.test', '{"name": "Eman"}');
select chk.eq('a new user gets a profile with the name from sign-up',
  (select full_name from public.profiles where user_id = '55555555-5555-4555-8555-555555555555'), 'Dina Ali');
select chk.eq('a Google user gets the name Google gives',
  (select full_name from public.profiles where user_id = '66666666-6666-4666-8666-666666666666'), 'Eman');
select chk.eq('users made before profiles existed have one too',
  (select count(*)::text from auth.users u where not exists (select 1 from public.profiles p where p.user_id = u.id)), '0');

set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
update public.profiles set username = 'mona_b' where user_id = auth.uid();
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
update public.profiles set full_name = 'Mona', username = 'mona.a', phone = '+20 100 123 4567' where user_id = auth.uid();
select chk.eq('you can edit your own profile',
  (select full_name || '|' || username || '|' || phone from public.profiles where user_id = auth.uid()), 'Mona|mona.a|+20 100 123 4567');
select chk.eq('you see only your own profile', (select count(*)::text from public.profiles), '1');
select chk.err('a username someone else has is refused',
  'update public.profiles set username = ''mona_b'' where user_id = auth.uid()', 'profiles_username_key');
select chk.err('a username with capitals or spaces is refused',
  'update public.profiles set username = ''Mona A'' where user_id = auth.uid()', 'profiles_username_check');
select chk.err('a phone with letters is refused',
  'update public.profiles set phone = ''call me'' where user_id = auth.uid()', 'profiles_phone_check');
select chk.err('a picture outside your own folder is refused',
  'update public.profiles set avatar_path = ''22222222-2222-4222-8222-222222222222/a.webp'' where user_id = auth.uid()', 'profiles_avatar_path_check');
update public.profiles set full_name = 'X' where user_id = '22222222-2222-4222-8222-222222222222';
select chk.err('a profile for someone else can''t be made',
  'insert into public.profiles (user_id) values (''55555555-5555-4555-8555-555555555555'')', 'row-level security');

-- pictures: a private bucket, each user only in their own folder
insert into storage.objects (bucket_id, name) values ('avatars', auth.uid()::text || '/me.webp');
select chk.eq('you can add a picture in your own folder', (select count(*)::text from storage.objects where bucket_id = 'avatars'), '1');
select chk.err('a picture in another user''s folder is refused',
  $q$insert into storage.objects (bucket_id, name) values ('avatars', '22222222-2222-4222-8222-222222222222/x.webp')$q$, 'row-level security');
reset role;
select chk.eq('another user''s profile is unchanged',
  (select coalesce(full_name, '-') || '|' || username from public.profiles where user_id = '22222222-2222-4222-8222-222222222222'), '-|mona_b');
select chk.eq('bucket avatars is private, 512 KB, photos only',
  (select public::text || '|' || file_size_limit::text || '|' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'avatars'),
  'false|524288|image/jpeg,image/png,image/webp');
select chk.eq('anon has no right on profiles',
  (has_table_privilege('anon', 'public.profiles', 'SELECT') or has_table_privilege('anon', 'public.profiles', 'UPDATE'))::text, 'false');

-- deleting a whole account removes every row it had, wallets with payments, transfers and loans included
select chk.ok('user A has wallets, payments, transfers and loans to delete',
  (select count(*) from public.wallets where user_id = '11111111-1111-4111-8111-111111111111') > 0
  and (select count(*) from public.transactions where user_id = '11111111-1111-4111-8111-111111111111' and wallet_id is not null) > 0
  and (select count(*) from public.loans where user_id = '11111111-1111-4111-8111-111111111111') > 0);
select chk.err('a wallet still used by a payment still can''t be deleted on its own',
  format('delete from public.wallets where id = %L', chk.id('w1')), 'foreign key');
delete from auth.users where id = '11111111-1111-4111-8111-111111111111';
select chk.eq('deleting user A leaves none of its rows',
  (select (
     (select count(*) from public.wallets where user_id = '11111111-1111-4111-8111-111111111111')
   + (select count(*) from public.transactions where user_id = '11111111-1111-4111-8111-111111111111')
   + (select count(*) from public.transfers where user_id = '11111111-1111-4111-8111-111111111111')
   + (select count(*) from public.loans where user_id = '11111111-1111-4111-8111-111111111111')
   + (select count(*) from public.profiles where user_id = '11111111-1111-4111-8111-111111111111')
   + (select count(*) from public.settings where user_id = '11111111-1111-4111-8111-111111111111'))::text), '0');
select chk.eq('user B is untouched', (select count(*)::text from public.profiles where user_id = '22222222-2222-4222-8222-222222222222'), '1');
