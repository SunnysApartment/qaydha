-- Least privilege. RLS already limits rows to their owner; these grants also limit what each role can do at all,
-- so one slip later (a policy without `to authenticated`, a function without its revoke) can't expose data.

-- anon (not signed in) needs nothing in public: the app only reads and writes once signed in.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on function public.set_updated_at() from public, anon;

-- authenticated: rows only. TRUNCATE ignores RLS; TRIGGER, REFERENCES (and MAINTAIN on 17) aren't needed.
revoke all on all tables in schema public from authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- The same for what later migrations create (they run as postgres). Functions keep their own revoke/grant lines.
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
alter default privileges for role postgres in schema public revoke all on tables from authenticated;
alter default privileges for role postgres in schema public grant select, insert, update, delete on tables to authenticated;
