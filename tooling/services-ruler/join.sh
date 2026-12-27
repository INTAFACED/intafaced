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
  settings) # what a trial sets reaches every process
    sed -i "s/^    MALLOC_ARENA_MAX: .*/&\n    ...JSON.parse(process.env.RULER_ENV ?? '{}'),/" $stack
    sed -i 's/mergeV8NodeOptions(process.env.NODE_OPTIONS,/mergeV8NodeOptions(baseEnv().NODE_OPTIONS,/' $stack
    grep -q RULER_ENV $stack && grep -q 'baseEnv().NODE_OPTIONS' $stack ;;
  small-text) # the one file of each server without its spaces
    sed -i "s/^      format: 'esm',/&\n      minifyWhitespace: true,\n      minifySyntax: true,/" tooling/scripts/one-file.mjs
    grep -q minifySyntax tooling/scripts/one-file.mjs ;;
  small-names) # and with short names, functions keeping theirs
    sed -i "s/^      format: 'esm',/&\n      minify: true,\n      keepNames: true,/" tooling/scripts/one-file.mjs
    grep -q keepNames tooling/scripts/one-file.mjs ;;
  gives-back) # one pool for every thread, and what is freed goes back to the system soon
    sed -i "s/^    MALLOC_ARENA_MAX: .*/    MALLOC_ARENA_MAX: '1',\n    MALLOC_MMAP_THRESHOLD_: '65536',\n    MALLOC_TRIM_THRESHOLD_: '65536',\n    MALLOC_TOP_PAD_: '0',/" $stack
    grep -q MALLOC_TOP_PAD_ $stack ;;
  one-arena) sed -i "s/MALLOC_ARENA_MAX || '2'/MALLOC_ARENA_MAX || '1'/" $stack ;;
  *) echo "unknown edit $3"; exit 1 ;;
esac
git diff --stat
