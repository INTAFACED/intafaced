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

# The whole counterexample of a run that broke a rule, from the line that names the break to the end; a run that
# names none prints its last 80 lines.
trace() {
  if grep -qE 'is violated|Deadlock reached' "$1"; then sed -nE '/is violated|Deadlock reached/,$p' "$1"; else tail -n 80 "$1"; fi
}

# run <name> <closers> <expect: "pass" or the invariant that must be violated> [<sed expression that breaks the model>]
# [<the amend's drop D, 0 for no amend>]. With no amend the hold is 2; with one it is 3, so the amend can lower an order
# the engine has already matched part of.
run() {
  local name="$1" paths="$2" expect="$3" breaks="${4:-}" drop="${5:-0}" d="$work/$1"
  # ONLY="<name> ..." runs just those runs (tooling/ci/model-runs.test.mjs).
  if [ -n "${ONLY:-}" ]; then case " $ONLY " in *" $name "*) ;; *) return ;; esac; fi
  local hold=2
  [ "$drop" -gt 0 ] && hold=3
  mkdir -p "$d"
  if [ -n "$breaks" ]; then
    sed -E "$breaks" "$here/OneHold.tla" > "$d/OneHold.tla"
    if cmp -s "$here/OneHold.tla" "$d/OneHold.tla"; then echo "FAIL $name: the variant did not change the model"; failed=1; return; fi
  else
    cp "$here/OneHold.tla" "$d/OneHold.tla"
  fi
  printf 'CONSTANTS H = %s  Q = 1  R = 2  Paths = {%s}  D = %s\nSPECIFICATION Spec\nINVARIANTS Conservation PaysOnce NoReleaseOfOwed HoldCoversBook EveryFillPaid HeldCloseFinished\nCHECK_DEADLOCK FALSE\n' "$hold" "$paths" "$drop" > "$d/OneHold.cfg"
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

# The code as it is: every closer hands finalize the engine's remainder, and finalize refuses under the row lock. The
# sweep (fill-booking.ts) is in every run.
run code-cancel-mass-stp '"user", "mass", "stp"' pass
run code-expiry-sweep    '"user", "expiry", "sweep"' pass
# A native amend lowering the order by 1 while it rests, with its one retry (#13650), alongside a person's cancel, then
# alongside an expiry. Both closers in one amend run is 5.5M states and 10 minutes: confirmed once by hand (COVERS.md).
run code-amend           '"user"' pass '' 1
run code-amend-expiry    '"expiry"' pass '' 1

# Broken on purpose, each a real past mistake or the one its rule exists for.
# 1. #8560 itself: "cancel all" finalizes without the engine's remainder (svc-trade before this check moved into finalize).
run broken-mass-skips-guard '"user", "mass"' NoReleaseOfOwed 's/^Evidenced == Closers \\cup \{"CC", "SW"\}/Evidenced == (Closers \\ {"mass"}) \\cup {"CC", "SW"}/'
# 2. The fill posts without its trade.fill:<id> key, so a redelivered fill pays twice.
run broken-no-fill-key '"user"' PaysOnce 's/\/\\ fillPosts > 0 \/\\ Go/\/\\ FALSE \/\\ Go/; s/fillPosts = 0 \/\\ pot >= Q/pot >= Q/'
# 3. The release ignores the fill rows already written (hold - 0 instead of hold - sum of fills), in finalize as it was
#    before #12402: with assertFillsPaid in place it refuses first, so the variant takes that out too.
run broken-sum-ignores-rows '"user"' NoReleaseOfOwed 's/sumRead EXCEPT !\[p\] = IF rows THEN Q ELSE 0\]/sumRead EXCEPT ![p] = 0]/; s/^Unpaid == rows \/\\ fillPosts = 0/Unpaid == FALSE/'

