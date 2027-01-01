#!/bin/bash
# does the app answer, how fast, and what does it use? About a minute.
set -uo pipefail
U=http://localhost:3210
for i in $(seq 30); do c=$(curl -s -o /dev/null -w '%{http_code}' -m 10 $U); [ "$c" = 200 ] && break; sleep 2; done
echo "first page: HTTP $c"; [ "$c" = 200 ] || exit 1
for i in $(seq 200); do curl -s -o /dev/null -w '%{time_total}\n' -m 10 $U; done | sort -n | awk '{a[NR]=$1*1000} END{printf "page ms: median %.0f, slowest tenth over %.0f, worst %.0f\n", a[int(NR*.5)], a[int(NR*.9)], a[NR]}'
free -m | sed -n 2p; df -h / | tail -1; sar -u 5 6 | tail -1
