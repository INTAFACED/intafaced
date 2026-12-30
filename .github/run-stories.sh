#!/bin/bash
# Several processes tell stories at the same time, a few hundred each, over and over until the time is up. Every round has its own database and seeds.
read -r MINUTES MILLION WORKERS < ../../START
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
