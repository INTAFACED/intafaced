O="$RUNNER_TEMP/out"; mkdir -p "$O"; F=src/next/laws-source.test.ts; cd apps/customer
TOLD=write node_modules/.bin/vitest run $F > "$O/write.txt" 2>&1; ../../node_modules/.bin/prettier --write $F >> "$O/write.txt" 2>&1; cp $F "$O/"
for i in 1 2 3; do node_modules/.bin/vitest run $F > "$O/again$i.txt" 2>&1; done; ../../node_modules/.bin/oxlint $F > "$O/lint.txt" 2>&1; ../../node_modules/.bin/tsc --noEmit -p . > "$O/tsc.txt" 2>&1; echo "tsc $?" >> "$O/tsc.txt"
