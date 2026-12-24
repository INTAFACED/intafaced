#!/usr/bin/env bash
# RULER (branch only, never merged). "services:<ref>" measures that version's own services, packages and front. On a runner only: it commits there.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -n "${GITHUB_ACTIONS:-}" ] || { echo 'only on a runner' >&2; exit 1; }
ref=${1#services:}
ref=${ref#disk:}
sha=$(git rev-parse --verify -q "origin/$ref^{commit}" || git rev-parse --verify "$ref^{commit}")
git restore --source="$sha" --staged --worktree -- apps/customer packages services pnpm-lock.yaml
git diff --cached --quiet || git -c user.name=ruler -c user.email=ruler@test.invalid commit -q --no-verify -m "ruler: the services of $ref"
echo "services of $ref at $(git rev-parse --short "$sha")"
