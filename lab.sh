if [ "$HOW" = old ]; then cp old-testkit.txt services/svc-identity/src/fixture-truncate.testkit.ts; cp old-bind.txt services/svc-identity/src/kyc/provider-ref-bind.pg.test.ts; fi
if [ "$HOW" = cached ]; then export NODE_COMPILE_CACHE=$RUNNER_TEMP/cc; fi
cd services/svc-identity
for i in 1 2 3; do node_modules/.bin/vitest run > $RUNNER_TEMP/v.log 2>&1; grep -E "Test Files|  Tests |Duration" $RUNNER_TEMP/v.log | sed "s/^/LAB $HOW /"; grep -E "^ FAIL" $RUNNER_TEMP/v.log | sort | uniq | head -40; done
grep -hE "✓ .*test.ts" $RUNNER_TEMP/v.log | awk '{t=$NF; sub("ms","",t); print t"\t"$0}' | sort -n -r | head -25
du -sh $RUNNER_TEMP/cc 2>/dev/null | sed "s/^/LAB cache /"
