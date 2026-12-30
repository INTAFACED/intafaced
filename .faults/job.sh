O="$RUNNER_TEMP/out"; mkdir -p "$O"; cd apps/customer; N='**/laws-source.test.ts'
r() { local s=$(date +%s.%N); node_modules/.bin/vitest run src/next "${@:2}" > "$O/$1.txt" 2>&1; local e=$?; echo "$1 exit $e $(echo "$(date +%s.%N) - $s" | bc) s $(grep -a 'Tests ' "$O/$1.txt")" >> "$O/times.txt"; }
r warm --exclude "$N"; r without1 --exclude "$N"; r with1; r with2; r without2 --exclude "$N"; r without3 --exclude "$N"; r with3; true
