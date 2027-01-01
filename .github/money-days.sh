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
  for t in $(seq 400); do for s in "$@"; do echo "$t $s"; done; done | xargs -P 4 -L 1 bash -c '[ $(date +%s) -gt $UNTIL ] && exit 0; timeout 400 node dist/play.js --part $part --from $1 --days 1 --at-once 1 --steps 50 --out "$O/r$0-$1" > "$O/known-$0-$1.txt" 2>&1; c=$?; echo "$1 $0 exit $c" >> "$O/known.txt"; [ $c = 0 ] && rm -rf "$O/r$0-$1" "$O/known-$0-$1.txt"; true'; }
case $MACHINE in
1|2) again get-paid,wallet-promises 20 9010175;;
3|4) git fetch -q --depth 1 origin 5f4ebadc18b66917d058c320802adc736c72ec08; git checkout -q FETCH_HEAD -- ../../services/svc-get-paid/src; (cd ../../services/svc-get-paid && node ../../tooling/scripts/tsc.mjs -p tsconfig.json) > "$O/old.txt" 2>&1; grep -c 'private async announce' ../../services/svc-get-paid/dist/promises.js ../../services/svc-get-paid/src/promises.ts >> "$O/old.txt"; again get-paid,wallet-promises 20 9010175;;
5|6) cd ../..; git fetch -q --depth 1 origin 9b4de067aaf37644b5dd30307c588b61406927d8; git checkout -q -f FETCH_HEAD; pnpm install --frozen-lockfile --prefer-offline > "$O/install.txt" 2>&1; pnpm turbo run build --filter=@intafaced/money-judge --filter=@intafaced/svc-money --filter=@intafaced/svc-personal-pay --filter=@intafaced/svc-get-paid --output-logs=errors-only > "$O/build.txt" 2>&1; cd packages/money-judge
  E=$((SECONDS + 1260)); t=0; while [ $SECONDS -lt $E ]; do t=$((t+1)); node dist/play.js --part people-pay,wallet-promises --from 42020520108 --days 8 --at-once 4 --steps 50 --out "$O/n$t" > "$O/n$t.txt" 2>&1; rm -f "$O/n$t/days.jsonl"; done;;
esac
true

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
