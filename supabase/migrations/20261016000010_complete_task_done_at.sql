-- complete_task takes the time the phone ticked the task, so a task ticked offline keeps that time
-- (not the time the change was sent). The one-argument version is dropped so PostgREST resolves a single
-- complete_task; callers that pass only task_id still work (done_at null = now). A future done_at (wrong
-- phone clock) is clamped to now.

drop function if exists public.complete_task(uuid);

create function public.complete_task(task_id uuid, done_at timestamptz default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  t public.tasks;
  next_id uuid;
  anchor date;
begin
  select * into t from public.tasks where id = task_id for update;
  if not found then raise exception 'task not found'; end if;

  update public.tasks
     set completed = true,
         completed_at = coalesce(completed_at, least(coalesce(done_at, now()), now()))
   where id = task_id;

  if t.frequency <> 'once' and not exists (select 1 from public.tasks where parent_task_id = t.id) then
    anchor := coalesce(t.anchor_date, t.due_date);
    insert into public.tasks (title, description, category, priority, frequency, "interval", due_date, anchor_date,
                              parent_task_id, notes, client_id, project_id)
    values (t.title, t.description, t.category, t.priority, t.frequency, t."interval",
            public.next_occurrence(anchor, t.due_date, t.frequency, t."interval"), anchor,
            t.id, t.notes, t.client_id, t.project_id)
    returning id into next_id;
  end if;
  return next_id;
end $$;

revoke execute on function public.complete_task(uuid, timestamptz) from public, anon;
grant execute on function public.complete_task(uuid, timestamptz) to authenticated;
