-- Bill groups, review fix: "Edit group" can't rename a group onto another group's name. Merging would leave items of one
-- group with different currencies and kinds (a USD price read as EGP), and a group delete would take items the current
-- filter hides. To move an item, take it out of its group and type the other group's name on it.
create or replace function public.set_bill_group(old_name text, p jsonb)
returns integer
language plpgsql security invoker set search_path = public as $$
declare
  n int;
  new_name text := btrim(p->>'group_name');
begin
  if new_name is distinct from old_name and exists (select 1 from public.recurring_items where group_name = new_name) then
    raise exception 'a group with this name already exists';
  end if;
  update public.recurring_items set
    group_name = new_name,
    kind = p->>'kind',
    provider = nullif(btrim(p->>'provider'), ''),
    category_id = nullif(p->>'category_id', '')::uuid,
    currency = p->>'currency',
    person_id = nullif(p->>'person_id', '')::uuid
  where group_name = old_name;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'group not found'; end if;
  return n;
end $$;
revoke execute on function public.set_bill_group(text, jsonb) from public, anon;
grant execute on function public.set_bill_group(text, jsonb) to authenticated;
