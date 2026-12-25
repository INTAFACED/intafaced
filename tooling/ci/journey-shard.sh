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
#   journey-shard.sh images                      starts building the images a stack of its own is made of, and does not wait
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
  # (docs/LOCAL-TEST-STACK.md, "A fresh stack"); the walks trade at the TEST venue.
  markets)
    node tooling/scripts/local-test-gates.mjs apply
    node tooling/scripts/local-test-gates.mjs verify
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
    for file in Dockerfile crates/svc-ledger/Dockerfile crates/svc-bank/Dockerfile; do
      nohup docker buildx build --output type=cacheonly --file "$file" . > "${RUNNER_TEMP:?}/image-$(tr / - <<<"$file").log" 2>&1 &
    done
    ;;

  # No traces: they would carry the run's TEST session and password into a public artifact. Pictures stay: every test
  # that opens a page leaves one as it ends, passed or failed (the config's `screenshot: 'on'`, project-state d88).
  journeys)
    shift
    # Measurement only, on a disposable GitHub-hosted runner.
    if [[ "$GITHUB_ACTIONS" == true && "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REF" == refs/heads/zero-flakes/slow-conditions ]]; then
      sudo -n tc qdisc add dev lo root handle 1: prio bands 3 priomap 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
      sudo -n tc qdisc add dev lo parent 1:3 handle 30: netem delay 40ms
      for port in 3210 3100 3220 3260 8090; do
        for direction in src_port dst_port; do
          sudo -n tc filter add dev lo protocol ip parent 1: prio 1 flower ip_proto tcp "$direction" "$port" classid 1:3
        done
      done
      sudo -n tc qdisc show dev lo
      echo "Restrict Playwright and its browsers to two of $(nproc) CPUs"
      taskset -pc 0,1 $$
    fi
    exec pnpm exec playwright test --config apps/customer/tests/real-app/real-app.playwright.config.mjs --trace off "$@"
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
    echo "usage: journey-shard.sh stack|start|markets|content|images|journeys|shard" >&2
    exit 2
    ;;
esac
