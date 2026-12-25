#!/usr/bin/env bash
# The one setup of a Real-app journeys stack, after the runner is ready (.github/actions/journey-runner): the stack, the
# TEST gates and content, then the journeys. Each machine of a Real-app journeys run
# (.github/workflows/real-app-journeys.yml) runs it.
#
# Runs from the checkout's root, with LOCAL_STACK_STATE (and the runner's other paths) set.
#
#   journey-shard.sh stack "<journey files>"     prints `own` when every one brings up a stack of its own (a `// Stack: own`
#                                                line), so none is started beside it, else `shared`
#   journey-shard.sh start [--no-admin]          starts the stack (LOCAL_STACK_TEST_MARKETS); --no-admin skips the founder console
#   journey-shard.sh markets                     opens the TEST markets
#   journey-shard.sh content                     loads the TEST content
#   journey-shard.sh images                      identifies the Rust and Node-deps inputs and starts pulling Compose base images
#   journey-shard.sh rust-images                 starts the two Rust builds, warming Docker before the walk
#   journey-shard.sh node-image                  starts the Node image build (using cached deps when warm) before the walk
#   journey-shard.sh save-images                 packs only the cold Rust builds after a green walk
#   journey-shard.sh save-deps                   packs only the cold Node deps stage after a green walk
#   journey-shard.sh journeys                    runs JOURNEY_FILES in the running app
#   journey-shard.sh shard "<journey files>"     runs them as one machine of the run: a walk that failed is in its report, which
#                                                the run's verdict reads, so only a machine that broke ends red here
set -euo pipefail

