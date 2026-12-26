-- Advisor fixes: pin search_path; handle_new_user is a trigger, not an API endpoint.
alter function public.set_updated_at() set search_path = public;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.pay_recurring(uuid, numeric, date) from public, anon;
grant execute on function public.pay_recurring(uuid, numeric, date) to authenticated;
