#!/bin/bash
# run.sh <device type> <recorded.json.gz>: boots one iPhone, opens the recorded page in Mobile Safari, walks flow.yaml with real touches and films it.
set -u
D=$(cd "$(dirname "$0")" && pwd); mkdir -p out; T0=$SECONDS
say() { echo "[$((SECONDS - T0)) s] $*"; }
lim() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
sw_vers | tail -2; xcodebuild -version | head -1; sysctl -n hw.ncpu hw.memsize; xcrun simctl list runtimes | grep iOS
( curl -fsSL -o maestro.zip https://github.com/mobile-dev-inc/Maestro/releases/download/cli-2.14.0/maestro.zip \
  && echo "8ec4d45b57d8fe1cabac5063fba93fe8badd1b0768a01918be2c192b28b96500  maestro.zip" | shasum -a 256 -c && unzip -q maestro.zip ) & get=$!
( mkdir -p again && cd again && cp "$D/again.mjs" . && npm init -y >/dev/null && npm i --silent --no-audit --no-fund ws@8.18.3 ) & ws=$!
RT=$(xcrun simctl list runtimes | grep -o 'com.apple.CoreSimulator.SimRuntime.iOS-[0-9-]*' | sort -V | tail -1); say "runtime $RT"
d=$(xcrun simctl create phone "$1" "$RT"); say "made $d"
xcrun simctl boot "$d"; lim 240 xcrun simctl bootstatus "$d" | tail -3; say "booted: $?"
xcrun simctl ui "$d" appearance dark
wait $ws; node again/again.mjs "$2" >out/server.log 2>&1 & sleep 3; cat out/server.log
U=$(node -e "const z=require('zlib'),f=require('fs');console.log(JSON.parse(z.gunzipSync(f.readFileSync(process.argv[1]))).origin)" "$2")
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' -H 'accept: text/html' "$U/home"
lim 60 xcrun simctl openurl "$d" "$U/home"; say "opened: $?"; sleep 15
lim 40 xcrun simctl io "$d" screenshot out/00-first.png; say "first picture: $?"
wait $get; say "tool: $?"; export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000
xcrun simctl io "$d" recordVideo --codec h264 --force out/film.mp4 >/dev/null 2>&1 & v=$!
for f in "$D"/flows/${FLOW:-*}.yaml; do
  n=$(basename "$f" .yaml); echo "== $n" >>out/page.log
  lim 540 maestro/bin/maestro --udid "$d" test --debug-output "$PWD/dbg/$n" --flatten-debug-output "$f" >"out/$n.log" 2>&1; say "$n: $?"
  lim 30 xcrun simctl io "$d" screenshot "out/$n-end.png" >/dev/null 2>&1
  find . "$HOME/.maestro" -name "[1-9][a-z]-*.png" -not -path "./out/*" -newer out/server.log -exec cp {} out/ \; 2>/dev/null
  grep -E "FAILED|not found|rror" "out/$n.log" | head -4 | cut -c1-200
done
kill -INT $v; sleep 4; say done; cat out/misses.log 2>/dev/null | head -40
