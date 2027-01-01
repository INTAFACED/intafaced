#!/bin/bash
# a test visitor signs up and trades in a real browser on this server
set -uo pipefail
export PATH=$HOME/stack-bin/node/bin:$HOME/.cargo/bin:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export LOCAL_STACK_NATS_BIN=$HOME/stack-bin/nats-server LOCAL_STACK_ANVIL_BIN=$HOME/stack-bin/anvil LOCAL_STACK_STATE=$HOME/.intafaced/local-test-stack
cd ~/intafaced; (cd apps/customer && pnpm exec playwright install --with-deps chromium) >~/browser.log 2>&1 || tail -20 ~/browser.log
s=$SECONDS; pnpm local:stack journey ${*:-next-door next-front-venue} --keep >~/walk.log 2>&1; r=$?
tail -40 ~/walk.log; echo "walk ended with $r after $((SECONDS-s)) s"; exit $r
