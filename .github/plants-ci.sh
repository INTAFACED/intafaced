#!/bin/bash
# plants one mistake at a time in the service and says whether the tests turn red
cd "$(dirname "$0")/../services/svc-trade"
plant(){ # name file a b tests...
  local name="$1" f="$2" a="$3" b="$4"; shift 4
  cp "$f" /tmp/plant.bak
  A="$a" B="$b" F="$f" python3 -c "
import os
s=open(os.environ['F']).read(); a=os.environ['A']; assert s.count(a)==1,(s.count(a),a)
open(os.environ['F'],'w').write(s.replace(a,os.environ['B']))" || { echo "PLANT $name: NOT PLANTED"; return; }
  out=$(timeout 400 ../../node_modules/.bin/vitest run --maxWorkers=2 "$@" 2>&1 | grep -E "Tests " )
  cp /tmp/plant.bak "$f"
  echo "PLANT $name: $out"
}
L=src/quant/live-run
T="$L/trader-copy.pg.test.ts $L/who-has-it.pg.test.ts $L/whose-account.pg.test.ts $L/trader-stands.test.ts $L/strategy-door-trader.pg.test.ts $L/everything-off.pg.test.ts"
echo "PLANT none: $(../../node_modules/.bin/vitest run --maxWorkers=2 $T 2>&1 | grep -E 'Tests ')"
U=src/venue/account-use.ts
plant "a part goes beside another" $L/signal-store.ts "|| (isPart && sent !== answered) ?" "?" $T
plant "a close on an old look at the orders" $L/signal-store.ts "return here !== seen.get(symbol) || (isPart" "return (isPart" $T
plant "only hands are kept out of a copy" $U "if (isCopy) return stage !== 'starts' || !TAKES_BACK.has(kind);" "if (isCopy) return isByHand && (stage !== 'starts' || !TAKES_BACK.has(kind));" $T
plant "another one sends again beside a copy" $U "use) => isAnother || keepsOut(" "use) => keepsOut(" $T
plant "sends again beside a copy" src/venue/user-venue-door.ts "if (row.signature && !(await this.deps.store.mayGoAgain(signed, this.deps.now()))) {" "if (false) {" $T
plant "a start that never traded ends the one before it" $L/signal-runs.ts "later.filter(({ startedAt }) => startedAt !== null).toSorted" "[...later].toSorted" $L/strategy-door.pg.test.ts
echo done
