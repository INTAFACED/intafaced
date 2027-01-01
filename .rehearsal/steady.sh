#!/bin/bash
# one line every 10 minutes: does the server stay fast? "steady.sh install" starts it for two days, without it one line now
set -uo pipefail; export LC_ALL=C
if [ "${1:-}" = install ]; then
  sudo systemd-run --unit=steady --uid="$(id -u)" --setenv=HOME="$HOME" --working-directory="$HOME" --on-active=5s --on-unit-active=10min --timer-property=AccuracySec=5s bash "$(readlink -f "$0")" && echo "watching every 10 minutes"; exit
fi
L=~/steady.csv; [ -f $L ] || echo 'time,core_MBps,save_p50_ms,save_p99_ms,stolen_pct,busy_pct,app_http,app_p50_ms,app_p95_ms' > $L
st(){ awk '/^cpu /{t=0; for(i=2;i<=9;i++)t+=$i; print t, $9, $5+$6}' /proc/stat; }
a=($(st)); sleep 20; b=($(st)); T=$((b[0]-a[0])); steal=$(awk "BEGIN{printf \"%.2f\",100*(${b[1]}-${a[1]})/$T}"); busy=$(awk "BEGIN{printf \"%.1f\",100-100*(${b[2]}-${a[2]})/$T}")
core=$(openssl speed -seconds 5 -evp sha256 -bytes 16384 2>/dev/null | awk '/^(sha256|SHA256)/{v=$NF; sub("k","",v); printf "%.0f", v/1000}')
save=$(cd ~; fio --name=steady --rw=write --bs=8k --size=64m --ioengine=sync --fdatasync=1 --runtime=8 --time_based --output-format=json 2>/dev/null | jq -r '[.jobs[0].sync.lat_ns.percentile|.["50.000000"],.["99.000000"]]|map(./1e6*1000|round/1000)|join(",")'); rm -f ~/steady.0.0
U=${APP_URL:-http://127.0.0.1:3210/}; code=$(curl -s -o /dev/null -w '%{http_code}' -m 10 "$U")
app=$(for i in $(seq 100); do curl -s -o /dev/null -w '%{time_total}\n' -m 10 "$U"; done | sort -n | awk '{a[NR]=$1*1000} END{printf "%.1f,%.1f",a[50],a[95]}')
echo "$(date -u +%FT%TZ),$core,$save,$steal,$busy,$code,$app" | tee -a $L
