#!/usr/bin/env bash
# Starts Node again and again the way the stack's chain seed does, and says how often a package's file came garbled.
set -uo pipefail
end=$((SECONDS + $1)) out=$(mktemp -d)
cat > "$out/one.mjs" <<'J'
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const from = createRequire(process.cwd() + '/package.json');
await import(pathToFileURL(process.env.VIEM).href);
J
VIEM=$(ls -d "$PWD"/node_modules/.pnpm/viem@*/node_modules/viem/_esm/accounts/index.js | head -1); export VIEM; echo "$VIEM"
one() {
  n=0 bad=0
  while [ "$SECONDS" -lt "$end" ]; do
    n=$((n + 1))
    node "$out/one.mjs" > "$out/$1.log" 2>&1 || { bad=$((bad + 1)); echo "BAD $1 after $n"; head -c 1500 "$out/$1.log"; }
  done
  echo "TOTAL $1: $n starts, $bad bad"
}
for w in 1 2 3 4 5 6; do one $w & done
wait
