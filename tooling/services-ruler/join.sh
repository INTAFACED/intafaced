#!/bin/bash
# join.sh <checkout> "<heads>" "<edit>": puts changes that wait for their merge on top of what is checked out, for this measurement alone.
set -euo pipefail
cd "$1"
if [ -n "$2" ]; then
  git fetch -q --filter=blob:none --unshallow origin
  git fetch -q --filter=blob:none origin $2
  # Two of them each add a helper at the same place in this file: both stay.
  echo 'services/svc-trade/src/venue/http-user-venue.ts merge=union' >> "$(git rev-parse --git-dir)/info/attributes"
  for head in $2; do
    git -c user.name=ruler -c user.email=ruler@example.invalid merge -q --no-edit -m "join $head" "$head"
    echo "joined $head"
  done
fi
stack=tooling/scripts/local-test-stack.mjs
case "$3" in
  '') ;;
  one-process) # everything but the page in the shared process
    sed -i "s/^const BUSY_PARTS = .*/const BUSY_PARTS = [];/; s/MALLOC_ARENA_MAX || '2'/MALLOC_ARENA_MAX || '1'/" $stack ;;
  one-arena) sed -i "s/MALLOC_ARENA_MAX || '2'/MALLOC_ARENA_MAX || '1'/" $stack ;;
  *) echo "unknown edit $3"; exit 1 ;;
esac
git diff --stat
