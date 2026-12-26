-- The client-work UI is live. Reconcile anything the old UI wrote after migration 05, then drop what it replaced.
-- Every step is idempotent.

-- Old-UI projects: free-text client → client record.
insert into public.clients (user_id, name)
select distinct p.user_id, trim(p.client) from public.projects p
where p.client_id is null and trim(coalesce(p.client, '')) <> ''
  and not exists (select 1 from public.clients c where c.user_id = p.user_id and c.name = trim(p.client));
update public.projects p set client_id = c.id
from public.clients c
where p.client_id is null and c.user_id = p.user_id and c.name = trim(p.client);

-- The old "Receive payment" left the backfilled planned row open on paid projects; leads and cancelled expect nothing.
delete from public.transactions t
using public.projects p
where t.source_id = p.id and t.source_type in ('salla','freelance') and t.status in ('planned','pending')
  and p.status not in ('in_progress','waiting_payment');

-- Open projects the old UI created without installments get one for the full amount.
insert into public.transactions (user_id, type, amount, currency, category_id, date, description, source_type, source_id, status)
select p.user_id, 'income', p.amount, p.currency,
  (select c.id from public.categories c
   where c.user_id = p.user_id and c.type = 'income' and lower(c.name) = p.type order by c.sort_order limit 1),
  coalesce(p.expected_payment_date, p.due_date, current_date), 'Payment · ' || p.title, p.type, p.id, 'planned'
from public.projects p
where p.status in ('in_progress','waiting_payment')
  and not exists (select 1 from public.transactions t where t.source_id = p.id);

alter table public.projects drop column client, drop column expected_payment_date;
drop function public.receive_project_payment(uuid, numeric, date);
