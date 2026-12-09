#!/usr/bin/env bash
# Applies every migration + seed to a throwaway local PostgreSQL and runs the RLS, ledger and
# concurrency tests. Requires PostgreSQL 15+ binaries on PATH (initdb, pg_ctl, psql).
set -euo pipefail
# macOS Homebrew PostgreSQL refuses to start without an explicit locale.
export LC_ALL="${LC_ALL:-en_US.UTF-8}" LANG="${LANG:-en_US.UTF-8}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(dirname "$(command -v pg_ctl 2>/dev/null || ls /usr/lib/postgresql/*/bin/pg_ctl | tail -1)")}"
TMP="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
cleanup() { "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

"$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
"$PGBIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses='' -c wal_level=logical" -l "$TMP/log" start >/dev/null
PSQL=("$PGBIN/psql" -h "$TMP" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

"${PSQL[@]}" -f "$ROOT/supabase/tests/local_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f "$ROOT/supabase/seed.sql"
"${PSQL[@]}" -c "select count(*) as sample_products from public.products where is_sample"
"${PSQL[@]}" -f "$ROOT/supabase/tests/rls_test.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/ledger_test.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/external_test.sql"

# --- Concurrency: the two-product limit and single in-flight payout hold under parallel requests ---
"${PSQL[@]}" -c "insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000e1', 'eve@example.com', '{\"signup_type\":\"affiliate\"}'); update public.affiliates set status = 'active' where user_id = (select id from public.profiles where email = 'eve@example.com');"
EVE="(select a.id from public.affiliates a join public.profiles p on p.id = a.user_id where p.email = 'eve@example.com')"
for n in 1 2 3 4 5; do
  ( "${PSQL[@]}" -c "select pg_sleep(0.2); select public.select_affiliate_product($EVE, '10000000-0000-0000-0000-0000000000a$n', 'u');" >/dev/null 2>&1 || true ) &
done
wait
ACTIVE=$("${PSQL[@]}" -tA -c "select count(*) from public.affiliate_products where affiliate_id = $EVE and enrollment_status = 'active'")
[ "$ACTIVE" = "2" ] || { echo "CONCURRENCY FAILURE: $ACTIVE active selections (expected 2)"; exit 1; }

BOB="(select a.id from public.affiliates a join public.profiles p on p.id = a.user_id where p.email = 'bob@example.com')"
for n in 1 2 3 4 5; do
  ( "${PSQL[@]}" -c "select pg_sleep(0.2); select public.create_payout($BOB, 'manual', 'usd', 100, null);" >/dev/null 2>&1 || true ) &
done
wait
INFLIGHT=$("${PSQL[@]}" -tA -c "select count(*) from public.payouts where affiliate_id = $BOB and status = 'processing'")
SETTLED=$("${PSQL[@]}" -tA -c "select count(*) from public.commission_ledger where affiliate_id = $BOB and payout_id is not null")
[ "$INFLIGHT" = "1" ] && [ "$SETTLED" = "1" ] || { echo "CONCURRENCY FAILURE: $INFLIGHT in-flight payouts, $SETTLED settled entries"; exit 1; }
echo "ALL CONCURRENCY TESTS PASSED (5 parallel selections -> 2 active; 5 parallel payout runs -> 1 payout)"
