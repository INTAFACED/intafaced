O="$RUNNER_TEMP/out"; mkdir -p "$O"; F=src/next/laws-source.test.ts; R="$PWD"; cd apps/customer
TOLD=write node_modules/.bin/vitest run $F > "$O/write.txt" 2>&1; ../../node_modules/.bin/prettier --write $F >> "$O/write.txt" 2>&1; cp $F "$O/"
for i in 1 2 3; do node_modules/.bin/vitest run $F > "$O/again$i.txt" 2>&1; done
../../node_modules/.bin/oxlint $F > "$O/lint.txt" 2>&1; ../../node_modules/.bin/tsc --noEmit -p . > "$O/tsc.txt" 2>&1; echo "tsc $?" >> "$O/tsc.txt"
cd "$R"; export REPO="$R"; node --no-warnings .faults/history2.mjs > "$O/history.txt" 2>&1
for s in columns desk glass live phone; do for k in figure state; do SEED=${SEED:-7070} PER=90 STRATUM="$s $k" node .faults/sites.mjs "$R" "$RUNNER_TEMP/s.json"; echo "$s $k $(node --no-warnings .faults/lab.mjs "$RUNNER_TEMP/s.json" "$O/lab $s $k.json")"; done; done > "$O/lab.txt" 2>&1; true
