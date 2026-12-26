-- Loans ("أدفع الـ عليك") and piggy goals ("الحصالة").
-- A loan is money lent to someone or borrowed from someone; it and each repayment move a wallet, but they are not
-- income or expenses. A piggy goal is a wallet of kind 'piggy' with a target: money goes in and out by transfers.

-- ───────── loans
create table public.loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  direction text not null check (direction in ('lent','borrowed')),
  person text not null check (btrim(person) <> ''),
  amount numeric(14,2) not null check (amount > 0),
  date date not null default current_date,
  due_date date,
  wallet_id uuid references public.wallets on delete restrict,
  note text,
  forgiven_on date,  -- "forgive the rest": closed without moving any wallet
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.loans (user_id, date);
create index on public.loans (wallet_id);

-- ───────── repayments, in parts
create table public.loan_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  loan_id uuid not null references public.loans on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  date date not null default current_date,
  wallet_id uuid references public.wallets on delete restrict,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.loan_payments (user_id, date);
create index on public.loan_payments (loan_id);
create index on public.loan_payments (wallet_id);

create trigger loans_updated_at before update on public.loans
  for each row execute function public.set_updated_at();
create trigger loan_payments_updated_at before update on public.loan_payments
  for each row execute function public.set_updated_at();
alter table public.loans enable row level security;
alter table public.loan_payments enable row level security;
create policy "owner access" on public.loans for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "owner access" on public.loan_payments for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- a wallet named on a row must be the caller's (RLS checks user_id only; foreign keys ignore RLS)
create trigger loans_wallet_owned before insert or update of wallet_id on public.loans
  for each row execute function public.check_row_wallets();
create trigger loan_payments_wallet_owned before insert or update of wallet_id on public.loan_payments
  for each row execute function public.check_row_wallets();

-- the same for the loan a repayment belongs to
create or replace function public.check_loan_owned(lid uuid)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  if lid is not null and not exists (select 1 from public.loans where id = lid) then
    raise exception 'loan not found';
  end if;
end $$;
revoke execute on function public.check_loan_owned(uuid) from public, anon;
grant execute on function public.check_loan_owned(uuid) to authenticated;

create or replace function public.check_row_loan()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  perform public.check_loan_owned(new.loan_id);
  return new;
end $$;
create trigger loan_payments_loan_owned before insert or update of loan_id on public.loan_payments
  for each row execute function public.check_row_loan();
revoke execute on function public.check_row_loan() from public, anon, authenticated;

-- ───────── piggy goals: a wallet kind with a target amount and an optional date
alter table public.wallets drop constraint wallets_kind_check;
alter table public.wallets add constraint wallets_kind_check check (kind in ('bank','wallet','card','cash','piggy'));
alter table public.wallets add column target_amount numeric(14,2) check (target_amount > 0);
alter table public.wallets add column target_date date;
alter table public.wallets add constraint wallets_target_only_piggy
  check (kind = 'piggy' or (target_amount is null and target_date is null));
