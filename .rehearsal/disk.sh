#!/bin/bash
# how long one safe save takes, and the database under load. About a minute.
mkdir -p ~/fio; cd ~/fio
fio --name=save --rw=write --bs=8k --size=256m --ioengine=sync --fdatasync=1 --runtime=20 --time_based --output-format=json | jq -c '{saves_per_s:.jobs[0].write.iops, p50_ms:(.jobs[0].sync.lat_ns.percentile["50.000000"]/1e6), p99_ms:(.jobs[0].sync.lat_ns.percentile["99.000000"]/1e6), p999_ms:(.jobs[0].sync.lat_ns.percentile["99.900000"]/1e6)}'
rm -f save*; D=~/pgt; B=/usr/lib/postgresql/16/bin
[ -d $D ] || $B/initdb -D $D -A trust >/dev/null
$B/pg_ctl -D $D -o "-p 5599 -k /tmp -c listen_addresses=''" -l $D/log -w start >/dev/null
$B/createdb -h /tmp -p 5599 t 2>/dev/null && $B/pgbench -h /tmp -p 5599 -i -s 20 -q t 2>/dev/null
$B/pgbench -h /tmp -p 5599 -c 4 -j 2 -T 25 t 2>/dev/null | grep -E 'latency|tps'
$B/pg_ctl -D $D -m fast -w stop >/dev/null
