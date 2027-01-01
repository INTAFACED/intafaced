set -uo pipefail
ONE=837ac9b9e9c8c5da04a51671ceaa1d4de2cf1e14
D="$RUNNER_TEMP/days"; mkdir -p "$D"; O="$RUNNER_TEMP/out"; mkdir -p "$O"
cat > "$RUNNER_TEMP/cert.pem" <<"PEM"
-----BEGIN CERTIFICATE-----
MIIDBTCCAe2gAwIBAgIUbQVs1ji7dwgr03KLCG7qjoQQMgYwDQYJKoZIhvcNAQEL
BQAwEjEQMA4GA1UEAwwHc3RvcmllczAeFw0yNjEyMzEwNDIwNTFaFw0yNzAxMzAw
NDIwNTFaMBIxEDAOBgNVBAMMB3N0b3JpZXMwggEiMA0GCSqGSIb3DQEBAQUAA4IB
DwAwggEKAoIBAQDOP98mF/i4jxdaXxL8eC/9w3btYZzkhXFLJJ18ArJQ/VmnD7NZ
shQ7Qi+53zqRmYGUEs+FTmag5XLhncSFxwIBqmi5oq8TjFSH6vDrQJCjtJ4ExepA
6XLuLRSq5jkvEzUdZRRKhHn5+VwMNuXuMQML9aIgJaEKr+3NLUxQHC0Gg1KfKf3U
xI9HZEl1QVKKBJgGtEKvHhvoosjBZr0QO2WPOZZnxNIvBULckDSsdPvfsDNi7Qtp
D+p0J/fJEXeJJnrgv+ya4zmJo0v+R1jOrqqyCpFM+j3/uopko4+a3xHqc+8o4Wk3
U9Vf4bXYVJaZcrMPsISfj6qVBaJRvXrlvjQnAgMBAAGjUzBRMB0GA1UdDgQWBBSg
CPg7lJbH7Xr+FHPnJ6NHFbLU3TAfBgNVHSMEGDAWgBSgCPg7lJbH7Xr+FHPnJ6NH
FbLU3TAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQA6hRkCJGaS
SQHLmxxP8Hy1O/6otZ9ky41YBUcmTtFV84LMr2yuocHccknomO3hv0KAAD4nmToH
WUT98t63gCGTHXeyvFjySSl3kjsTzi8h0uNZTL+veM1zOdHtCy19zNI3v0y9Ft+7
/8qXQo92uOLpu6TKI7Z6VXQUkpZTguIlpLjerLhqO8EODIcn6+UUE7eOzgiFA8og
23oaMOlOIp2k7PYtl57bPGR/oeUHc7Ug6t4StvWZeWMP2rzaiemNckHT076uDd/c
HqXjcLhcGU4Xu95fBjxUQZFcAbt+vWh2EuSv18EL68+yKk85PLC4XpeehO0yZoJV
JNYDwEN6Jl83
-----END CERTIFICATE-----
PEM
for B in "$RUNNER_TEMP"/banks/bank-*; do S=$(basename $B); mkdir -p /tmp/$S; tar xzf $B/bank.tgz -C /tmp/$S; done
if [ -f "$RUNNER_TEMP/banks/bank.tgz" ]; then mkdir -p "/tmp/bank-$ONE"; tar xzf "$RUNNER_TEMP/banks/bank.tgz" -C "/tmp/bank-$ONE"; fi
cd packages/money-judge
NEW=/tmp/bank-$ONE
END=$(( $(date +%s) + 1320 ))
F=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1
year() { local n=$1 c=/tmp/clock-$1 T=$END; [ -n "${2:-}" ] && T=$(( $(date +%s) + 1 )); while [ $(date +%s) -lt $T ]; do echo "+0" > $c; mkdir -p $O/y$n
  env LD_PRELOAD=$F FAKETIME_TIMESTAMP_FILE=$c FAKETIME_NO_CACHE=1 FAKETIME_DONT_FAKE_MONOTONIC=1 DONT_FAKE_MONOTONIC=1 node dist/bank/play.js --program $NEW/svc-bank --root $NEW --nats /tmp/nats-server --at-once 1 --scenes 'a year of rent' --from $n --out $O/y$n > $O/y$n/said.txt 2>&1; echo "$n exit $?: $(grep -a 'rent:\|^day\|wrong' $O/y$n/said.txt | head -3 | tr '\n' '|')" >> $O/said.txt; n=$((n+10)); done; }
sudo apt-get install -y -q faketime > $O/apt.txt 2>&1 || { sudo apt-get update -q >> $O/apt.txt 2>&1; sudo apt-get install -y -q faketime >> $O/apt.txt 2>&1; }
case $MACHINE in
1) for k in 1501 1512 6532; do year $k once & done; wait; for k in 1602 2611 4611; do year $k once & done; wait; for k in 4641 6612 6631; do year $k once & done; wait;;
esac
for k in 1 2 3; do year $((MACHINE * 1000 + 700 + k)) & done; wait

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
