#!/usr/bin/env bash
# RULER (branch only, never merged). Builds the customer front of each ref ("main,instant/one") into ~/ruler-fronts/<n>-<ref>, on this checkout's packages.
set -euo pipefail
cd "$(dirname "$0")/../.."
n=0
for ref in ${1//,/ }; do
  n=$((n + 1))
  sha=$(git rev-parse --verify -q "origin/$ref^{commit}" || git rev-parse --verify "$ref^{commit}")
  git checkout -q "$sha" -- apps/customer
  bash tooling/ruler/front.sh "$n-$(tr -c 'a-zA-Z0-9\n' - <<<"$ref")" "${2:-}"
  git checkout -q HEAD -- apps/customer
done
