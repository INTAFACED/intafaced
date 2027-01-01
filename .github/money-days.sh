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
# the same day again and again, four at a time as at night
again() { local part=$1 mins=$2 end; shift 2; end=$((SECONDS + mins * 60)); export part; t=0
  while [ $SECONDS -lt $end ]; do t=$((t+1)); for s in "$@"; do echo "$t $s"; done; [ $t -ge 400 ] && break; done | xargs -P 4 -L 1 bash -c '[ $(date +%s) -gt '$(( $(date +%s) + mins * 60 ))' ] && exit 0; timeout 400 node dist/play.js --part '$part' --from $1 --days 1 --at-once 1 --steps 50 --out "$O/r$0-$1" > "$O/known-$0-$1.txt" 2>&1; c=$?; echo "$1 $0 exit $c" >> "$O/known.txt"; [ $c = 0 ] && rm -rf "$O/r$0-$1" "$O/known-$0-$1.txt"; true'; }
case $MACHINE in
1) again get-paid,wallet-promises 24 73271540168;;
2) again get-paid,wallet-promises 24 73271510042;;
3) again get-paid,wallet-promises 24 42020510082;;
4) again people-pay,wallet-promises 24 42020520112;;
5) again get-paid,wallet-promises 24 73271540168 73271510042 42020510082;;
6) cd ../..; pnpm turbo run build --filter='@intafaced/svc-savings^...' --filter='@intafaced/svc-money^...' --output-logs=errors-only > "$O/build.txt" 2>&1; cd services/svc-savings
   for t in 1 2 3 4 5; do SEED=52730460014 RUNS=1 timeout 280 pnpm exec vitest run test/stories.test.ts > "$O/savings-$t.txt" 2>&1; echo "savings $t exit $?" >> "$O/known.txt"; done;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
