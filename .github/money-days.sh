set -uo pipefail
D="$RUNNER_TEMP/days"; mkdir -p "$D"
cd packages/money-judge
P="node dist/play.js --at-once 5 --out"
S="$MACHINE"
case $MACHINE in
1|2|3) $P "$D" --part wallet-promises --from $((S*1000)) --days 45 2>&1 | tee -a "$D/said.txt";;
4|5|6) $P "$D" --part wallet-promises,people-pay --from $((S*1000)) --days 40 2>&1 | tee -a "$D/said.txt";;
*) node dist/plants.js --of wallet-promises --fits 2>&1 | tee -a "$D/fits.txt" | tail -3; node dist/plants.js --of wallet-promises --part $((S-6))/6 --days 40 --out "$D/plants" 2>&1 | tee -a "$D/said.txt";;
esac
true
