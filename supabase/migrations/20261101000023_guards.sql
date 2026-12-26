-- Small guards.

-- ───────── a category, client or project named on a row must be the caller's
-- RLS checks a row's user_id only, and foreign keys ignore RLS, so without this a row could name another user's
-- category, client or project (the check_row_wallets pattern). Runs as the caller, so it sees only their rows.
create or replace function public.check_row_refs()
returns trigger
language plpgsql security invoker set search_path = public as $$
declare
  r jsonb := to_jsonb(new);
begin
  if r->>'category_id' is not null and not exists (select 1 from public.categories where id = (r->>'category_id')::uuid) then
    raise exception 'category not found';
  end if;
  if r->>'client_id' is not null and not exists (select 1 from public.clients where id = (r->>'client_id')::uuid) then
    raise exception 'client not found';
  end if;
  if r->>'project_id' is not null and not exists (select 1 from public.projects where id = (r->>'project_id')::uuid) then
    raise exception 'project not found';
  end if;
  return new;
end $$;
revoke execute on function public.check_row_refs() from public, anon, authenticated;

create trigger transactions_refs_owned before insert or update of category_id on public.transactions
  for each row execute function public.check_row_refs();
create trigger recurring_items_refs_owned before insert or update of category_id on public.recurring_items
  for each row execute function public.check_row_refs();
create trigger projects_refs_owned before insert or update of client_id on public.projects
  for each row execute function public.check_row_refs();
create trigger tasks_refs_owned before insert or update of client_id, project_id on public.tasks
  for each row execute function public.check_row_refs();

-- ───────── new functions: not executable by everyone
-- Postgres gives PUBLIC (so anon too) EXECUTE on every new function, and a per-schema revoke can't take back that
-- global default; only a global one can. authenticated and service_role keep theirs in public (Supabase's defaults).
alter default privileges for role postgres revoke execute on functions from public;

-- ───────── receipt files with no attachments row
-- Left behind when a delete cascades (a project, a recurring item) or a file removal fails. Older than a day only, so a
-- file still being uploaded (its row not saved yet) is never taken. The app removes them through the Storage API.
create or replace function public.stray_receipts()
returns setof text
language sql stable security invoker set search_path = public as $$
  select o.name from storage.objects o
  where o.bucket_id = 'receipts'
    and (storage.foldername(o.name))[1] = (select auth.uid())::text
    and o.created_at < now() - interval '1 day'
    and not exists (select 1 from public.attachments a where a.path = o.name)
  limit 100
$$;
revoke execute on function public.stray_receipts() from public, anon;
grant execute on function public.stray_receipts() to authenticated;
