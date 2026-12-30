# writes the lists, then the checks on the file as it then is
mkdir -p "$RUNNER_TEMP/out"; O="$RUNNER_TEMP/out"; F=src/next/laws-source.test.ts; T=apps/customer/$F
rm -rf .faults/keep; cd apps/customer
TOLD=write node_modules/.bin/vitest run $F > $O/write.txt 2>&1; ../../node_modules/.bin/prettier --write $F > $O/pretty.txt 2>&1; cp $F $O/
(cd ../..; node_modules/.bin/oxlint $T > $O/lint.txt 2>&1) &
(for i in 1 2 3; do node_modules/.bin/vitest run $F; done > $O/run.txt 2>&1) &
(node_modules/.bin/tsc --noEmit -p . > $O/tsc.txt 2>&1; echo "tsc $?" >> $O/tsc.txt) &
wait
