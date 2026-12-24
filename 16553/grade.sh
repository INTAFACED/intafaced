#!/bin/bash
cp -r /opt/replay/16553/files/. . ; F=0
pnpm turbo run build --output-logs=errors-only --filter=@intafaced/svc-trade... 2>&1 | tail -15
(cd services/svc-trade && pnpm exec vitest run src/venue/agent-orders.test.ts 2>&1 | tail -40; exit ${PIPESTATUS[0]}) || F=1
echo "hidden tests exit $F"; exit $F
