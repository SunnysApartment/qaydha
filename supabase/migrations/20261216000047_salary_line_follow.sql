-- A received salary's line edited later (another wallet, another day): the advance repayments taken off it in
-- 20261216000046_salary_advance.sql move with it, so the wallet still gets what really reached it.
create function public.follow_salary_line()
returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  update public.loan_payments set wallet_id = new.wallet_id, date = new.date
  where transaction_id = new.id;
  return null;
end $$;
create trigger transactions_salary_line_follow after update of wallet_id, date on public.transactions
  for each row when (old.wallet_id is distinct from new.wallet_id or old.date is distinct from new.date)
  execute function public.follow_salary_line();
revoke execute on function public.follow_salary_line() from public, anon, authenticated;
