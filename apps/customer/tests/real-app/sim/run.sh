#!/bin/bash
# run.sh <device type> <recorded.json.gz>: boots one iPhone, opens the recorded page in Mobile Safari and walks it with real fingers (AXe).
set -u
D=$(cd "$(dirname "$0")" && pwd); mkdir -p out; T0=$SECONDS
say() { echo "[$((SECONDS - T0)) s] $*"; }
lim() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
( mkdir -p axe && curl -fsSL -o axe.tar.gz https://github.com/cameroncooke/AXe/releases/download/v2.3.0/AXe-macOS-v2.3.0-universal.tar.gz \
  && echo "30ce35792b98bf65374383ff68c764a55241402b4948f8bf660b156ddcb0357a  axe.tar.gz" | shasum -a 256 -c && tar xzf axe.tar.gz -C axe ) & get=$!
( mkdir -p again && cd again && cp "$D/again.mjs" . && npm init -y >/dev/null && npm i --silent --no-audit --no-fund ws@8.18.3 ) & ws=$!
RT=$(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-[0-9-]*' | sort -V | tail -1); say "runtime $RT"
d=$(xcrun simctl create phone "$1" "$RT"); say "made $d"
xcrun simctl boot "$d"; lim 240 xcrun simctl bootstatus "$d" | tail -3; say "booted: $?"
xcrun simctl ui "$d" appearance dark
wait $ws; node again/again.mjs "$2" >out/server.log 2>&1 & sleep 2; cat out/server.log
wait $get; export AXE=$(find "$PWD/axe" -name axe -type f -perm +111 | head -1); say "tool: $AXE $("$AXE" --version 2>&1 | head -1)"
lim 60 xcrun simctl openurl "$d" "http://127.0.0.1:3210/home"; say "opened: $?"; sleep 12
lim 40 xcrun simctl io "$d" screenshot out/00-first.png; say "first picture: $?"
# Safari's own hint goes with the first touch.
lim 40 "$AXE" tap -x 190 -y 160 --udid "$d"; say "first touch: $?"; sleep 1
TYPE="$1" lim 660 node "$D/walk.mjs" "$d" out "$FLOWS" 2>&1; say "walked: $?"
cat out/misses.log 2>/dev/null | head -20
