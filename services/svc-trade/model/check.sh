#!/usr/bin/env bash
# Model-checks OneHold.tla: the code as it is must pass every rule, and each deliberately broken variant must
# fail on the rule it breaks. Exit 0 only when all of that holds. Needs Java 11+ (`java` on PATH, or $JAVA).
# The TLA+ tools are pinned to v1.7.4 by URL and SHA-256 and cached in ${TLA_CACHE:-~/.cache/intafaced-tla}.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TLA_VERSION=v1.7.4
TLA_SHA256=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
cache="${TLA_CACHE:-$HOME/.cache/intafaced-tla}/$TLA_VERSION"
jar="$cache/tla2tools.jar"
java="${JAVA:-java}"

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

mkdir -p "$cache"
if [ ! -f "$jar" ] || [ "$(sha256 "$jar")" != "$TLA_SHA256" ]; then
  curl -fsSL -o "$jar.part" "https://github.com/tlaplus/tlaplus/releases/download/$TLA_VERSION/tla2tools.jar" ||
    { echo "COULD NOT CHECK: tla2tools.jar $TLA_VERSION did not download" >&2; exit 3; }
  got="$(sha256 "$jar.part")"
  if [ "$got" != "$TLA_SHA256" ]; then echo "tla2tools.jar $TLA_VERSION has sha256 $got, expected $TLA_SHA256; COULD NOT CHECK" >&2; exit 3; fi
  mv "$jar.part" "$jar"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0
couldnt=0
ALL="Conservation PaysOnce NoReleaseOfOwed NoReleaseOfResting PaidBeforeClose EveryFillPaid HeldCloseFinished"

# The whole counterexample of a run that broke a rule, from the line that names the break to the end; a run that
# names none prints its last 80 lines.
trace() {
  if grep -qE 'is violated|Deadlock reached' "$1"; then sed -nE '/is violated|Deadlock reached/,$p' "$1"; else tail -n 80 "$1"; fi
}

# run <name> <closers> <expect: "pass" or the invariant that must be violated> [<sed expression that breaks the model>]
run() {
  local name="$1" paths="$2" expect="$3" breaks="${4:-}" d="$work/$1"
  # ONLY="<name> ..." runs just those runs (tooling/ci/model-runs.test.mjs).
  if [ -n "${ONLY:-}" ]; then case " $ONLY " in *" $name "*) ;; *) return ;; esac; fi
  mkdir -p "$d"
  if [ -n "$breaks" ]; then
    sed -E "$breaks" "$here/OneHold.tla" > "$d/OneHold.tla"
    if cmp -s "$here/OneHold.tla" "$d/OneHold.tla"; then echo "FAIL $name: the variant did not change the model"; failed=1; return; fi
  else
    cp "$here/OneHold.tla" "$d/OneHold.tla"
  fi
  printf 'CONSTANTS H = %s  Q = 1  R = 2  Paths = {%s}  Amend = %s\nSPECIFICATION Spec\nINVARIANTS %s\nCHECK_DEADLOCK FALSE\n' "${HOLD:-2}" "$paths" "${AMEND:-FALSE}" "$ALL" > "$d/OneHold.cfg"
  local status=0
  ( cd "$d" && "$java" -XX:+UseSerialGC -Xmx512m -cp "$jar" tlc2.TLC -workers 1 -config OneHold.cfg OneHold.tla > out.txt 2>&1 ) || status=$?
  # TLC's exit: 0 no error, 11 to 13 a broken rule (deadlock, invariant, temporal property); anything else (a parse
  # error, out of memory, no Java) means it could not check, which is no verdict on the code (pstack statechart run.ts).
  case "$status" in 0 | 11 | 12 | 13) ;; *) echo "COULD NOT CHECK $name: TLC exit $status"; tail -n 40 "$d/out.txt"; couldnt=1; return ;; esac
  local states; states="$(grep -Eo '[0-9,]+ distinct states found' "$d/out.txt" | tail -1 || true)"
  if [ "$expect" = pass ]; then
    if [ "$status" -eq 0 ] && grep -q 'No error has been found' "$d/out.txt"; then echo "ok   $name: no error, $states"
    else echo "FAIL $name: expected no error (exit $status)"; trace "$d/out.txt"; failed=1; fi
  else
    if grep -q "Invariant $expect is violated" "$d/out.txt"; then echo "ok   $name: $expect violated as it should be, $states"
    else echo "FAIL $name: expected $expect to be violated (exit $status)"; grep -E 'violated|No error|Error' "$d/out.txt" | head -5; failed=1; fi
  fi
}

