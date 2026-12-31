set -uo pipefail
D="$RUNNER_TEMP/days"; mkdir -p "$D"
cd packages/money-judge
node dist/play.js --from $((MACHINE*1000)) --days 40 --at-once 4 --out "$D" 2>&1 | tee -a "$D/said.txt"
node dist/plants.js --part $MACHINE/8 --days 40 --out "$D/plants" 2>&1 | tee -a "$D/said.txt"
true
