#!/usr/bin/env bash
# A CI job's throwaway Postgres service skips crash durability (fsync, synchronous_commit, full_page_writes), which no
# test exercises: a test can't crash the server, and the database goes with the job. Each database test makes, migrates
# and truncates its own database, and with durability on those writes wait on the runner's disk: svc-ledger's freeze_pg
# took 61 s with it and 2.6 s without (#9361), and on a slow-disk Tests runner svc-pay's per-test TRUNCATE reset took
# 0.6 s tests to 14-23 s and its hooks past their 30 s budget (#10680, run 45328806557). Every job in .github/workflows
# that starts a Postgres service runs this, directly or through .github/actions/test-infra
# (tooling/ci/postgres-skip-durability.test.mjs).
#
# Usage: tooling/ci/postgres-skip-durability.sh <superuser url>
set -euo pipefail
url="${1:?usage: postgres-skip-durability.sh <superuser url>}"
psql "$url" -qc 'ALTER SYSTEM SET fsync = off' -c 'ALTER SYSTEM SET synchronous_commit = off' \
  -c 'ALTER SYSTEM SET full_page_writes = off' -tAc 'SELECT pg_reload_conf()' > /dev/null
got=''
for _ in 1 2 3 4 5; do
  got=$(psql "$url" -tAc "SELECT string_agg(name || '=' || setting, ' ' ORDER BY name) FROM pg_settings WHERE name IN ('fsync', 'synchronous_commit', 'full_page_writes')")
  [ "$got" = 'fsync=off full_page_writes=off synchronous_commit=off' ] && { echo "$got"; exit 0; }
  sleep 1
done
echo "::error::Postgres settings did not change: $got"
exit 1