# The code as it is: every closer hands finalize the engine's remainder, finalize refuses under the row lock while a
# fill is owed or written but not paid, and the sweep pays such a fill and retries the close it held up.
run code-cancel-mass-stp '"user", "mass", "stp"' pass
run code-expiry-sweep    '"user", "expiry", "sweep"' pass
# A quantity-down amend beside a person's cancel. With a hold of 2 it lands only before the fill; with 3 it can come
# after the fill was matched, which is where its own wait for the fill (isAmendAheadOfFill) matters.
AMEND=TRUE run code-amend '"user"' pass
AMEND=TRUE HOLD=3 run code-amend-after-fill '"user"' pass

# Broken on purpose, each a real past mistake or the one its rule exists for.
# 1. #8560 itself: "cancel all" finalizes without the engine's remainder (svc-trade before this check moved into finalize).
run broken-mass-skips-guard '"user", "mass"' NoReleaseOfOwed 's/^Evidenced == Closers \\cup \{"CC", "SW"\}/Evidenced == (Closers \\ {"mass"}) \\cup {"CC", "SW"}/'
# 2. The fill posts without its trade.fill:<id> key, so a redelivered fill pays twice.
run broken-no-fill-key '"user"' PaysOnce 's/\/\\ fillPosts > 0 \/\\ Go/\/\\ FALSE \/\\ Go/; s/fillPosts = 0 \/\\ pot >= Q/pot >= Q/'
# 3. The release ignores the fill rows already written (hold - 0 instead of hold - sum of fills). Since #12402 finalize
#    also waits until a written fill is paid (assertFillsPaid), and the paid fill has left the hold account the release
#    is capped by, so that wait alone stops this too: the variant takes both out.
run broken-sum-ignores-rows '"user"' NoReleaseOfOwed 's/sumRead EXCEPT !\[p\] = Written\]/sumRead EXCEPT ![p] = 0]/; s/IF rows \/\\ fillPosts = 0$/IF FALSE/'
# 4. #12402: finalize closes without assertFillsPaid, while a written fill is not booked on the ledger.
run broken-close-skips-paid-check '"user"' PaidBeforeClose 's/IF rows \/\\ fillPosts = 0$/IF FALSE/'
# 5. #12402: the sweep does not pay a fill written but not paid: a fill the ledger refused while the bus redelivered it
#    is never paid.
run broken-sweep-skips-unpaid '"user"' EveryFillPaid 's/^SwPay == \/\\ pc\["SW"\]/SwPay == FALSE \/\\ pc["SW"]/'
# 6. #12402: the sweep does not retry the close it held up (retryHeldCloses): the order stays open with its hold.
run broken-sweep-skips-held-closes '"user"' HeldCloseFinished 's/^SwClose == \/\\ pc\["SW"\]/SwClose == FALSE \/\\ pc["SW"]/'
# 7. The amend does not wait for a matched fill to be written (isAmendAheadOfFill): it lowers qty from fills written
#    before the fill and releases the slice the engine still rests. Its second check, in the first transaction, does
#    not stop this alone.
AMEND=TRUE HOLD=3 run broken-amend-skips-fill-wait '"user"' NoReleaseOfResting 's/^( +)\/\\ ~\(qty - book > 0 \/\\ Written < qty - book\)/\1\/\\ TRUE/'
# 8. The amend's release is not read back from its order.release:<id>:<version> key: the retry after a crash between
#    the post and amend_released releases again.
AMEND=TRUE run broken-amend-release-unkeyed '"user"' NoReleaseOfResting 's/ELSE IF amendPosted > 0 THEN/ELSE IF FALSE THEN/; s/amendPosted. = AmendLeft - AmendNeeds/amendPosted\x27 = amendPosted + AmendLeft - AmendNeeds/'

# A broken rule fails (1); a run that could not check, with no rule broken, exits 3: the workflow reads it as judge down.
if [ "$failed" -eq 0 ] && [ "$couldnt" -eq 1 ]; then exit 3; fi
exit "$failed"
