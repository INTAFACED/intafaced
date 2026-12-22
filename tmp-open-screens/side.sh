#!/usr/bin/env bash
# side.sh <a|b> <sides.json>: puts the checked-out base in the state of that side: the base itself, or the base with the
# cuts merged in one after the other, as GitHub would merge them. The same commits everywhere, so every machine agrees.
set -euo pipefail
side=$1 file=$2
export GIT_AUTHOR_NAME=open-screens GIT_AUTHOR_EMAIL=open-screens@local-test.invalid GIT_AUTHOR_DATE='2026-12-23T00:00:00Z'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL GIT_COMMITTER_DATE=$GIT_AUTHOR_DATE
jq -c ".$side.cuts // [] | .[]" "$file" | while read -r cut; do
  head=$(jq -r .head <<<"$cut") base=$(jq -r .base <<<"$cut")
  git fetch -q --depth=1 --filter=blob:none origin "$head" "$base"
  tree=$(git merge-tree --write-tree --merge-base="$base" HEAD "$head") || { echo "::error::$head does not merge cleanly here"; exit 1; }
  git checkout -q --detach "$(git commit-tree "$tree" -p HEAD -m "with $head")"
done
echo "side $side is $(git rev-parse HEAD), tree $(git rev-parse 'HEAD^{tree}')"
