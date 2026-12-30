mkdir -p "$RUNNER_TEMP/out"; export REPO="$PWD"; N=200 node --no-warnings .faults/history.mjs > "$RUNNER_TEMP/out/h.txt" 2>&1
