#!/usr/bin/env bash
# RULER (branch only, never merged). Builds the customer front of this checkout, as the beta's, into ~/ruler-fronts/<name>. `named` keeps the functions' names, for a profile.
set -euo pipefail
cd "$(dirname "$0")/../../apps/customer"
out="$HOME/ruler-fronts/$1"
mkdir -p "$out"
[ "${2:-}" = named ] && export LOCAL_STACK_FAST_FRONT=1
VITE_CONFIG_NATIVE_IGNORE_WARNING=true nice -n 10 node node_modules/vite/bin/vite.js build --outDir="$out" --emptyOutDir > "$out.log" 2>&1 || { tail -20 "$out.log"; exit 1; }
du -sh "$out"
