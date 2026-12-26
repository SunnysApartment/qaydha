#!/bin/bash
# Throwaway Postgres 16 check of the Supabase migrations (never touches the real Supabase database).
#   sh run.sh                      uses this repo's supabase/migrations
#   MIGDIR=/path/to/migrations sh run.sh
#   On Windows (Docker Desktop), from the repo root in PowerShell, with the data dir inside the container (no double
#   quotes inside the bash part: Windows PowerShell 5.1 drops them):
#     docker run --rm -v "${PWD}/supabase:/src:ro" postgres:16 bash -c 'cp -r /src /tmp/s; chown -R postgres /tmp/s;
#       runuser -u postgres -- env PGBIN=/usr/lib/postgresql/16/bin PORT=54329 bash /tmp/s/tests/local/run.sh | tail -40'
# Steps: initdb in a temp dir, start on a free localhost port, apply 00_stub.sql, then every migration in
# name order (inside a transaction each), with 01_legacy_user.sql run just before the wallets migration,
# then 05_helpers.sql and each feature's checks whose migration is present (10_wallets_checks.sql for *_wallets.sql,
# 20_family_checks.sql for *_family.sql, 30_receipts_checks.sql for *_receipts.sql,
# 40_grants_checks.sql for *_grants.sql, 50_shopping_checks.sql for *_shopping.sql, 60_loans_piggy_checks.sql for
# *_loans_piggy.sql, 70_guards_checks.sql for *_guards.sql,
# 80_skip_recurring_checks.sql for *_skip_recurring.sql, 90_profiles_checks.sql for *_profiles.sql,
# 95_preferences_checks.sql for *_preferences.sql,
# 97_rates_checks.sql for *_rates.sql, 98_demo_checks.sql for *_demo.sql, 99_onboarding_checks.sql for *_onboarding.sql,
# 100_hardening_checks.sql for *_hardening.sql, 110_car_fuel_checks.sql for *_car_fuel.sql,
# 120_recurring_groups_checks.sql for *_recurring_groups.sql, 130_car_costs_checks.sql for *_car_costs.sql,
# 140_recurring_income_checks.sql for *_recurring_income.sql, 150_home_bills_checks.sql for *_home_bills.sql,
# 160_wallet_amount_checks.sql for *_wallet_amount.sql, 170_home_kind_checks.sql for *_home_kind.sql,
# 180_installments_checks.sql for *_installments.sql, 190_salary_advance_checks.sql for *_salary_advance.sql,
# 200_salary_line_follow_checks.sql for *_salary_line_follow.sql, 210_past_jobs_checks.sql for *_past_jobs.sql,
# 220_pin_lock_checks.sql for *_pin_lock.sql, 230_pay_off_wallet_checks.sql for *_pay_off_wallet.sql,
# 240_first_amount_checks.sql for *_first_amount.sql, 250_charged_to_checks.sql for *_charged_to.sql,
# 260_seven_changes_checks.sql for *_seven_changes.sql), all in one psql session.
# Output goes to last-run.log next to this script; the data dir is deleted at the end.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
MIGDIR="${MIGDIR:-$HERE/../../migrations}"
PGBIN="${PGBIN:-/opt/homebrew/bin}"  # elsewhere (a postgres:16 container on Windows): PGBIN=/usr/lib/postgresql/16/bin
WORK="$(mktemp -d "$HERE/.run.XXXXXX")"
DATA="$WORK/data"
LOG="$HERE/last-run.log"
PORT="${PORT:-$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')}"
export PGCLIENTENCODING=UTF8
export LC_ALL=C LANG=C  # the postmaster refuses to start under the inherited locale
PSQL="$PGBIN/psql -X -q -h 127.0.0.1 -p $PORT -U postgres -d raqib_check -v ON_ERROR_STOP=1"

cleanup() {
  local rc=$?
  "$PGBIN/pg_ctl" -D "$DATA" -m fast stop >/dev/null 2>&1
  rm -rf "$WORK"
  if [ "$rc" -ne 0 ]; then echo "--- run failed (exit $rc); tail of $LOG:"; tail -40 "$LOG"; fi
}
trap cleanup EXIT

{
  echo "== migrations: $MIGDIR"
  echo "== port: $PORT (localhost only, throwaway cluster)"
  "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust -E UTF8 --locale=C >"$WORK/initdb.log" 2>&1 || { echo "initdb failed"; cat "$WORK/initdb.log"; exit 1; }
  echo "unix_socket_directories = ''" >>"$DATA/postgresql.conf"  # TCP only: the scratch path is too long for a socket
  printf 'fsync = off\nsynchronous_commit = off\nfull_page_writes = off\n' >>"$DATA/postgresql.conf"  # deleted at the end: speed only
  "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null || { echo "start failed"; cat "$WORK/pg.log"; exit 1; }
  "$PGBIN/psql" -X -q -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -c "create database raqib_check" || exit 1

  echo "== stub"
  $PSQL -f "$HERE/00_stub.sql" || { echo "STUB FAILED"; exit 1; }

  for f in "$MIGDIR"/*.sql; do
    base="$(basename "$f")"
    case "$base" in
      20261023000011_*) echo "== legacy user (between migrations 10 and 11)"; $PSQL -f "$HERE/01_legacy_user.sql" || { echo "LEGACY SEED FAILED"; exit 1; } ;;
    esac
    echo "== migration $base"
    $PSQL -1 -f "$f" || { echo "MIGRATION FAILED: $base"; exit 1; }
  done

  set -- "$HERE/05_helpers.sql"  # the check files, as a space-safe list
  for feature in wallets family receipts grants shopping loans_piggy guards skip_recurring profiles preferences rates demo onboarding hardening car_fuel recurring_groups car_costs recurring_income home_bills wallet_amount home_kind installments salary_advance salary_line_follow past_jobs pin_lock pay_off_wallet first_amount charged_to seven_changes; do
    if ls "$MIGDIR"/*_"$feature".sql >/dev/null 2>&1; then set -- "$@" "$HERE"/[0-9]*_"$feature"_checks.sql
    else echo "== no $feature migration: its checks are skipped"; fi
  done
  echo "== checks: $*"
  cat "$@" | $PSQL -f - 2>&1
  status=$?
  echo "== checks exit status: $status"
} >"$LOG" 2>&1

cat "$LOG"
pass=$(grep -c 'NOTICE:  PASS' "$LOG"); fail=$(grep -c 'NOTICE:  FAIL' "$LOG")
echo "== summary: PASS $pass, FAIL $fail (log: $LOG)"
[ "$fail" -eq 0 ] && [ "$pass" -gt 0 ] && grep -q '== checks exit status: 0' "$LOG"  # the exit status says it all
