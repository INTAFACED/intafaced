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
T="$L/start-left.pg.test.ts $L/everything-off.pg.test.ts $L/strategy-door.pg.test.ts"
plant "one that can not be asked stops the others" $L/start-left.ts "      return 'open';
    });
  const came" "      throw error;
    });
  const came" $T
plant "unread counts as nothing" $L/live-runs.ts "const isUnread = left !== null && isLeftUnread(left);" "const isUnread = false;" $T
plant "unread not named" $L/everything-off.ts "if (runs.some(({ left }) => left !== null && isLeftUnread(left))) notRead.push('start_left');" "" $T
plant "off only at the end" $L/everything-off.ts "if (stops) await this.deps.byItself.off(principal.userId, null).catch((error: unknown) => warn('orders', error));" "" $T
plant "runs that fail hold up the rest" $L/everything-off.ts "      warn('strategy', error);
      return null;" "      throw error;" $T
plant "yes to the fee after it is over" $L/strategy-door.ts "      const outcome = isPast
" "      const outcome = isPast && !isPast
" $T
cd ../../apps/customer
node ../../node_modules/turbo/bin/turbo run build --cwd ../.. --filter='@intafaced/customer^...' --output-logs=errors-only
A="src/next/live/alone src/next/ui/lab/alone src/next/ui/rooms/your-ai"
echo "app unplanted: $(../../node_modules/.bin/vitest run $A 2>&1 | grep -E 'Tests ')"
plant "unread counted as trading" src/next/ui/lab/alone/words.ts "!['closing', 'leaving', 'needs', 'unread'].includes(state)" "!['closing', 'leaving', 'needs'].includes(state)" $A
plant "a press that changes nothing" src/next/ui/lab/alone/words.ts "now.unread.length > 0 && !onlyLeftUnread(now)" "now.unread.length > 0" $A
plant "no money, whatever stands there" src/next/ui/rooms/your-ai/state.ts "worth === null || permission === null ?" "worth === null ?" $A
plant "a permission nobody names" src/next/ui/rooms/your-ai/state.ts "permission ? 'the exchange still lists its permission' : ''" "''" $A
echo done
