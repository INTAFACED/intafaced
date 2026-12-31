#!/bin/bash
# Machine 1: the packages about following somebody. Machine 2: the app's sentences about it. The others: new stories.
cd ../..
if [ "$MACHINE" = 1 ]; then
  node_modules/.bin/turbo run build --filter='@intafaced/svc-follow^...' --filter='@intafaced/follow-sum^...' --output-logs=errors-only
  a=0
  for p in packages/follow-sum packages/address-reader packages/follow-contract services/svc-follow; do (cd $p && ../../node_modules/.bin/vitest run --reporter=dot) || a=1; done
  (cd services/svc-follow && node ../../tooling/ci/test-typecheck.mjs) || a=1
  echo "ENDED $a"; exit $a
fi
if [ "$MACHINE" = 2 ]; then
  node_modules/.bin/turbo run build --filter='@intafaced/customer^...' --output-logs=errors-only
  cd apps/customer; a=0
  ../../node_modules/.bin/vitest run --reporter=dot src/next/none-is-an-answer.test.tsx src/next/ui/follow src/next/ui/columns src/next/base src/next/live src/next/ui/glass || a=1
  node ../../tooling/scripts/tsc.mjs --noEmit || a=1
  (cd ../..; node .github/plants-small.mjs moved) || a=1
  echo "ENDED $a"; exit $a
fi
if [ "$MACHINE" = 1000 ]; then
  node_modules/.bin/turbo run build --filter='@intafaced/svc-follow^...' --filter='@intafaced/customer^...' --output-logs=errors-only
  [ "$MACHINE" = 16 ] && exec node .github/plants-small.mjs law
  exec node .github/plants-small.mjs reader
fi
if [ "$MACHINE" = 3 ]; then
  cd services/svc-trade; a=0
  ../../node_modules/.bin/vitest run --reporter=dot src/quant/live-run src/venue --exclude '**/random-runs*' || a=1
  node ../../tooling/ci/test-typecheck.mjs || a=1
  echo "ENDED $a"; exit $a
fi
if [ "$MACHINE" = 26 ]; then
  exec bash .github/plants-ci.sh
fi
if [ "$MACHINE" = 25 ]; then
  node_modules/.bin/turbo run build --filter='@intafaced/svc-trade^...' --output-logs=errors-only
  cd services/svc-trade; a=0; out=$RUNNER_TEMP/stories; mkdir -p "$out"
  for s in 562300107 562300107 562300107 562300107 562300107 520620045; do
    if RUNS=1 SEED=$s RUNS_LOG=$out/$s.log ../../node_modules/.bin/vitest run --reporter=dot src/quant/live-run/random-runs.pg.test.ts > "$out/$s.out" 2>&1; then echo "AGAIN $s fine"; else echo "AGAIN $s red"; a=1; fi
  done
  echo "ENDED $a"; exit $a
fi
PLANTS=(- - - - - - - - borrows fee twice second hands late crosses unlisted ideahand stale total day)
if [ "$MACHINE" -gt 7 ] && [ "$MACHINE" -lt 20 ]; then
  echo "PLANTED ${PLANTS[$MACHINE]}"; node .github/plant.mjs "${PLANTS[$MACHINE]}" || exit 1
  node_modules/.bin/turbo run build --filter='@intafaced/svc-trade^...' --output-logs=errors-only
fi
cd services/svc-trade
# Several processes tell stories at the same time, a few hundred each, over and over until the time is up. Every round has its own database and seeds.
read -r MINUTES MILLION WORKERS < ../../START
[ "$MACHINE" -gt 7 ] && [ "$MACHINE" -lt 20 ] && MINUTES=7
out=$RUNNER_TEMP/stories; mkdir -p "$out"; end=$(( $(date +%s) + MINUTES * 60 ))
worker() {
  local round=0
  while [ "$(date +%s)" -lt "$end" ]; do
    local seed=$(( MILLION * 1000000 + MACHINE * 100000 + $1 * 20000 + round * 400 ))
    local left=$(( (end - $(date +%s)) * 1000 ))
    RUNS=400 SEED=$seed GO_ON=1 MOST_MS=$left RUNS_LOG=$out/$seed.log ../../node_modules/.bin/vitest run --reporter=dot \
      src/quant/live-run/random-runs.pg.test.ts > "$out/$seed.out" 2>&1 && rm "$out/$seed.out"
    round=$(( round + 1 ))
  done
}
for n in $(seq 0 $(( WORKERS - 1 ))); do worker "$n" & done
wait
node -e '
const fs = require("fs"), dir = process.argv[1]; let told = 0, failed = 0; const did = {};
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".log"))) {
  const text = fs.readFileSync(dir + "/" + f, "utf8"), one = JSON.parse(text.slice(0, text.indexOf("\n")));
  told += one.stories; failed += one.failed;
  for (const [k, n] of Object.entries(one.did)) did[k] = (did[k] ?? 0) + n;
  if (one.failed) console.log(text.slice(text.indexOf("\n") + 1).split("\n").filter((l) => l.startsWith("seed ")).join("\n"));
}
console.log(JSON.stringify({ machine: process.env.MACHINE, told, failed, did }));
if (failed || told === 0) process.exit(1);
' "$out"
