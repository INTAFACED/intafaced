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
plant "a part on an old look at the account" $L/signal-runs.ts "if (there?.side !== position.side || there.size !== position.size) return false;" "" $T
plant "a close on an old look at the orders" $L/signal-store.ts "return here !== seen.get(symbol) || (isPart" "return (isPart" $T
plant "silence begins anew after a restart" $L/trader-copy.ts "if (before === undefined && written > 0)" "if (before === undefined && written < 0)" $T
plant "the first answer is not written down" $L/trader-copy.ts "{ isExact: before === undefined }" "{ isExact: false }" $T
plant "told as done though nothing went" $L/signal-runs.ts "if (admitted.is !== 'admitted') return false;" "if (admitted.is !== 'admitted') return true;" $T
plant "a copy keeps nobody out" $U "if (isCopy) return stage !== 'starts' || !isTakenBack;" "if (isCopy) return false;" $T
plant "only hands are kept out of a copy" $U "if (isCopy) return stage !== 'starts' || !isTakenBack;" "if (isCopy) return isByHand && (stage !== 'starts' || !isTakenBack);" $T
plant "a start keeps nobody out" $U "(is === 'start' || stage === 'starts')" "false" $T
plant "borrowed money in the door" $L/trader-stands.ts "parseAmount(mostLeverage) <= ONE && " "" $T
plant "more than its money in one market" $L/trader-stands.ts "parseAmount(mostPerMarket) <= ONE && " "" $T
plant "a stop too far away" $L/trader-stands.ts "&& parseAmount(stop) <= STOP_MOST" "" $T
plant "borrowed money when it starts" $L/signal-start.ts "maxLeverage: money.refine(isItsOwn, 'it trades with its own money only')" "maxLeverage: money" $T
plant "one market takes more when it starts" $L/signal-start.ts "perMarket: money.refine(isItsOwn, 'one market takes no more than the money it has')" "perMarket: money" $T
echo done
