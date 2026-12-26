-- Whether this account uses the PIN lock: only yes or no, never the PIN (that stays on the phone). A new copy of the
-- app (a new phone, or the icon removed and added again) has no PIN, so it can then remind its owner to set one.
alter table public.settings add column pin_lock boolean not null default false;
