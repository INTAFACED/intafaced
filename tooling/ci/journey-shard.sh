#!/usr/bin/env bash
# The one setup of a Real-app journeys stack, after the runner is ready (.github/actions/journey-runner): the custody
# switch, the stack, the TEST markets, gates, chart history and content, the first trade, then the journeys. Each machine
# of a Real-app journeys run (.github/workflows/real-app-journeys.yml) runs it.
#
# Runs from the checkout's root, with LOCAL_STACK_STATE (and the runner's other paths) set.
#
#   journey-shard.sh stack "<journey files>"     prints `own` when every one brings up a stack of its own (a `// Stack: own`
#                                                line), so none is started beside it, else `shared`
#   journey-shard.sh custody "<journey files>"   prints the switch launch-custody.mjs gives those files (on or off)
#   journey-shard.sh start                       starts the stack (LOCAL_STACK_CUSTODY_LAYER, LOCAL_STACK_TEST_MARKETS)
#   journey-shard.sh markets                     opens the TEST markets; history unless the shard's files read no past
#   journey-shard.sh content                     loads the TEST content
#   journey-shard.sh first-trade                 waits for the TEST market maker's first BTC/USDT trade
#   journey-shard.sh journeys                    runs JOURNEY_FILES in the running app
set -euo pipefail

custody_now() { node tooling/scripts/local-test-stack.mjs custody; }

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

  # A fresh stack trades only after the TEST gates open the markets and verify the market maker's two TEST accounts
  # (docs/LOCAL-TEST-STACK.md, "A fresh stack"). Matching reads its operator seats when it starts, so it restarts
  # after the founders enrolled. The market maker refuses to start on closed markets and creates its accounts when it
  # starts, so `verify` runs after it. It stops again before `verify`, so no market trades before `history`: that
  # writes the TEST tape history the chart journeys read (real TEST trades whose times svc-trade moves into the past,
  # docs/LOCAL-TEST-STACK.md, "Chart history"), and it only writes on a market with no trades yet. It exits non-zero
  # when any market comes up short, and that fails the step on purpose: chart journeys on a partial history would
  # fail later for a reason the log no longer shows.
  # With the stack's custody switch off (the launch build's, OWNER 288), our own order book is off, so its TEST market
  # maker and its chart history are not started (local-test-market.mjs, CUSTODY_ON_ONLY): the gates still open and
  # verify, and launch journeys trade at the TEST venue.
  # The history is half a day of 15-minute bars, on the markets journeys read the past of (`--markets journeys`,
  # HISTORY_SYMBOLS in local-test-market.mjs), and only where the shard's files may read a past
  # (tooling/scripts/journey-market-past.mjs). A journey that reads the past without it sees an empty chart and fails.
  # J-charts-desk-01 goes 100 bars back, so its machine writes 110, which takes about a minute longer. A machine with a
  # walk main doesn't run after a merge writes 210: a pull request that edits one runs it, and some go that far back.
  markets)
    history=journeys bars=210
    if [ -n "${SHARDS:-}" ]; then
      history=$(node tooling/scripts/journey-market-past.mjs --shard "$SHARD") || history=journeys
      bars=$(node --input-type=module -e '
        import { launchFiles } from "./tooling/scripts/journey-shards.mjs";
        const mine = JSON.parse(process.env.SHARDS)[process.env.SHARD - 1].split(" ");
        console.log(launchFiles(mine).length < mine.length ? 210 : mine.some((f) => f.startsWith("J-charts-desk-01-")) ? 110 : 48);
      ')
    fi
    node tooling/scripts/local-test-stack.mjs restart matching
    node tooling/scripts/local-test-gates.mjs apply
    if [ "$(custody_now)" = off ]; then
      node tooling/scripts/local-test-market.mjs
      node tooling/scripts/local-test-gates.mjs verify
      exit 0
    fi
    node tooling/scripts/local-test-market.mjs
    # The market maker registers its accounts in the background; verify only once both exist.
    for _ in $(seq 1 30); do
      grep -Eq 'taker (created|existing) \(test_taker\)' "$LOCAL_STACK_STATE/logs/market.log" 2>/dev/null && break
      sleep 2
    done
    node tooling/scripts/local-test-market.mjs stop
    node tooling/scripts/local-test-gates.mjs verify
    if [ "$history" = none ]; then
      echo "::notice::no TEST chart history: this shard's journeys read no market's past (tooling/scripts/journey-market-past.mjs)"
    else
      node tooling/scripts/local-test-market.mjs history --markets journeys --bars "$bars"
    fi
    node tooling/scripts/local-test-market.mjs
    ;;

  # Labelled TEST rows (earn pools, loan products, a TEST P2P method) so those rooms show working, after the gates
  # published the limits they need (docs/LOCAL-TEST-STACK.md, "Local test content"). Production stays blank.
  content)
    LOCAL_TEST=1 node tooling/scripts/local-test-seed.mjs apply --state "$LOCAL_STACK_STATE"
    ;;

  first-trade)
    if [ "$(custody_now)" = off ]; then
      echo "custody off: no TEST market maker on our own order book, so no trade to wait for"
      exit 0
    fi
    for _ in $(seq 1 60); do
      grep -q 'BTC/USDT crossing trade by test_taker: .* -> HTTP 201' "$LOCAL_STACK_STATE/logs/market.log" 2>/dev/null && exit 0
      sleep 5
    done
    echo "::error::no BTC/USDT trade from the TEST market maker within 5 minutes"
    tail -40 "$LOCAL_STACK_STATE/logs/market.log"
    exit 1
    ;;

  # No traces: they would carry the run's TEST session and password into a public artifact. Pictures stay: every test
  # that opens a page leaves one as it ends, passed or failed (the config's `screenshot: 'on'`, project-state d88).
  journeys)
    shift
    exec pnpm exec playwright test --config apps/customer/tests/real-app/real-app.playwright.config.mjs --trace off "$@"
    ;;

  *)
    echo "usage: journey-shard.sh stack|custody|start|markets|content|first-trade|journeys" >&2
    exit 2
    ;;
esac
