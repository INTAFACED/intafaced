#!/usr/bin/env bash
# Starts the test Postgres on 127.0.0.1:5432 with its clock a year ahead, for the jobs that run the tests a year ahead
# (clock-ahead.sh). A test that writes `now()` in SQL and reads it back against the test's own clock must see the same
# year on both sides, or a test that is right on any date fails here (svc-academy's inactive-learner count read every
# learner as a year idle while the database kept the real clock).
#
#   bash tooling/ci/postgres-ahead.sh <database>     (user and password: intafaced, as the jobs' service containers)
#
# The image is the one the jobs' service containers use, with Alpine's libfaketime added at start. It fails unless the
# server's now() reads at least 360 days after the real clock.
#
# One thing does not move with it: Postgres's own timeouts (statement_timeout, lock_timeout,
# idle_in_transaction_session_timeout) never fire under libfaketime (a 1 s statement_timeout let a 10 s pg_sleep run
# out, on the Alpine and the Debian image alike). The tests that wait on one are named in clock-ahead-verdict.mjs. Kept
# on the real clock instead, the database disagreed with the tests' clock in about 220 tests that compare a time SQL
# wrote with the service's own (run 46563186680), none of which would fail on a real date.
set -euo pipefail

db=${1:?usage: postgres-ahead.sh <database>}
docker run -d --name intafaced-ci-postgres-ahead -p 5432:5432 \
  -e POSTGRES_USER=intafaced -e POSTGRES_PASSWORD=intafaced -e POSTGRES_DB="$db" \
  -e FAKETIME="${CLOCK_AHEAD:-+365d}" -e FAKETIME_DONT_FAKE_MONOTONIC=1 -e FAKETIME_DISABLE_SHM=1 \
  --entrypoint sh postgres:16-alpine \
  -c 'apk add --no-cache libfaketime > /dev/null && LD_PRELOAD=/usr/lib/faketime/libfaketimeMT.so.1 exec docker-entrypoint.sh postgres' > /dev/null

for _ in $(seq 60); do
  if docker exec intafaced-ci-postgres-ahead pg_isready -U intafaced -h 127.0.0.1 > /dev/null 2>&1; then break; fi
  sleep 2
done

real=$(date -u +%s)
seen=$(docker exec intafaced-ci-postgres-ahead psql -U intafaced -h 127.0.0.1 -d "$db" -tAc 'SELECT floor(extract(epoch FROM now()))::bigint') || {
  docker logs intafaced-ci-postgres-ahead | tail -n 40
  echo "::error::the year-ahead Postgres never answered"
  exit 1
}
if [ $((seen - real)) -lt $((360 * 86400)) ]; then
  echo "::error::Postgres's clock did not move ahead: now() reads $(date -u -d "@$seen" +%FT%TZ), the real clock $(date -u -d "@$real" +%FT%TZ)"
  exit 1
fi
echo "Postgres runs a year ahead: now() reads $(date -u -d "@$seen" +%FT%TZ) (real $(date -u -d "@$real" +%FT%TZ))"
