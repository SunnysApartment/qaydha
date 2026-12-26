-- A bill charged to another bill: Netflix paid through the phone line comes on the Vodafone bill. It keeps its own
-- price, category and past payments, but follows the other bill's dates and is paid with it, from one total.
alter table public.recurring_items
  -- set null: deleting the phone bill leaves its services as bills of their own
  add column charged_to uuid references public.recurring_items on delete set null;
create index recurring_items_charged_to_idx on public.recurring_items (charged_to) where charged_to is not null;

-- Foreign keys ignore RLS, so this also stops a bill pointing at another user's (security invoker: it isn't found).
create function public.check_row_charged_to()
returns trigger
language plpgsql security invoker set search_path = public as $$
declare
  h public.recurring_items;
begin
  if new.charged_to is null then return new; end if;
  select * into h from public.recurring_items where id = new.charged_to;
  if not found or h.id = new.id or h.charged_to is not null or h.type <> 'expense' or new.type <> 'expense'
     or exists (select 1 from public.recurring_items where charged_to = new.id) then
    raise exception 'cannot charge this bill to that one';
  end if;
  if h.currency <> new.currency or h.frequency <> new.frequency or h."interval" <> new."interval" then
    raise exception 'charged bills share a currency and a cycle';
  end if;
  -- while both run, the dates are the other bill's: every forecast and reminder then needs no special case
  if h.status = 'active' and new.status = 'active' then
    new.start_date := h.start_date;
    new.next_due_date := h.next_due_date;
  end if;
  return new;
end $$;
create trigger recurring_items_charged_to before insert
  or update of charged_to, start_date, next_due_date, frequency, "interval", currency, type, status on public.recurring_items
  for each row execute function public.check_row_charged_to();

-- The phone bill moved on (paid, skipped or edited): its services move with it; one past its last date ends.
create function public.move_charged_bills()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  update public.recurring_items set
    status = case when end_date < new.next_due_date then 'expired' else status end,
    next_due_date = case when end_date < new.next_due_date then next_due_date else new.next_due_date end
  where charged_to = new.id and status = 'active';
  return null;
end $$;
create trigger recurring_items_move_charged
  after update of start_date, next_due_date, frequency, "interval", currency, status on public.recurring_items
  for each row when (new.status = 'active') execute function public.move_charged_bills();
revoke execute on function public.check_row_charged_to(), public.move_charged_bills() from public, anon, authenticated;

-- One total, split: each service in `charges` ({bill id: amount}) is paid its amount and the bill itself the rest, all
-- in one step. A service left out (or 0) wasn't on this bill: it moves on with nothing recorded.
create function public.pay_bill_with_charges(item_id uuid, paid_amount numeric, paid_on date, charges jsonb,
                                              p_wallet_id uuid default null, p_wallet_amount numeric default null,
                                              p_off_wallet boolean default false, p_loan_id uuid default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  c record;
  part numeric;
  wallet_part numeric;
  rest numeric := paid_amount;
  wallet_rest numeric := p_wallet_amount;
begin
  perform 1 from public.recurring_items where id = item_id for update;
  if not found then raise exception 'recurring item not found'; end if;
  for c in select e.key, e.value, r.id from jsonb_each_text(charges) e
           left join public.recurring_items r on r.id = e.key::uuid and r.charged_to = item_id and r.status = 'active'
           order by r.name, r.id
  loop
    if c.id is null then raise exception 'not charged to this bill'; end if;
    part := round(coalesce(c.value::numeric, 0), 2);
    if part < 0 then raise exception 'charge below zero'; end if;
    continue when part = 0;
    rest := rest - part;
    if rest <= 0 then raise exception 'charges reach the whole bill'; end if;
    wallet_part := round(p_wallet_amount * part / paid_amount, 2);
    wallet_rest := wallet_rest - wallet_part;
    perform public.pay_recurring(c.id, part, paid_on, p_wallet_id, wallet_part, null, p_off_wallet, p_loan_id);
  end loop;
  return public.pay_recurring(item_id, rest, paid_on, p_wallet_id, wallet_rest, null, p_off_wallet, p_loan_id);
end $$;
revoke execute on function public.pay_bill_with_charges(uuid, numeric, date, jsonb, uuid, numeric, boolean, uuid) from public, anon;
grant execute on function public.pay_bill_with_charges(uuid, numeric, date, jsonb, uuid, numeric, boolean, uuid) to authenticated;
