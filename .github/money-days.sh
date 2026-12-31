set -uo pipefail
D="$RUNNER_TEMP/days"; mkdir -p "$D"
cd packages/money-judge
P="node dist/play.js --at-once 5 --out"
S="$MACHINE"; W=wallet-promises; B=wallet-promises,people-pay
say() { tee -a "$D/said.txt"; }
case $MACHINE in
1) for s in 1014 1036 2043 3008 3020 3021 3039 3041; do $P "$D" --part $W --from $s --days 1 2>&1 | say; done; $P "$D" --part $W --from 1500 --days 40 2>&1 | say;;
2) for s in 4009 4014 4025 5012 5018 6003 6030 6035; do $P "$D" --part $B --from $s --days 1 2>&1 | say; done; $P "$D" --part $B --from 2500 --days 25 2>&1 | say;;
3) $P "$D" --part $W --from 3500 --days 90 2>&1 | say;;
4|5|6|7|8) $P "$D" --part $B --from $((S*1000+500)) --days 60 2>&1 | say;;
9|10) node dist/plants.js --of people-pay --part $((S-8))/2 --days 40 --out "$D/plants" 2>&1 | say;;
11|12) node dist/plants.js --of wallet-promises --part $((S-10))/2 --days 40 --out "$D/plants" 2>&1 | say;;
esac
true
