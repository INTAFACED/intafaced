#!/usr/bin/env bash
# The one setup of a Real-app journeys stack, after the runner is ready (.github/actions/journey-runner): the custody
# switch, the stack, the TEST gates and content, then the journeys. Each machine of
# a Real-app journeys run (.github/workflows/real-app-journeys.yml) runs it.
#
# Runs from the checkout's root, with LOCAL_STACK_STATE (and the runner's other paths) set.
#
#   journey-shard.sh stack "<journey files>"     prints `own` when every one brings up a stack of its own (a `// Stack: own`
#                                                line), so none is started beside it, else `shared`
#   journey-shard.sh custody "<journey files>"   prints the switch launch-custody.mjs gives those files (on or off)
#   journey-shard.sh start                       starts the stack (LOCAL_STACK_CUSTODY_LAYER, LOCAL_STACK_TEST_MARKETS)
#   journey-shard.sh markets                     opens the TEST markets
#   journey-shard.sh content                     loads the TEST content
#   journey-shard.sh journeys                    runs JOURNEY_FILES in the running app
set -euo pipefail

case "${1:-}" in
  stack)
    for file in ${2:?journey files}; do
      grep -qx '// Stack: own' "apps/customer/tests/real-app/$file" || { echo shared; exit 0; }
    done
    echo own
    ;;

  custody) node tooling/scripts/launch-custody.mjs --files "${2:?journey files}" ;;

  start)
    df -h /
    node tooling/scripts/local-test-stack.mjs start
    ;;

  # A fresh stack opens its TEST markets after the TEST gates enrolled the founders and published the terms
  # (docs/LOCAL-TEST-STACK.md, "A fresh stack"); the walks trade at the TEST venue.
  markets)
    node tooling/scripts/local-test-gates.mjs apply
    node tooling/scripts/local-test-gates.mjs verify
    ;;

  # Labelled TEST rows (earn pools, loan products, a TEST P2P method) so those rooms show working, after the gates
  # published the limits they need (docs/LOCAL-TEST-STACK.md, "Local test content"). Production stays blank.
  content)
    LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
    ;;

  # No traces: they would carry the run's TEST session and password into a public artifact. Pictures stay: every test
  # that opens a page leaves one as it ends, passed or failed (the config's `screenshot: 'on'`, project-state d88).
  journeys)
    shift
    exec pnpm exec playwright test --config apps/customer/tests/real-app/real-app.playwright.config.mjs --trace off "$@"
    ;;

  *)
    echo "usage: journey-shard.sh stack|custody|start|markets|content|journeys" >&2
    exit 2
    ;;
esac
