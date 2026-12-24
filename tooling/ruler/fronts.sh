#!/usr/bin/env bash
# RULER (branch only, never merged). Builds the customer front of each ref ("main,instant/one") into ~/ruler-fronts/<n>-<ref>, on this checkout's packages (but its own ledger-client).
set -euo pipefail
cd "$(dirname "$0")/../.."
n=0
refs=${1#mac:}
refs=${refs#linux:}
refs=${refs#services:}
refs=${refs#disk:}
refs=${refs#rest:}
refs=${refs#press:}
refs=${refs#open:}
refs=${refs#trace:}
for ref in ${refs//,/ }; do
  n=$((n + 1))
  sha=$(git rev-parse --verify -q "origin/$ref^{commit}" || git rev-parse --verify "$ref^{commit}")
  git restore --source="$sha" --staged --worktree -- apps/customer packages/ledger-client
  pnpm exec turbo run build --filter=@intafaced/ledger-client --output-logs=errors-only > /dev/null
  bash tooling/ruler/front.sh "$n-$(tr -c 'a-zA-Z0-9\n' - <<<"$ref")" "${2:-}"
  git restore --source=HEAD --staged --worktree -- apps/customer packages/ledger-client
done
