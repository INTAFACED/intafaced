#!/usr/bin/env bash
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

trace() {
  if grep -qE 'is violated|Deadlock reached' "$1"; then sed -nE '/is violated|Deadlock reached/,$p' "$1"; else tail -n 80 "$1"; fi
}

run_tlc() {
  local d="$1" cfg="$2" tla="$3"
  if command -v "$java" >/dev/null 2>&1; then
    ( cd "$d" && "$java" -XX:+UseSerialGC -Xmx512m -cp "$jar" tlc2.TLC -workers 1 -config "$cfg" "$tla" > out.txt 2>&1 )
  else
    docker run --rm -v "$d:/work" -v "$cache:/tla:ro" -w /work eclipse-temurin:17-jre \
      java -XX:+UseSerialGC -Xmx512m -cp /tla/tla2tools.jar tlc2.TLC -workers 1 -config "$cfg" "$tla" > "$d/out.txt" 2>&1
  fi
}

run() {
  local name="$1" s_key="$2" s_sess="$3" s_frz="$4" s_exp="$5" expect="$6" d="$work/$1"
  mkdir -p "$d"
  cp "$here/SessionApiKeyRevocation.tla" "$d/SessionApiKeyRevocation.tla"
  printf 'SPECIFICATION Spec\nCONSTANTS\n  SkipLiveRevokeCheck = %s\n  SkipSessionRevokeCheck = %s\n  SkipFreezeCheck = %s\n  SkipExpireCheck = %s\nINVARIANTS\n  RevokedKeyNeverAuthorizes\n  RevokedSessionNeverAuthorizes\n  FrozenAccountNeverAuthorizesMutation\n  ExpiredKeyNeverAuthorizes\nCHECK_DEADLOCK FALSE\n' "$s_key" "$s_sess" "$s_frz" "$s_exp" > "$d/SessionApiKeyRevocation.cfg"
  local status=0
  run_tlc "$d" SessionApiKeyRevocation.cfg SessionApiKeyRevocation.tla || status=$?
  case "$status" in 0 | 11 | 12 | 13) ;; *) echo "COULD NOT CHECK $name: TLC exit $status"; tail -n 40 "$d/out.txt"; couldnt=1; return ;; esac
  local states; states="$(grep -Eo '[0-9,]+ distinct states found' "$d/out.txt" | tail -1 || true)"
  if [ "$expect" = pass ]; then
    if [ "$status" -eq 0 ] && grep -q 'No error has been found' "$d/out.txt"; then echo "ok   $name: no error, $states"
    else echo "FAIL $name: expected no error (exit $status)"; trace "$d/out.txt"; failed=1; fi
  else
    if grep -q "Invariant $expect is violated" "$d/out.txt"; then echo "ok   $name: $expect violated as it should be, $states"
    else echo "FAIL $name: expected $expect to be violated (exit $status)"; trace "$d/out.txt"; failed=1; fi
  fi
}

run code-all-guards                FALSE FALSE FALSE FALSE pass
run broken-skip-live-revoke-check  TRUE  FALSE FALSE FALSE RevokedKeyNeverAuthorizes
run broken-skip-session-revoke     FALSE TRUE  FALSE FALSE RevokedSessionNeverAuthorizes
run broken-skip-freeze-check       FALSE FALSE TRUE  FALSE FrozenAccountNeverAuthorizesMutation
run broken-skip-expire-check       FALSE FALSE FALSE TRUE  ExpiredKeyNeverAuthorizes

if [ "$failed" -eq 0 ] && [ "$couldnt" -eq 1 ]; then exit 3; fi
exit "$failed"
