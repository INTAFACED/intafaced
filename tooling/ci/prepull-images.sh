#!/usr/bin/env bash
# Starts pulling, in the background, the images the Tests job's later steps `docker run`, so the pull overlaps the
# job's setup. It never decides a result: a step that runs an image still pulls it itself if this pull failed or has
# not finished. The images are the ones the steps run, letter for letter: a name that differs only makes the pull slower.
set -euo pipefail

anvil=(ghcr.io/foundry-rs/foundry:v1.5.1)

log="${RUNNER_TEMP:-/tmp}/prepull-images.log"
nohup bash -c 'for image in "$@"; do docker pull -q "$image" & done; wait' prepull "${anvil[@]}" > "$log" 2>&1 &
echo "pulling in the background: ${anvil[*]}"
