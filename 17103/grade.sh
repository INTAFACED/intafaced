#!/bin/bash
cp -r /opt/replay/17103/files/. . ; F=0
pnpm turbo run build --output-logs=errors-only --filter=@intafaced/customer^... 2>&1 | tail -15
(cd apps/customer && pnpm exec vitest run src/features/session/session-restore.test.ts 2>&1 | tail -40; exit ${PIPESTATUS[0]}) || F=1
echo "hidden tests exit $F"; exit $F