case "${1:-}" in
  stack)
    for file in ${2:?journey files}; do
      grep -qx '// Stack: own' "apps/customer/tests/real-app/$file" || { echo shared; exit 0; }
    done
    echo own
    ;;

  start)
    shift
    df -h /
    if [ "${1:-}" = --no-admin ] && [ "$#" -eq 1 ]; then
      node tooling/scripts/local-test-stack.mjs start --no-admin
    elif [ "$#" -eq 0 ]; then
      node tooling/scripts/local-test-stack.mjs start
    else
      echo "usage: journey-shard.sh start [--no-admin]" >&2
      exit 2
    fi
    ;;

  # A fresh stack opens its TEST markets after the TEST gates enrolled the founders and published the terms
  # (docs/LOCAL-TEST-STACK.md, "A fresh stack"); the walks trade at the TEST venue. `apply` already verifies the founders.
  markets)
    node tooling/scripts/local-test-gates.mjs apply
    ;;

  # Labelled TEST content hook (Home content is seeded via `home`), after the gates
  # published the limits they need (docs/LOCAL-TEST-STACK.md, "Local test content"). Production stays blank.
  content)
    LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
    ;;

  # The walk that brings up a compose stack builds these itself (J-home-ia-11 #1, `up --build`), from this same checkout. Docker
  # joins a build that is still running and takes the layers of one that ended, so what starts here is minutes less to wait
  # there, and the walk still fails when an image does not build. One not named here is only built later.
  images)
    # Pre-pull the third-party base images the tester compose stack needs, in parallel with setup.
    for img in $(sed -nE 's/^[[:space:]]+image:[[:space:]]*([^[:space:]#]+).*/\1/p' docker-compose.yml | grep -E '^(postgres|nats):' | sort -u) \
      $(sed -nE 's/^[[:space:]]+foundry:[[:space:]]*docker-image:\/\/([^[:space:]#]+).*/\1/p' docker-compose.tester.yml | sort -u); do
      nohup docker pull "$img" > "${RUNNER_TEMP:?}/image-pull-$(tr '/:@' '---' <<<"$img").log" 2>&1 &
    done
    # Both Rust Dockerfiles live under crates; Node deps depend only on Dockerfile, .dockerignore, lockfile, patches and package manifests.
    id=$(git ls-files -s -z -- .dockerignore 'Cargo.*' rust-toolchain.toml crates | sha256sum | cut -d' ' -f1)
    deps_id=$(git ls-files -s -z -- Dockerfile .dockerignore package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc patches 'apps/*/package.json' 'packages/*/package.json' 'services/*/package.json' | sha256sum | cut -d' ' -f1)
    {
      echo "key=compose-rust-v1-$RUNNER_OS-$RUNNER_ARCH-$id"
      echo "deps_key=compose-node-deps-trial-v1-$RUNNER_OS-$RUNNER_ARCH-$deps_id"
    } >> "$GITHUB_OUTPUT"
    ;;

  node-image)
    # The loopback tag is a local BuildKit input for the deps stage only. Compose still builds and names its own images.
    dir=${RUNNER_TEMP:?}/compose-node-deps
    nohup bash -euo pipefail -c '
      dir=$1 cache_hit=$2 save_images=$3
      tag=localhost:1/compose-node-deps
      warm=false
      if [ "$cache_hit" = true ]; then
        if (cd "$dir" && sha256sum images.tar | cmp - digest && docker load -i images.tar) &&
          docker image inspect "$tag" >/dev/null; then
          warm=true
        else
          echo "::warning::Unreadable Node deps image cache, building cold"
        fi
      fi
      if [ "$warm" = true ]; then
        docker buildx build --cache-from "$tag" --output type=cacheonly --file Dockerfile .
      elif [ "$save_images" = true ]; then
        docker buildx build --target deps --cache-to type=inline --load --tag "$tag" --file Dockerfile .
        docker buildx build --cache-from "$tag" --output type=cacheonly --file Dockerfile .
      else
        docker buildx build --output type=cacheonly --file Dockerfile .
      fi
    ' _ "$dir" "${CACHE_HIT:-}" "${SAVE_IMAGES:-}" > "${RUNNER_TEMP:?}/image-Dockerfile.log" 2>&1 &
    ;;

  rust-images)
    # The loopback tags are local BuildKit inputs only. Compose still builds and names its own images.
    dir=${RUNNER_TEMP:?}/compose-rust
    nohup bash -euo pipefail -c '
      dir=$1 cache_hit=$2 save_images=$3 temp=$4
      warm=false
      if [ "$cache_hit" = true ]; then
        if (cd "$dir" && sha256sum images.tar | cmp - digest && docker load -i images.tar) &&
          docker image inspect localhost:1/compose-bank localhost:1/compose-ledger >/dev/null; then
          warm=true
        else
          echo "::warning::Unreadable Rust image cache, building cold"
        fi
      fi
      for service in bank ledger; do
        tag=localhost:1/compose-$service
        args=(--output type=cacheonly)
        if [ "$warm" = true ]; then
          args+=(--cache-from "$tag")
        elif [ "$save_images" = true ]; then
          args=(--cache-to type=inline --load --tag "$tag")
        fi
        docker buildx build "${args[@]}" --file "crates/svc-$service/Dockerfile" . > "$temp/image-$service.log" 2>&1 &
      done
      wait
    ' _ "$dir" "${CACHE_HIT:-}" "${SAVE_IMAGES:-}" "${RUNNER_TEMP:?}" > "${RUNNER_TEMP:?}/image-rust-load.log" 2>&1 &
    ;;

  save-images)
    # A failed walk can leave the shard step green for the verdict below. Never publish that run's cache.
    jq -e '(.errors | length) == 0 and (.stats | .expected > 0 and .unexpected == 0 and .flaky == 0 and .skipped == 0)' "$JOURNEY_REPORT" >/dev/null
    mkdir -p "$RUNNER_TEMP/compose-rust"
    cd "$RUNNER_TEMP/compose-rust"
    docker save -o images.tar localhost:1/compose-bank localhost:1/compose-ledger
    sha256sum images.tar > digest
    ;;

  save-deps)
    # A failed walk can leave the shard step green for the verdict below. Never publish that run's cache.
    jq -e '(.errors | length) == 0 and (.stats | .expected > 0 and .unexpected == 0 and .flaky == 0 and .skipped == 0)' "$JOURNEY_REPORT" >/dev/null
    docker image inspect localhost:1/compose-node-deps >/dev/null
    mkdir -p "$RUNNER_TEMP/compose-node-deps"
    cd "$RUNNER_TEMP/compose-node-deps"
    docker save -o images.tar localhost:1/compose-node-deps
    sha256sum images.tar > digest
    ;;

  # No traces: they would carry the run's TEST session and password into a public artifact. Pictures stay: every test
  # that opens a page leaves one as it ends, passed or failed (the config's `screenshot: 'on'`, project-state d88).
  journeys)
    shift
    exec node_modules/.bin/playwright test --config apps/customer/tests/real-app/real-app.playwright.config.mjs --trace off "$@"
    ;;

  shard)
    export JOURNEY_FILES=${2:?journey files}
    tr ' ' '\n' <<<"$JOURNEY_FILES"
    code=0
    bash "$0" journeys || code=$?
    if jq -e '[.errors[]?.message // ""] | any(test("Timed out waiting [0-9.]+s for the"))' "$JOURNEY_REPORT" >/dev/null 2>&1; then
      echo "::error::this shard's journeys reached their time limit ($((JOURNEY_GLOBAL_TIMEOUT_MS / 60000)) minutes); the journeys it did not reach count as not run"
      exit "$code"
    fi
    if [ "$code" -eq 1 ] && jq -e '((.errors // []) | length) == 0 and (.stats.unexpected // 0) > 0' "$JOURNEY_REPORT" >/dev/null 2>&1; then
      echo "::notice::$(jq '.stats.unexpected' "$JOURNEY_REPORT") journey test(s) failed in this shard; the run's verdict names them"
      exit 0
    fi
    exit "$code"
    ;;

  *)
    echo "usage: journey-shard.sh stack|start|markets|content|images|node-image|rust-images|save-images|save-deps|journeys|shard" >&2
    exit 2
    ;;
esac
