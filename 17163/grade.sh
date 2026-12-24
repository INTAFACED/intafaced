#!/bin/bash
cp -r /opt/replay/17163/files/. . ; F=0
pnpm turbo run build --output-logs=errors-only --filter=@intafaced/venue-hyperliquid... 2>&1 | tail -15
(cd packages/venue-hyperliquid && pnpm exec vitest run src/shared-reads.test.ts 2>&1 | tail -40; exit ${PIPESTATUS[0]}) || F=1
echo "hidden tests exit $F"; exit $F
