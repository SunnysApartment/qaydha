-- Home recurring bills: a third kind next to Personal and Work, for what the household shares (Netflix, Shahid).
-- A salary stays Personal or Work, so Home is for bills only. Every row today is Personal or Work, so nothing changes.
alter table public.recurring_items drop constraint recurring_items_kind_check;
alter table public.recurring_items add constraint recurring_items_kind_check check (kind in ('personal','work','home'));
alter table public.recurring_items add constraint recurring_items_home_bill_check check (kind <> 'home' or type = 'expense');
