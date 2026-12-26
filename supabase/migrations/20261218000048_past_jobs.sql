-- A job left instead of deleted: the salary keeps its history and says why it ended. Its last day is end_date and
-- its status stops being active, so it no longer counts as money coming in; the app lists it under Past jobs.
alter table public.recurring_items add column end_reason text
  check (end_reason in ('resigned', 'laid_off', 'contract_ended', 'company_closed', 'other'));
alter table public.recurring_items add constraint recurring_items_end_reason_income
  check (end_reason is null or (type = 'income' and status <> 'active'));
