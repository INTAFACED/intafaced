#!/usr/bin/env bash
# Starts pulling the anvil image in the background, so the pull overlaps the Tests job's setup. It never decides a
# result: a step that runs the image still pulls it itself if this pull failed or has not finished.
set -euo pipefail

nohup docker pull -q ghcr.io/foundry-rs/foundry:v1.5.1 > "${RUNNER_TEMP:-/tmp}/prepull-images.log" 2>&1 &
