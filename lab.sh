cd services/svc-identity
export LAB_OUT=$RUNNER_TEMP/lab.txt
: > "$LAB_OUT"
for i in 1 2 3; do node_modules/.bin/vitest run $HOW > $RUNNER_TEMP/v.log 2>&1; grep -E "Test Files|  Tests |Duration" $RUNNER_TEMP/v.log | sed "s/^/LAB $HOW /"; grep -E "^ FAIL" $RUNNER_TEMP/v.log | sort | uniq | head -40; done
grep -hE "✓ .*test.ts" $RUNNER_TEMP/v.log | awk '{t=$NF; sub("ms","",t); print t"\t"$0}' | sort -n -r | head -25