# 4. The amend skips isAmendAheadOfFill before the engine call: a fill matched but not yet written is left out of the
#    new qty, and the release takes the hold the book still needs.
run broken-amend-skips-ahead-check '"user"' HoldCoversBook 's/IF AheadOfFill\(aCommitted.\) THEN Go\("A", "done"\)/IF FALSE THEN Go("A", "done")/' 1
# 5. finalize without assertFillsPaid (#12402), after an amend whose release landed but whose amend_released write
#    rolled back: the close's hold - fills - amend_released is too big, and only a paid fill's draw on the pot caps it.
run broken-fin-skips-paid-guard '"user"' NoReleaseOfOwed 's/^Unpaid == rows \/\\ fillPosts = 0/Unpaid == FALSE/' 1
# 6. #12402's sweep does not pay a fill the bus gave up on (sweepUnbookedFills skipped): the fill stays unpaid.
run broken-sweep-skips-unpaid '"user"' EveryFillPaid 's/^SwPay == \/\\ pc\["SW"\]/SwPay == FALSE \/\\ pc["SW"]/'
# 7. #12402's sweep does not retry a close its paid check held up (retryHeldCloses skipped): the hold is left behind.
run broken-sweep-skips-held-closes '"user"' HeldCloseFinished 's/^SwClose == \/\\ pc\["SW"\]/SwClose == FALSE \/\\ pc["SW"]/'
# 8. The amend's retry posts its release again instead of reading back the one booked under order.release:<id>:<v>:
#    the second release takes hold the book still needs.
run broken-amend-retry-reposts '"user"' HoldCoversBook 's/ELSE IF aPosted > 0 THEN/ELSE IF FALSE THEN/; s/aPosted. = amt\["A"\] \/\\ Go/aPosted\x27 = aPosted + amt["A"] \/\\ Go/' 1

# OrderHoldLifecycle.tla shares this folder: the code keeps every rule, and each deliberately broken version fails on its own.
lifecycle() {
  local name="$1" expect="$2" constants="$3" d="$work/$1" status=0
  mkdir -p "$d"
  cp "$here/OrderHoldLifecycle.tla" "$d/"
  printf 'SPECIFICATION Spec\nCONSTANTS H = 3 Q1 = 1 Q2 = 1 %s\nINVARIANTS HoldConservation FillPaidAtMostOnce NoReleaseAheadOfFill HoldCoversBookAndUnpaid NoLeakedHoldWhenClosed\nCHECK_DEADLOCK FALSE\n' "$constants" > "$d/OrderHoldLifecycle.cfg"
  ( cd "$d" && "$java" -XX:+UseSerialGC -Xmx512m -cp "$jar" tlc2.TLC -workers 1 -config OrderHoldLifecycle.cfg OrderHoldLifecycle.tla > out.txt 2>&1 ) || status=$?
  case "$status" in 0 | 11 | 12 | 13) ;; *) echo "COULD NOT CHECK $name: TLC exit $status"; tail -n 40 "$d/out.txt"; couldnt=1; return ;; esac
  if [ "$expect" = pass ]; then
    if [ "$status" -eq 0 ] && grep -q 'No error has been found' "$d/out.txt"; then echo "ok   $name: no error"
    else echo "FAIL $name: expected no error (exit $status)"; trace "$d/out.txt"; failed=1; fi
  elif grep -q "Invariant $expect is violated" "$d/out.txt"; then echo "ok   $name: $expect violated as it should be"
  else echo "FAIL $name: expected $expect to be violated (exit $status)"; trace "$d/out.txt"; failed=1; fi
}
if [ -z "${ONLY:-}" ]; then
  lifecycle code-order-hold-lifecycle pass 'CancelSkipsFillGuard = FALSE AmendSkipsBookGuard = FALSE'
  lifecycle broken-cancel-skips-fill-guard NoReleaseAheadOfFill 'CancelSkipsFillGuard = TRUE AmendSkipsBookGuard = FALSE'
  lifecycle broken-amend-skips-book-guard HoldCoversBookAndUnpaid 'CancelSkipsFillGuard = FALSE AmendSkipsBookGuard = TRUE'
fi

# A broken rule fails (1); a run that could not check, with no rule broken, exits 3: the workflow reads it as judge down.
if [ "$failed" -eq 0 ] && [ "$couldnt" -eq 1 ]; then exit 3; fi
exit "$failed"
