export NO_COLOR=1
cd services/svc-identity
for i in 1 2; do node_modules/.bin/vitest run > $RUNNER_TEMP/v.log 2>&1; grep -E "Test Files|  Tests |Duration" $RUNNER_TEMP/v.log | sed "s/^/LAB $HOW /"; grep -E "^ FAIL|Error" $RUNNER_TEMP/v.log | sort | uniq | head -40; grep -hE "test.ts" $RUNNER_TEMP/v.log | sed "s/^/ROW /"; done
node_modules/.bin/tsc -p tsconfig.test.json --noEmit | head -20 | sed "s/^/LAB types /"
