-- Skip a recurring item's next due occurrence: it moves on to the following one, as a payment would, and no expense is
-- recorded. `due` is the occurrence the user saw, so a second tap (or a retried request) doesn't skip another one.
create or replace function public.skip_recurring(item_id uuid, due date)
returns date
language plpgsql security invoker set search_path = public as $$
declare
  r public.recurring_items;
  nxt date;
begin
  select * into r from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  if r.next_due_date <> due then return r.next_due_date; end if;  -- already moved on
  nxt := public.next_occurrence(r.start_date, r.next_due_date, r.frequency, r."interval");
  update public.recurring_items set
    next_due_date = nxt,
    status = case when r.end_date is not null and nxt > r.end_date then 'expired' else status end
  where id = item_id;
  return nxt;
end $$;
revoke execute on function public.skip_recurring(uuid, date) from public, anon;
grant execute on function public.skip_recurring(uuid, date) to authenticated;
