#!/usr/bin/env bash
# Starts the test Postgres on 127.0.0.1:5432 with its clock a year ahead, for the jobs that run the tests a year ahead
# (clock-ahead.sh). A test that writes `now()` in SQL and reads it back against the test's own clock must see the same
# year on both sides: kept on the real clock, the database disagreed with the tests in about 220 tests (run
# 46563186680), none of which would fail on a real date.
#
#   bash tooling/ci/postgres-ahead.sh <database>     (user and password: intafaced, as the jobs' service containers)
#
# datefudge moves the server's clock, not libfaketime: libfaketime hands a signal handler the real time, so Postgres's
# timeout alarm read its deadline as a year off and re-armed, and statement_timeout, lock_timeout and
# idle_in_transaction_session_timeout never fired (a 1 s statement_timeout let a 10 s pg_sleep run out). Under datefudge
# the same statement is cancelled after 1 s. The image is Debian's Postgres 16 (the service containers' Alpine one has
# musl, which datefudge's library is not built for), with the runner's datefudge library mounted in. Its text sorts by
# code point (C.UTF-8), as the Alpine one's does under musl whatever its locale says: under Debian's en_US.utf8,
# 'default' sorted before 'Rig-A' and svc-mining-pool's worker list came back in the other order (run 46567014041). It fails unless the
# server's now() reads at least 360 days after the real clock, and unless a statement_timeout still fires.
set -euo pipefail

db=${1:?usage: postgres-ahead.sh <database>}
lib=${DATEFUDGE_LIB:-/usr/lib/x86_64-linux-gnu/datefudge/datefudge.so}
if [ ! -e "$lib" ]; then
  sudo apt-get install -y --no-install-recommends datefudge > /dev/null 2>&1 ||
    { sudo apt-get update -qq > /dev/null && sudo apt-get install -y --no-install-recommends datefudge > /dev/null; }
fi
[ -e "$lib" ] || { echo "::error::datefudge is not installed at $lib"; exit 1; }

docker run -d --name intafaced-ci-postgres-ahead -p "${PGAHEAD_PUBLISH:-5432:5432}" \
  -v "$(dirname "$lib"):/datefudge:ro" \
  -e POSTGRES_USER=intafaced -e POSTGRES_PASSWORD=intafaced -e POSTGRES_DB="$db" \
  -e POSTGRES_INITDB_ARGS='--locale=C.UTF-8' \
  -e DATEFUDGE="-$((${CLOCK_AHEAD_DAYS:-365} * 86400))" -e LD_PRELOAD=/datefudge/datefudge.so \
  postgres:16-trixie > /dev/null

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
if docker exec intafaced-ci-postgres-ahead psql -U intafaced -h 127.0.0.1 -d "$db" -c "SET statement_timeout = '1s'" \
  -c 'SELECT pg_sleep(3)' > /dev/null 2>&1; then
  echo "::error::the year-ahead Postgres let a 3 s statement past a 1 s statement_timeout: its timeouts do not fire"
  exit 1
fi
echo "Postgres runs a year ahead: now() reads $(date -u -d "@$seen" +%FT%TZ) (real $(date -u -d "@$real" +%FT%TZ)), and its timeouts fire"
