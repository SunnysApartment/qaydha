-- Receipts: photos and PDFs attached to an expense or income. Files live in a private bucket at
-- {user_id}/{transaction_id}/{random}-{file name}; the attachments row keeps the metadata.

-- ───────── attachments
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  transaction_id uuid not null references public.transactions on delete cascade,
  path text not null unique constraint attachments_path_owner_check check (split_part(path, '/', 1) = user_id::text),
  name text not null check (btrim(name) <> ''),
  -- the bucket's list below; no SVG (an image type that can carry script)
  mime text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf')),
  size int not null check (size > 0 and size <= 10485760),
  created_at timestamptz not null default now()
);
create index on public.attachments (transaction_id);

alter table public.attachments enable row level security;
-- owner policy, plus the transaction must be one the caller can see (a foreign id would pass the FK alone)
create policy "owner access" on public.attachments for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
    and exists (select 1 from public.transactions t where t.id = transaction_id));

-- ───────── private bucket: 10 MB per file, common photo types and PDFs only (listed: wildcards aren't documented here)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760,
  array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ───────── storage: each user sees, adds and removes only files in their own top folder
create policy "receipts select own folder" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts insert own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts delete own folder" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
