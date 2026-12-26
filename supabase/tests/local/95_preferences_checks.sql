-- Preferences saved with the account: sensible defaults, only known values, and only your own row.
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select chk.eq('new preferences start at the defaults',
  (select coalesce(language, '-') || '|' || coalesce(theme, '-') || '|' || date_format || '|' || time_format || '|' || number_format
     || '|' || digits || '|' || currency_display || '|' || landing_page || '|' || notify_in_app::text
   from public.settings where user_id = auth.uid()), '-|-|short|auto|comma|auto|auto|/|true');
update public.settings set language = 'ar', theme = 'system', time_zone = 'Africa/Cairo', date_format = 'dmy', time_format = '24',
  number_format = 'dot', digits = 'latin', currency_display = 'code', landing_page = '/money/expenses', notify_in_app = false
  where user_id = auth.uid();
select chk.eq('you can change your preferences',
  (select language || '|' || theme || '|' || time_zone || '|' || date_format || '|' || landing_page from public.settings where user_id = auth.uid()),
  'ar|system|Africa/Cairo|dmy|/money/expenses');
select chk.err('an unknown language is refused', 'update public.settings set language = ''fr'' where user_id = auth.uid()', 'settings_language_check');
select chk.err('an unknown theme is refused', 'update public.settings set theme = ''blue'' where user_id = auth.uid()', 'settings_theme_check');
select chk.err('a time zone that isn''t one is refused', 'update public.settings set time_zone = ''Cairo; drop'' where user_id = auth.uid()', 'settings_time_zone_check');
select chk.err('a first page outside the app is refused', 'update public.settings set landing_page = ''https://evil.test'' where user_id = auth.uid()', 'settings_landing_page_check');
select chk.err('an unknown date format is refused', 'update public.settings set date_format = ''mdy'' where user_id = auth.uid()', 'settings_date_format_check');
