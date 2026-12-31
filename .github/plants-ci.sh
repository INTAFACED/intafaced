#!/bin/bash
# plants one mistake at a time in the service and says whether the tests turn red
cd "$(dirname "$0")/../services/svc-trade"
plant(){ # name file python-replace-a python-replace-b tests...
  local name="$1" f="$2" a="$3" b="$4"; shift 4
  cp "$f" /tmp/plant.bak
  A="$a" B="$b" F="$f" python3 -c "
import os
s=open(os.environ['F']).read(); a=os.environ['A']; assert s.count(a)==1,(s.count(a),a)
open(os.environ['F'],'w').write(s.replace(a,os.environ['B']))" || { echo "$name: NOT PLANTED"; return; }
  out=$(timeout 200 ../../node_modules/.bin/vitest run --maxWorkers=1 "$@" 2>&1 | grep -E "Tests " )
  cp /tmp/plant.bak "$f"
  echo "$name: $out"
}
S=src/quant/live-run/start-left.pg.test.ts
L=src/quant/live-run
L=src/quant/live-run
W=$L/who-has-it.pg.test.ts
plant "close not held to its look" $L/signal-store.ts "return now.get(symbol) === seen.get(symbol) ? null : { is: 'stale' };" "return now === seen ? { is: 'stale' } : null;" $W $L/signal-store.pg.test.ts
plant "freeze lets go only later" $L/live-runs.ts "if (run.state === 'stopped' && (await this.isSignals(run))" "if (run.state === 'signing' && (await this.isSignals(run))" $W
plant "frozen hears nothing" $L/live-runs.ts "if (holdsPermission(run, this.deps.now()) && (await freeze.frozen(run.userId))) run = await this.revokePermission(run);" "if (await freeze.frozen(run.userId)) return;" $W
plant "freeze nobody told us of" $L/live-runs.ts "if (holdsPermission(run, this.deps.now()) && (await freeze.frozen(run.userId))) run = await this.revokePermission(run);" "if (holdsPermission(run, this.deps.now()) && (await freeze.frozen(run.userId))) return;" $W
plant "own order can not go" src/venue/account-use.ts "['sub_account_transfer', 'cancel_order', 'cancel_orders']" "['sub_account_transfer']" $W
plant "position not looked at" $L/strategy-door.ts "if (positions.value.length > 0 || orders.value.length > 0) return" "if (orders.value.length > 0) return" $W
plant "resting not looked at first" $L/live-runs.ts "if (orders.value.length === 0 && !positions" "if (!positions" $W
plant "a new sender" $L/run-ends.ts "import { strategySwitch" "// venue.submit(
import { strategySwitch" $W
plant "start not asked by hand" src/venue/account-use.ts "only: ['run', 'start'] }" "only: ['run'] }" $W
plant "order on its way not asked" $L/strategy-door.ts "if (await signals.store.isTradedByHand(run, now())) return { is: 'unknown' };" "" $W
plant "resting not looked at" $L/strategy-door.ts "if (positions.value.length > 0 || orders.value.length > 0) return" "if (positions.value.length > 0) return" $W
echo done
