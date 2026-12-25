#!/usr/bin/env bash
# Scratch-only argument checks. No container or duplicate build needed.
set -euo pipefail
dir="$RUNNER_TEMP/compose-rust"
mkdir -p "$dir" "$RUNNER_TEMP/mock"
cat > "$RUNNER_TEMP/mock/docker" <<'MOCK'
#!/bin/bash
echo "$*" >> "$RUNNER_TEMP/calls"
case "$1" in
  load) exit 1 ;;
  buildx) exit 0 ;;
  *) exit 2 ;;
esac
MOCK
chmod +x "$RUNNER_TEMP/mock/docker"
export PATH="$RUNNER_TEMP/mock:$PATH"
export GITHUB_OUTPUT="$RUNNER_TEMP/outputs"
key_of() {
  bash tooling/ci/journey-shard.sh images
  tail -1 "$GITHUB_OUTPUT"
}
base=$(key_of)
for path in .dockerignore Cargo.lock Cargo.toml rust-toolchain.toml crates/svc-bank/Dockerfile crates/svc-ledger/Dockerfile; do
  git update-index --chmod=+x "$path"
  test "$(key_of)" != "$base"
  git update-index --chmod=-x "$path"
  test "$(key_of)" = "$base"
  echo "mode matters for $path"
done
printf x >> crates/svc-ledger/Dockerfile
git add crates/svc-ledger/Dockerfile
test "$(key_of)" != "$base"
echo 'content matters'
for mode in partial bad-checksum unreadable; do
  printf 'invalid' > "$dir/images.tar"
  printf 'bad' > "$dir/digest"
  export CACHE_HIT=true
  if [ "$mode" = partial ]; then export CACHE_HIT=false; fi
  if [ "$mode" = unreadable ]; then (cd "$dir"; sha256sum images.tar > digest); fi
  : > "$RUNNER_TEMP/calls"
  bash tooling/ci/journey-shard.sh rust-images
  for n in {1..30}; do
    if [ "$(grep -c 'crates/svc-' "$RUNNER_TEMP/calls")" -ge 2 ]; then break; fi
    sleep 0.1
  done
  grep -Fx 'buildx build --output type=cacheonly --file crates/svc-bank/Dockerfile .' "$RUNNER_TEMP/calls"
  grep -Fx 'buildx build --output type=cacheonly --file crates/svc-ledger/Dockerfile .' "$RUNNER_TEMP/calls"
  if [ "$mode" = unreadable ]; then grep -Fx 'load -i images.tar' "$RUNNER_TEMP/calls"
  else ! grep -q '^load ' "$RUNNER_TEMP/calls" || exit 1; fi
  echo "$mode used normal cold arguments"
done
export JOURNEY_REPORT="$RUNNER_TEMP/failed.json"
echo '{"errors":[],"stats":{"expected":1,"unexpected":1,"flaky":0,"skipped":0}}' > "$JOURNEY_REPORT"
if bash tooling/ci/journey-shard.sh save-images; then exit 1; fi
if grep -q '^save ' "$RUNNER_TEMP/calls"; then exit 1; fi
echo 'No docker save after a failed walk'
