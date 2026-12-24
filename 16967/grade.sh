#!/bin/bash
cp -r /opt/replay/16967/files/. . ; F=0
pnpm turbo run build --output-logs=errors-only --filter=@intafaced/svc-notify... --filter=@intafaced/svc-trade... 2>&1 | tail -15
(cd services/svc-notify && pnpm exec vitest run src/venue-deposit-notify.test.ts 2>&1 | tail -30; exit ${PIPESTATUS[0]}) || F=1
(cd services/svc-trade && pnpm exec vitest run src/venue/venue-statements.test.ts 2>&1 | tail -30; exit ${PIPESTATUS[0]}) || F=1
echo "hidden tests exit $F"; exit $F
