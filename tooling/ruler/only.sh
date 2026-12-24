#!/usr/bin/env bash
# RULER (branch only, never merged). Only one of the three numbers, version beside version, there and back again: only.sh press|open <screen> <screen> <device>
set -euo pipefail
cd "$(dirname "$0")/../.."
what=$1 first=$2 second=$3 device=$4
fronts=("$HOME"/ruler-fronts/*/)
back=()
for front in "${fronts[@]}"; do back=("$front" ${back[@]+"${back[@]}"}); done
turns="1 2 3 4"
[ "$what" != trace ] || turns=''
for turn in $turns; do
  if [ $((turn % 2)) = 1 ]; then now=("${fronts[@]}"); else now=("${back[@]}"); fi
  for front in "${now[@]}"; do
    name=$(basename "$front")
    node tooling/scripts/local-test-stack.mjs customer-dist "${front%/}" > /dev/null
    echo "== $name, turn $turn"
    if [ "$what" = open ]; then
      node tooling/ruler/full-account.mjs measure --only "$first/$device,$second/$device" --times 1 --rest 1 --open 7 \
        --out "ruler-out/$name-$first-$device-$turn.json" --pictures "ruler-out/$name" | tee -a "ruler-out/$name.txt"
    else
      # the last turn leaves a profile of every press
      kept=()
      if [ "$turn" = 4 ]; then kept=(--profiles "ruler-out/presses-$name"); fi
      node tooling/ruler/full-account.mjs press --only "$first/$device,$second/$device" --most 12 ${kept[@]+"${kept[@]}"} \
        --out "ruler-out/$name-$first-$device-press-$turn.json" | tee -a "ruler-out/$name-press.txt"
    fi
  done
done
# what the browser itself does while a screen opens, of the oldest and the newest version
if [ "$what" != press ]; then
  for front in "${fronts[0]}" "${fronts[${#fronts[@]} - 1]}"; do
    node tooling/scripts/local-test-stack.mjs customer-dist "${front%/}" > /dev/null
    node tooling/ruler/full-account.mjs openings "$first/$device,$second/$device" --out "ruler-out/openings-$(basename "$front")" > /dev/null || true
  done
fi
