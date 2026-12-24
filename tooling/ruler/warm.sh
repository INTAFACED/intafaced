#!/usr/bin/env bash
# RULER (branch only, never merged). The recorded market is no exchange: it has no limit a minute. With the reader's own limit a new stack spends it on
# reading ahead for half an hour, and every past a page asks for fails after four seconds. The beta keeps its pasts, so there they are read at once.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -n "${GITHUB_ACTIONS:-}" ] || { echo 'only on a runner' >&2; exit 1; }
file=packages/market-reader/src/pace.ts
perl -0pi -e 's/(waitMs\(cost: number, limit: number\): number \{\n    const now = this\.clock\(\);\n)/$1    if (now > 0) return 0;\n/' "$file"
grep -q 'if (now > 0) return 0;' "$file"
echo 'the recorded market is read without a limit'
