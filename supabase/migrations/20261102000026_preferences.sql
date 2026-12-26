-- Preferences saved with the account (Stage 3), so every phone opens the same way. Language and theme stay empty until
-- chosen on an account: the phone's own choice is used (and saved here the first time it changes).
alter table public.settings
  add column language text check (language in ('en','ar')),
  add column theme text check (theme in ('light','dark','system')),
  add column time_zone text check (time_zone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$' and length(time_zone) <= 64),
  add column date_format text not null default 'short' check (date_format in ('short','dmy','ymd')),
  add column time_format text not null default 'auto' check (time_format in ('auto','12','24')),
  add column number_format text not null default 'comma' check (number_format in ('comma','dot','space')),
  add column digits text not null default 'auto' check (digits in ('auto','latin','arabic')),
  add column currency_display text not null default 'auto' check (currency_display in ('auto','code','symbol')),
  add column landing_page text not null default '/' check (landing_page ~ '^/[a-z0-9/-]*$' and length(landing_page) <= 40),
  add column notify_in_app boolean not null default true;
