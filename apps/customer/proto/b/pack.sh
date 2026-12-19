#!/bin/bash
# Builds direction B to run offline on a Mac: ./pack.sh <folder>/app puts the site in app and Start.command beside it.
set -euo pipefail
out="${1:?give the folder to build into}"
here="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$here"
rm -rf "$out/site" "$out/recording" "$out/serve.mjs" "$out"/*.sql
mkdir -p "$out/recording"
npx vite build --config proto/b.vite.config.ts --outDir "$out/site" --emptyOutDir
npx vite build --config proto/b/serve.vite.config.ts --outDir "$out"
cp ../../tooling/shots/recording/*.json "$out/recording/"
cp ../../services/svc-support/drizzle/20261213020000_help_topics.sql ../../services/svc-support/drizzle/20261213030000_help_answers_drawn.sql "$out/"
cp proto/b/Start.command "$out/../Start.command"
chmod +x "$out/../Start.command"
echo "built $out"
