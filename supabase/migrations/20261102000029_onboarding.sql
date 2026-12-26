-- Onboarding progress with the account (Stage 6): the welcome seen, each tour's step or "done", the tours already offered.
alter table public.settings add column onboarding jsonb not null default '{}'::jsonb
  check (jsonb_typeof(onboarding) = 'object' and length(onboarding::text) <= 4000);
