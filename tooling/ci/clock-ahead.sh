#!/usr/bin/env bash
# Runs a command with the wall clock a year ahead, so a test that passes only until a date typed into it (or a fixture)
# fails today, not on that date (main went red with no commit to blame when 1 Dec 2026 passed).
#
#   bash tooling/ci/clock-ahead.sh <command> [args…]
#
# libfaketime, preloaded, moves every clock read of the command and its children (node, cargo's test binaries) by
# CLOCK_AHEAD (default +365d); the monotonic clock is left alone, so timers and timeouts run at their real pace.
# With CLOCK_AHEAD_SYSTEM=1 (CI) it also preloads the shift for every process the command starts, whatever environment
# a tool hands its children (turbo passes a task only the variables turbo.json names; a test may start a script with
# only PATH): /etc/ld.so.preload and /etc/faketimerc, both removed when the command ends.
# Containers keep the real clock, but for the test Postgres, which postgres-ahead.sh starts a year ahead. Before running
# the command it proves the shift took: node must read a date at least 360 days after the real one, or this fails, so a broken preload can never pass
# as a green run.
set -euo pipefail

lib=${CLOCK_AHEAD_LIB:-/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1}
if [ ! -e "$lib" ]; then
  sudo apt-get install -y --no-install-recommends libfaketime > /dev/null 2>&1 ||
    { sudo apt-get update -qq > /dev/null && sudo apt-get install -y --no-install-recommends libfaketime > /dev/null; }
fi
[ -e "$lib" ] || { echo "::error::libfaketime is not installed at $lib"; exit 1; }

real=$(date -u +%s)
export LD_PRELOAD="$lib${LD_PRELOAD:+:$LD_PRELOAD}"
export FAKETIME="${CLOCK_AHEAD:-+365d}"
export FAKETIME_DONT_FAKE_MONOTONIC=1
export FAKETIME_DISABLE_SHM=1
# File times stay real: a shifted mtime made vite resolve a workspace package as missing.
export NO_FAKE_STAT=1
# Chromium keeps the real clock: under the preload Playwright's own waits misfire (a strict-mode error came back as a
# 1 s timeout). Browser-driven tests still run; the page's clock is today's.
export FAKETIME_SKIP_CMDS=chrome,headless_shell

seen=$(node -e 'process.stdout.write(String(Math.floor(Date.now() / 1000)))')
if [ $((seen - real)) -lt $((360 * 86400)) ]; then
  echo "::error::the clock did not move ahead: node reads $(date -u -d "@$seen" +%FT%TZ), the real clock $(date -u -d "@$real" +%FT%TZ)"
  exit 1
fi
echo "Clock moved $FAKETIME: the command reads $(date -u -d "@$seen" +%FT%TZ) (real $(date -u -d "@$real" +%FT%TZ))"
if [ "${CLOCK_AHEAD_SYSTEM:-}" != 1 ]; then exec "$@"; fi

restore() { sudo rm -f /etc/ld.so.preload /etc/faketimerc; }
trap restore EXIT
printf '%s\n' "$FAKETIME" | sudo tee /etc/faketimerc > /dev/null
printf '%s\n' "$lib" | sudo tee /etc/ld.so.preload > /dev/null
bare=$(env -i PATH="$PATH" node -e 'process.stdout.write(String(Math.floor(Date.now() / 1000)))')
if [ $((bare - real)) -lt $((360 * 86400)) ]; then
  echo "::error::a process started with only PATH reads $(date -u -d "@$bare" +%FT%TZ): the system-wide preload did not take"
  exit 1
fi
"$@"
