-- A fee row goes AFTER its transfer or payment is deleted, not before: a BEFORE trigger that deletes a row the same
-- statement also deletes (a bulk delete, or removing an account) fails with "tuple ... already modified".
drop trigger transfers_delete_fee on public.transfers;
drop trigger transactions_delete_fee on public.transactions;
create trigger transfers_delete_fee after delete on public.transfers
  for each row execute function public.delete_fee_rows();
create trigger transactions_delete_fee after delete on public.transactions
  for each row execute function public.delete_fee_rows();
