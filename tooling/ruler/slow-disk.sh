#!/usr/bin/env bash
# RULER (branch only, never merged). The beta shares its disk with everybody's work, and a write there takes 100 to 1,000 ms. Here every commit of the stack's
# own database takes that long, so an answer that waits for one shows: slow-disk.sh <ms>
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo 'only on a runner' >&2; exit 1; }
data="$LOCAL_STACK_STATE/data/postgres"
{ echo "fsync = on"; echo "synchronous_commit = on"; echo "commit_siblings = 0"; echo "commit_delay = $(($1 * 1000))"; } >> "$data/postgresql.auto.conf"
kill -HUP "$(head -1 "$data/postmaster.pid")"
sleep 1
# more than 100 ms is refused by Postgres, and then nothing is slower
[ "$1" -le 100 ]
tail -5 "$LOCAL_STACK_STATE"/logs/postgres*.log 2>/dev/null || true
echo "every commit takes $1 ms more"
