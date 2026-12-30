O="$RUNNER_TEMP/out"; mkdir -p "$O"; F=src/next/laws-source.test.ts; cd apps/customer
node_modules/.bin/vitest run $F > "$O/first.txt" 2>&1
TOLD=write node_modules/.bin/vitest run $F > "$O/write.txt" 2>&1; ../../node_modules/.bin/prettier --write $F >> "$O/write.txt" 2>&1; cp $F "$O/"; git diff -- $F > "$O/lists.diff"
for i in 1 2 3; do node_modules/.bin/vitest run $F > "$O/again$i.txt" 2>&1; done; true
