-- Stage 7 checks: a shopping or pharmacy item can't point at another user's expense, nor a task at another user's
-- task; indexes for the links used when deleting and filtering; the updated_at trigger isn't callable directly.

-- ───────── rows name only the caller's own rows (as migration 23, plus the expense and parent task links)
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
  if r->>'expense_transaction_id' is not null
     and not exists (select 1 from public.transactions where id = (r->>'expense_transaction_id')::uuid) then
    raise exception 'transaction not found';
  end if;
  if r->>'parent_task_id' is not null and not exists (select 1 from public.tasks where id = (r->>'parent_task_id')::uuid) then
    raise exception 'task not found';
  end if;
  return new;
end $$;
revoke execute on function public.check_row_refs() from public, anon, authenticated;

create trigger shopping_items_refs_owned before insert or update of expense_transaction_id on public.shopping_items
  for each row execute function public.check_row_refs();
create trigger pharmacy_items_refs_owned before insert or update of expense_transaction_id on public.pharmacy_items
  for each row execute function public.check_row_refs();
drop trigger tasks_refs_owned on public.tasks;
create trigger tasks_refs_owned before insert or update of client_id, project_id, parent_task_id on public.tasks
  for each row execute function public.check_row_refs();

-- ───────── indexes on links (deleting a category or an expense looks these up; attachments are read per user)
create index if not exists attachments_user_id_idx on public.attachments (user_id);
create index if not exists transactions_category_id_idx on public.transactions (category_id);
create index if not exists recurring_items_category_id_idx on public.recurring_items (category_id);
create index if not exists tasks_project_id_idx on public.tasks (project_id);
create index if not exists shopping_items_expense_transaction_id_idx on public.shopping_items (expense_transaction_id);
create index if not exists pharmacy_items_expense_transaction_id_idx on public.pharmacy_items (expense_transaction_id);

-- ───────── a trigger function: only Postgres calls it
revoke execute on function public.set_updated_at() from authenticated;
