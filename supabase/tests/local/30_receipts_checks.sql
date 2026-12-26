-- Receipts checks: attachments and the private receipts bucket. Runs after 10_wallets_checks.sql (its users and expenses).

select chk.eq('RLS enabled on attachments', (select relrowsecurity::text from pg_class where relname = 'attachments'), 'true');
select chk.eq('owner policy on attachments', (select count(*)::text from pg_policies where tablename = 'attachments' and policyname = 'owner access'), '1');
select chk.eq('bucket receipts is private', (select public::text from storage.buckets where id = 'receipts'), 'false');
select chk.eq('bucket receipts 10 MB limit', (select file_size_limit::text from storage.buckets where id = 'receipts'), '10485760');
select chk.eq('bucket receipts allowed types', (select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'receipts'),
  'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,application/pdf');
select chk.eq('storage policies on receipts: select, insert, delete only',
  (select string_agg(cmd, ',' order by cmd) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'receipts%'),
  'DELETE,INSERT,SELECT');

-- ───────── user B: a receipt on its own expense
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);

insert into public.attachments (transaction_id, path, name, mime, size)
values (chk.id('tb'), auth.uid()::text || '/' || chk.id('tb')::text || '/rcpt-b.pdf', 'b.pdf', 'application/pdf', 1000);
insert into storage.objects (bucket_id, name) values ('receipts', auth.uid()::text || '/' || chk.id('tb')::text || '/rcpt-b.pdf');
select chk.eq('B sees its own attachment and file', (select (select count(*) from public.attachments)::text || '|' || (select count(*) from storage.objects where bucket_id = 'receipts')::text), '1|1');

-- ───────── user A: attachments and storage
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

insert into public.attachments (transaction_id, path, name, mime, size)
values (chk.id('tx1'), auth.uid()::text || '/' || chk.id('tx1')::text || '/rcpt-a.pdf', 'a.pdf', 'application/pdf', 2048);
insert into public.attachments (transaction_id, path, name, mime, size)
values (chk.id('tx1'), auth.uid()::text || '/' || chk.id('tx1')::text || '/photo.jpg', 'photo.jpg', 'image/jpeg', 500000);
select chk.eq('A attaches a PDF and a photo to its expense', (select count(*)::text from public.attachments where transaction_id = chk.id('tx1')), '2');
select chk.err('attachment: text file refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tx1'), auth.uid()::text || '/x/t.txt', 't.txt', 'text/plain', 10)$q$, 'attachments_mime_check');
select chk.err('attachment: an SVG (an image that can carry script) is refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tx1'), auth.uid()::text || '/x/a.svg', 'a.svg', 'image/svg+xml', 10)$q$, 'attachments_mime_check');
select chk.err('attachment: a photo type the bucket does not take is refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tx1'), auth.uid()::text || '/x/a.bmp', 'a.bmp', 'image/bmp', 10)$q$, 'attachments_mime_check');
select chk.err('attachment: over 10 MB refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tx1'), auth.uid()::text || '/x/big.pdf', 'big.pdf', 'application/pdf', 10485761)$q$, 'attachments_size_check');
select chk.err('attachment: a path in another user''s folder refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tx1'), '22222222-2222-4222-8222-222222222222/x/y.pdf', 'y.pdf', 'application/pdf', 10)$q$, 'attachments_path_owner_check');
select chk.err('attachment on another user''s expense refused', $q$insert into public.attachments (transaction_id, path, name, mime, size)
  values (chk.id('tb'), auth.uid()::text || '/' || chk.id('tb')::text || '/z.pdf', 'z.pdf', 'application/pdf', 10)$q$, 'row-level security');
select chk.err('storage: upload into another user''s folder refused',
  $q$insert into storage.objects (bucket_id, name) values ('receipts', '22222222-2222-4222-8222-222222222222/x/evil.pdf')$q$, 'row-level security');
insert into storage.objects (bucket_id, name) values ('receipts', auth.uid()::text || '/' || chk.id('tx1')::text || '/rcpt-a.pdf');
select chk.eq('storage: A sees only its own receipt files', (select count(*)::text from storage.objects where bucket_id = 'receipts'), '1');
select chk.eq('storage: A sees none of B''s files', (select count(*)::text from storage.objects where name like '22222222-2222-4222-8222-222222222222/%'), '0');
delete from storage.objects where bucket_id = 'receipts' and name like '22222222-2222-4222-8222-222222222222/%';  -- no rows visible: nothing deleted, no error

-- ───────── as the owner: B's file survived A's delete, cascade from an expense
reset role;
select chk.eq('B''s file survived A''s delete attempt',
  (select count(*)::text from storage.objects where name like '22222222-2222-4222-8222-222222222222/%'), '1');
delete from public.transactions where id = chk.id('tx1');
select chk.eq('deleting an expense cascades its attachments', (select count(*)::text from public.attachments where transaction_id = chk.id('tx1')), '0');

set role anon;
select chk.err('anon cannot read attachments', $q$select count(*) from public.attachments$q$, 'permission denied');
reset role;
