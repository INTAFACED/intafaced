#!/bin/bash
cp -r /opt/replay/16509/files/. . ; F=0
pnpm turbo run build --output-logs=errors-only --filter=@intafaced/svc-identity... 2>&1 | tail -15
(cd services/svc-identity && pnpm exec vitest run src/auth/session-restore.pg.test.ts 2>&1 | tail -40; exit ${PIPESTATUS[0]}) || F=1
echo "hidden tests exit $F"; exit $F
