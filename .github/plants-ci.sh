#!/bin/bash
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
T="src/quant/live-run/who-has-it.pg.test.ts src/quant/live-run/whose-account.pg.test.ts src/venue/prepared-action-store.sql.test.ts src/venue/user-venue-door.send-once.test.ts"
U=src/venue/account-use.ts
echo "PLANT none: $(../../node_modules/.bin/vitest run --maxWorkers=2 $T 2>&1 | grep -E 'Tests ')"
plant "two minutes, whatever it says itself" $U "(prepared ->> 'signedExpiryMs')::numeric > \${at.getTime() - CLOCKS_APART_MS}" "false" $T
plant "the clocks are never apart" $U "at.getTime() - CLOCKS_APART_MS" "at.getTime()" $T
plant "sending isn't seen" $U "GREATEST(signed_at, submitted_at, sending_until)" "GREATEST(signed_at, submitted_at)" $T
plant "sent again isn't seen" $U "GREATEST(signed_at, submitted_at, sending_until)" "GREATEST(signed_at, sending_until)" $T
plant "goes again beside an idea" $U "return !(await usesOf(tx, { ...account, only: ['run', 'start'] }, at)).some((use) => keepsOut(use, { kind, isByHand }));" "return true;" $T
plant "what trades by itself counts as a hand" $U "  !isByHand || stage === 'trades'" "  stage === 'trades'" $T
plant "nobody asks before it goes again" src/venue/user-venue-door.ts "if (row.signature && !(await this.deps.store.mayGoAgain(signed, this.deps.now()))) {" "if (false) {" $T
plant "refused for good" src/venue/user-venue-door.ts "if (row.signature && !(await this.deps.store.mayGoAgain(signed, this.deps.now()))) {" "if (row.signature && p.account.subAccount !== null) {" $T
echo done
