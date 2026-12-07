#!/usr/bin/env bash
# Starts pulling, in the background, the Docker images a test job's later steps `docker run`, so the pull overlaps
# checkout's tail, pnpm and node setup instead of following them (#14586, lever 3). Measured on run 47882513692: the
# year-ahead jobs waited 17 s on postgres:16-trixie and 8 s on the foundry image, the Tests jobs 8 s on foundry.
#
#   bash tooling/ci/prepull-images.sh                    the anvil image (Tests)
#   bash tooling/ci/prepull-images.sh --ahead            the anvil and year-ahead Postgres images (Tests a year ahead)
#   bash tooling/ci/prepull-images.sh --postgres-ahead   the year-ahead Postgres image alone (Rust a year ahead)
#
# It never decides a result: the step returns at once, the pull's output goes to $RUNNER_TEMP/prepull-images.log, and
# a step that runs an image still pulls it itself if this pull failed or has not finished (Docker shares a pull in
# flight). The images are the ones the steps run, letter for letter (prepull-images.test.mjs).
set -euo pipefail

anvil=(ghcr.io/foundry-rs/foundry:v1.5.1)
ahead=(postgres:16-trixie)
case "${1:-}" in
  '') images=("${anvil[@]}") ;;
  --ahead) images=("${anvil[@]}" "${ahead[@]}") ;;
  --postgres-ahead) images=("${ahead[@]}") ;;
  *) echo "prepull-images.sh: unknown option '$1' (none, --ahead or --postgres-ahead)" >&2; exit 2 ;;
esac

log="${RUNNER_TEMP:-/tmp}/prepull-images.log"
nohup bash -c 'for image in "$@"; do docker pull -q "$image" & done; wait' prepull "${images[@]}" > "$log" 2>&1 &
echo "pulling in the background: ${images[*]}"
