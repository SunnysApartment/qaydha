-- Runs after migrations 1-10 and before the wallets migration: a user who already has data and
-- the old default categories (no "Fees"). The wallets migration must back-fill Fees for them.
insert into auth.users (id, email) values ('33333333-3333-4333-8333-333333333333', 'legacy@example.test');
insert into public.transactions (user_id, type, amount, currency, date, description, source_type, status)
values ('33333333-3333-4333-8333-333333333333', 'expense', 25, 'EGP', '2026-10-01', 'Legacy bread', 'manual', 'completed');
