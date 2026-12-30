mkdir -p "$RUNNER_TEMP/out"; export REPO="$PWD"; node --no-warnings .faults/probe.mjs > "$RUNNER_TEMP/out/probe.txt" 2>&1
