set -uo pipefail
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
cd packages/money-judge
export O
again() { export part=$1 UNTIL=$(( $(date +%s) + $2 * 60 )); shift 2
  for t in $(seq 300); do for s in "$@"; do echo "$t $s"; done; done | xargs -P 4 -L 1 bash -c '[ $(date +%s) -gt $UNTIL ] && exit 0; timeout 400 node dist/play.js --part $part --from $1 --days 1 --at-once 1 --steps 50 --out "$O/r$0-$1" > "$O/known-$0-$1.txt" 2>&1; c=$?; echo "$1 $0 exit $c" >> "$O/known.txt"; [ $c = 0 ] && rm -rf "$O/r$0-$1" "$O/known-$0-$1.txt"; true'; }
round() { node dist/play.js --part $1 --from $2 --days 9000 --minutes $3 --at-once 4 --steps 50 --out "$O/$4" > "$O/$4.txt" 2>&1; }
ALL=get-paid,wallet-promises,people-pay
case $MACHINE in
1) again $ALL 9 7060004; round $ALL 8100000 10 d;;
2) git fetch -q --depth 1 origin main; git checkout -q FETCH_HEAD -- src; node ../../tooling/scripts/tsc.mjs -p tsconfig.json > "$O/old.txt" 2>&1; again $ALL 9 7060004; round get-paid 8200000 8 d;;
3) round get-paid,wallet-promises 8300000 20 d;;
4) round people-pay,wallet-promises 8400000 20 d;;
5) F=../../services/svc-money/dist/promises.js; cp $F /tmp/promises.js; grep -c 'const back = takes.flatMap' $F > "$O/plant.txt"
   sed -i "s/^\( *\)const back = takes.flatMap.*/&\n if (back.length > 0) throw new Error('planted');/" $F; diff /tmp/promises.js $F >> "$O/plant.txt"; round get-paid,wallet-promises 8500000 18 d;;
6) for n in 10 11 12; do timeout 400 node dist/plants.js --of get-paid --only $n --days 60 --from 3600 --out "$O/p" >> "$O/plants.txt" 2>&1; done; rm -rf "$O/p"; round get-paid 8600000 6 d;;
esac
true

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
