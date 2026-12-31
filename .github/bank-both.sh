set -uo pipefail
ONE=5d18edd3cc5a4158b8206627d66e06b77ce690ff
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
NEW=/tmp/bank-5d18edd3cc5a4158b8206627d66e06b77ce690ff; MAIN=/tmp/bank-e226a2b28f37f482378bc2366c2bd2a7a5059fda; M=../../services/svc-money
END=$(( $(date +%s) + 1080 ))
F=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1
year() { local n=$1 c=/tmp/clock-$1; while [ $(date +%s) -lt $END ]; do echo "+0" > $c; mkdir -p $O/y$n
  env LD_PRELOAD=$F FAKETIME_TIMESTAMP_FILE=$c FAKETIME_NO_CACHE=1 FAKETIME_DONT_FAKE_MONOTONIC=1 DONT_FAKE_MONOTONIC=1 node dist/bank/play.js --program $NEW/svc-bank --root $NEW --nats /tmp/nats-server --at-once 1 --scenes 'a year of rent' --from $n --out $O/y$n > $O/y$n/said.txt 2>&1; echo "$n exit $?: $(grep -a 'rent:\|^day\|wrong' $O/y$n/said.txt | head -3 | tr '\n' '|')" >> $O/said.txt; n=$((n+10)); done; }
R="node dist/bank/play.js --program $MAIN/svc-bank --root $MAIN --nats /tmp/nats-server --at-once 3 --money $M"
if [ "$MACHINE" -le 4 ]; then
  sudo apt-get install -y -q faketime > $O/apt.txt 2>&1 || { sudo apt-get update -q >> $O/apt.txt 2>&1; sudo apt-get install -y -q faketime >> $O/apt.txt 2>&1; }
  ls -la $F >> $O/apt.txt 2>&1
  for k in 1 2 3; do year $((MACHINE * 1000 + k)) & done; wait
elif [ "$MACHINE" = 5 ]; then for i in $(seq 3); do mkdir -p $O/r$i; timeout 400 $R --from 133300 --days 3 --steps 46 --out $O/r$i > $O/r$i/said.txt 2>&1; echo "exit $?" >> $O/r$i/said.txt; tail -3 $O/r$i/said.txt >> $O/said.txt; done
else timeout 1300 $R --from 160300 --days 24 --steps 45 --out $O > $O/said.txt 2>&1; echo "exit $?" >> $O/said.txt; fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
