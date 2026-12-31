set -uo pipefail
D="$RUNNER_TEMP/days"; mkdir -p "$D"
cd packages/money-judge
P="node dist/play.js --at-once 5 --out"
S="$MACHINE"; W=wallet-promises; B=wallet-promises,people-pay
say() { tee -a "$D/said.txt"; }
case $MACHINE in
1) for s in 1510 3505 3512 3581; do $P "$D" --part $W --from $s --days 1 2>&1 | say; done; $P "$D" --part $W --from 10500 --days 90 2>&1 | say;;
2) for s in 4502 4551 6537 6548 7534; do $P "$D" --part $B --from $s --days 1 2>&1 | say; done; $P "$D" --part $B --from 12500 --days 60 2>&1 | say;;
3|4|5|6) $P "$D" --part $B --from $((S*1000+10500)) --days 70 2>&1 | say;;
7|8) timeout 1400 node dist/plants.js --of people-pay --part $((S-6))/2 --days 150 --out "$D/plants" 2>&1 | say;;
9|10|11|12) timeout 1400 node dist/plants.js --of wallet-promises --part $((S-8))/4 --days 150 --out "$D/plants" 2>&1 | say;;
esac
true
