#!/bin/bash
# Boots two iPhones, opens the page in Mobile Safari, walks flow.yaml with real touches and films it.
set -u
D=$(cd "$(dirname "$0")" && pwd); mkdir -p out; T0=$SECONDS; say() { echo "[$((SECONDS - T0)) s] $*"; }
sw_vers | tail -2; xcodebuild -version | head -1; xcrun simctl list runtimes | grep iOS; java -version 2>&1 | head -1
( curl -fsSL -o maestro.zip https://github.com/mobile-dev-inc/Maestro/releases/download/cli-2.14.0/maestro.zip \
  && echo "8ec4d45b57d8fe1cabac5063fba93fe8badd1b0768a01918be2c192b28b96500  maestro.zip" | shasum -a 256 -c && unzip -q maestro.zip ) &
get=$!
( cd "$D/site" && exec python3 -m http.server 8080 ) >out/server.log 2>&1 &
RT=$(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-[0-9-]*' | sort -V | tail -1); say "runtime $RT"
big=$(xcrun simctl create big "iPhone 16" "$RT") && small=$(xcrun simctl create small "iPhone SE (3rd generation)" "$RT"); say "made $big $small"
xcrun simctl boot "$big"; xcrun simctl boot "$small"
for d in $big $small; do xcrun simctl bootstatus "$d" >/dev/null; xcrun simctl ui "$d" appearance dark; done; say booted
wait $get; say "tool here"; export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
for d in $big $small; do xcrun simctl openurl "$d" http://localhost:8080/; done; sleep 8
xcrun simctl io "$big" screenshot out/big-0.png; xcrun simctl io "$small" screenshot out/small-0.png; say "first pictures"
for n in big small; do
  d=${!n}; mkdir -p "out/$n"
  xcrun simctl io "$d" recordVideo --codec h264 --force "out/$n.mp4" & v=$!
  ( cd "out/$n" && timeout 400 ../../maestro/bin/maestro --udid "$d" test "$D/flow.yaml" ) >"out/$n.log" 2>&1; say "$n walked: $?"
  kill -INT $v; wait $v 2>/dev/null; tail -40 "out/$n.log"
done
