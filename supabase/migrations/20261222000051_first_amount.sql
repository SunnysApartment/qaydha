-- A salary's first payday can bring a different amount, like a part month for a job joined mid-month. It belongs to
-- the payday the schedule starts on (start_date), so once that payday is received or skipped it no longer counts.
alter table public.recurring_items add column first_amount numeric(12,2) check (first_amount > 0);
alter table public.recurring_items add constraint recurring_items_first_amount_income
  check (first_amount is null or type = 'income');
