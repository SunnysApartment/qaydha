-- Profiles (Stage 2): each account's name, username, phone, a few words about them, and a picture.
-- The email, sign-in methods and created date stay in Supabase Auth.

create table public.profiles (
  user_id uuid primary key references auth.users on delete cascade default auth.uid(),
  full_name text check (full_name is null or length(btrim(full_name)) between 1 and 80),
  -- stored lower-case, so the unique index below is case-insensitive
  username text check (username is null or username ~ '^[a-z0-9_.]{3,30}$'),
  phone text check (phone is null or phone ~ '^\+?[0-9 ()-]{6,20}$'),
  about text check (about is null or length(about) <= 300),
  -- a file in the user's own folder of the avatars bucket
  avatar_path text constraint profiles_avatar_path_check check (avatar_path is null or split_part(avatar_path, '/', 1) = user_id::text),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_username_key on public.profiles (username);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
alter table public.profiles enable row level security;
create policy "owner access" on public.profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ───────── a new user gets a profile, named from the sign-up form (or the name Google gives)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.settings (user_id) values (new.id);
  insert into public.categories (user_id, name, type, sort_order)
  select new.id, c.name, c.type, c.ord
  from (values
    ('Home','expense',1), ('Groceries','expense',2), ('Utilities','expense',3), ('Internet','expense',4),
    ('Transportation','expense',5), ('Food','expense',6), ('Pharmacy','expense',7), ('Personal','expense',8),
    ('Shopping','expense',9), ('Maintenance','expense',10), ('Work','expense',11), ('Subscriptions','expense',12),
    ('Gam3ya','expense',13), ('Fees','expense',14), ('Other','expense',99),
    ('Salary','income',1), ('Salla','income',2), ('Freelance','income',3), ('Gam3ya','income',4), ('Other','income',99)
  ) as c(name, type, ord);
  insert into public.profiles (user_id, full_name)
  values (new.id, left(nullif(btrim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name')), ''), 80));
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- users made before profiles existed
insert into public.profiles (user_id, full_name)
select id, left(nullif(btrim(coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name')), ''), 80)
from auth.users
on conflict (user_id) do nothing;

-- ───────── pictures: a private bucket, small photos only, each user only in their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 524288, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
create policy "avatars select own folder" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars insert own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars delete own folder" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
