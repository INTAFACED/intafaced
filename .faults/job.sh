mkdir -p "$RUNNER_TEMP/out"; export REPO="$PWD"; node --no-warnings .faults/lab.mjs .faults/first.json "$RUNNER_TEMP/out/first.json" > "$RUNNER_TEMP/out/said.txt" 2>&1
