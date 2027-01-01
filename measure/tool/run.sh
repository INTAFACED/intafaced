#!/usr/bin/env bash
# Holds every amount the app shows for about a thousand real Hyperliquid accounts to the exchange's own public answers (#5647).
#   run.sh                             a new run: about three hours of slow reading, then the comparison with main
#   run.sh compare <run> [<commit>]    only the comparison, for example of a branch, on accounts that were saved before: a minute or two
#                                      (a figure that was read a second apart is asked again live)
# Reads public data only and sends nothing. What it saves holds people's addresses, so it stays in ~/.cache/intafaced-real-accounts,
# readable to you alone; it prints counts. It spends at most 350 of the 1,200 a minute that one internet address may, because the beta
# shares ours. APP: a checkout of intafaced with its dependencies installed. It ends with a RESULT line and fails unless that is clean.
set -euo pipefail
umask 077
tool=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
app=${APP:-$HOME/code/intafaced}
runs=$HOME/.cache/intafaced-real-accounts

compare() {
  local run sha out i pids=()
  run=$(cd "$1" && pwd)
  sha=$(git -C "$app" rev-parse --short=10 "${2:-origin/main}^{commit}")
  out=$run/compared-$sha
  rm -rf "$out" && mkdir -p "$out/code"
  # The app's own code of that commit, beside the dependencies of the checkout.
  git -C "$app" archive "$sha" apps/customer/src apps/customer/package.json apps/customer/tsconfig.json packages services/svc-trade | tar -x -C "$out/code"
  (cd "$app" && for d in . apps/customer services/svc-trade packages/*; do
    [[ -d $out/code/$d && -d $d/node_modules ]] && ln -s "$app/$d/node_modules" "$out/code/$d/node_modules"
  done; true)
  for i in "$tool"/{compare,aside-and-past,independent-oracle,replay-independent}.*ts "$tool"/{compare,aside-and-past,independent-oracle,replay-independent}.mjs; do
    [[ -f $i ]] && sed "s#@APP@#$out/code#g" "$i" > "$out/$(basename "$i")"
  done
  local main
  main=$(echo "$out"/compare.*)
  node "$tool/tsconfig.mjs" "$out"
  for ((i = 0; i < ${PARTS:-4}; i++)); do
    RUN_DIR=$run AUDIT_PART=$i/${PARTS:-4} nice -n 19 "$app/node_modules/.bin/tsx" --tsconfig "$out/tsconfig.json" "$main" > "$out/part-$i.log" 2>&1 &
    pids+=($!)
  done
  for i in "${pids[@]}"; do wait "$i" || echo "a part stopped early, see $out"; done
  # What was read a second apart is asked again, both figures at one moment: about a second for each, over one line and without a request.
  RUN_DIR=$run AGAIN=1 nice -n 19 "$app/node_modules/.bin/tsx" --tsconfig "$out/tsconfig.json" "$main" > "$out/again.log" 2>&1 || echo "the second look didn't end, see $out"
  python3 -I "$tool/sum.py" "$out" "$run"
}

if [[ ${1:-} == compare ]]; then
  [[ -n ${3:-} ]] || git -C "$app" fetch -q origin main
  compare "${2:?which run}" "${3:-}"
  exit
fi
git -C "$app" fetch -q origin main
before=$(find "$runs" -mindepth 2 -maxdepth 2 -name accounts -path '*/run-*' 2> /dev/null | sort | tail -1)
run=$runs/run-$(date +%Y%m%d-%H%M)
mkdir -p "$run/meta" "$run/accounts"
node "$tool/markets.mjs" "$run"
# Whole histories are read beside the first pass, each up to the moment its account was saved, and end by themselves.
nice -n 15 node "$tool/deepen.mjs" "$run" "${MINUTES:-150}" > "$run/deep.log" 2>&1 &
nice -n 15 node "$tool/collect.mjs" "$run" ${before:+"$before"}
touch "$run/collected"
wait
node "$tool/coin-days.mjs" "$run"
compare "$run" origin/main
