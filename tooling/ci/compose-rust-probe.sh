#!/usr/bin/env bash
# Disposable, GitHub-hosted only. Nothing from the application or its state is saved.
set -euo pipefail
cd "${GITHUB_WORKSPACE:?}"
test "$GITHUB_REF" = refs/heads/t3/prove-rust-image-reuse-in-fresh-compose
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
dir=$RUNNER_TEMP/rust-probe
mkdir -p "$dir"
inputs() {
  {
    printf '%s\n' "$GITHUB_REPOSITORY" "$GITHUB_REF" "$GITHUB_SHA" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$RUNNER_OS" "$RUNNER_ARCH"
    git ls-files -s -z -- .dockerignore Cargo.toml Cargo.lock rust-toolchain.toml crates
  } | sha256sum | cut -d' ' -f1
}

case "$1" in
  produce)
    docker buildx ls
    docker info --format '{{.Driver}} {{json .DriverStatus}}'
    tags=()
    for svc in bank ledger; do
      tag="localhost:1/probe-$svc:$GITHUB_SHA"
      tags+=("$tag")
      docker buildx build --progress=plain --cache-to=type=inline --load -t "$tag" -f "crates/svc-$svc/Dockerfile" .
    done
    docker save "${tags[@]}" | zstd -T2 -3 -o "$dir/images.tar.zst"
    echo "Bytes: $(stat -c%s "$dir/images.tar.zst")"
    echo "inputs=$(inputs)" >> "$GITHUB_OUTPUT"
    echo "digest=$(sha256sum "$dir/images.tar.zst" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
    ;;
  start)
    # Start the ordinary Node build immediately. There is no Node cache in the artifact.
    nohup bash "$0" image node > "$RUNNER_TEMP/node-build.log" 2>&1 </dev/null &
    ;;
  restore)
    docker info --format '{{.Driver}} {{json .DriverStatus}}'
    args=()
    if [[ "$RESTORE" == success && "$INPUTS" == "$(inputs)" && "$DIGEST" =~ ^[0-9a-f]{64}$ ]] &&
       echo "$DIGEST  $dir/images.tar.zst" | sha256sum -c - &&
       zstd -dc "$dir/images.tar.zst" | docker load; then
      args=(inline)
    else
      echo "::warning::No verified artifact, warming both images cold"
    fi
    for svc in bank ledger; do
      nohup bash "$0" image "$svc" "${args[@]}" > "$RUNNER_TEMP/$svc-build.log" 2>&1 </dev/null &
    done
    ;;
  image)
    service=$2
    from=()
    file=Dockerfile
    if [[ "$service" != node ]]; then
      file="crates/svc-$service/Dockerfile"
      if [[ "${3:-}" == inline ]]; then
        from=(--cache-from "localhost:1/probe-$service:$GITHUB_SHA")
      fi
    fi
    rc=0
    docker buildx build --progress=plain --output type=cacheonly "${from[@]}" -f "$file" . || rc=$?
    echo "BUILD $service seconds=$SECONDS exit=$rc"
    echo "$rc" > "$RUNNER_TEMP/$service-build.status"
    exit "$rc"
    ;;
  evidence)
    failed=0
    for svc in node bank ledger; do
      echo "=== $svc ==="
      grep -E '^BUILD |^#[0-9]+ (\[|CACHED|DONE|ERROR|importing cache|exporting)' "$RUNNER_TEMP/$svc-build.log" || true
      if [[ "$(cat "$RUNNER_TEMP/$svc-build.status")" != 0 ]]; then failed=1; fi
    done
    grep -E '^STAGE [a-z-]+ [0-9.]+s$' "$RUNNER_TEMP/stages.log" || true
    # Where supported, read Compose's own BuildKit records as well as the warm-ups.
    docker buildx history ls --format '{{.Ref}}' > "$RUNNER_TEMP/refs" || true
    while read -r ref; do
      docker buildx history logs --progress=plain "$ref" 2>&1 |
        grep -E '^#[0-9]+ (\[.*(cargo build --release --locked|COPY --from=build /svc-(bank|ledger))|CACHED$)' || true
    done < "$RUNNER_TEMP/refs"
    exit "$failed"
    ;;
esac
