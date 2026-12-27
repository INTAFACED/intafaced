#!/usr/bin/env bash
# This commit's and main's history: commits and folders, without what stood in the files. `history.sh 300` stops after the last 300.
#
# About one new connection to GitHub in 300 carries 0.1 to 0.4 MB a second instead of 10 to 30, and the next one is fast again (measured on
# 1,536 new machines, 27 December 2026). So a fetch below 1 MB a second for five seconds ends and is asked for again at once.
set -euo pipefail
export GIT_HTTP_LOW_SPEED_LIMIT=1000000 GIT_HTTP_LOW_SPEED_TIME=5
far=--unshallow
if [ -n "${1:-}" ]; then far="--depth=$1"; fi
for _ in 1 2 3 4; do
  if git fetch --no-tags --quiet "$far" --filter=blob:none origin "$GITHUB_SHA" +refs/heads/main:refs/remotes/origin/main; then exit 0; fi
  echo "The connection to GitHub was too slow or broke off; asking again."
done
# Four slow ones in a row: then slowly is better than not at all.
GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=15 git fetch --no-tags --quiet "$far" --filter=blob:none origin "$GITHUB_SHA" +refs/heads/main:refs/remotes/origin/main
