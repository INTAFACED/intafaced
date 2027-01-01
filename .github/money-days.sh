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
P=get-paid
export O
play() { timeout ${T:-900} node dist/play.js --part ${Q:-$P} --from $1 --days 100000 --at-once 4 --steps 50 --out "$O/d" > "$O/days.txt" 2>&1; }
known() { local part=$1 steps=$2 times=$3; shift 3; for t in $(seq $times); do for s in "$@"; do echo "$part $steps $t $s"; done; done | xargs -P 4 -L 1 bash -c 'timeout 400 node dist/play.js --part $0 --from $3 --days 1 --at-once 1 --steps $1 --out "$O/r$2-$3" > "$O/known-$2-$3.txt" 2>&1; echo "$3 $2 exit $?" >> "$O/known.txt"'; }
G=../../services/svc-get-paid
case $MACHINE in
1) cd $G; node ../../tooling/scripts/tsc.mjs -p tsconfig.json --noEmit > "$O/types.txt" 2>&1; echo "types $?" >> "$O/types.txt"; (cd ../..; node_modules/.bin/oxlint services/svc-get-paid) > "$O/lint.txt" 2>&1; echo "lint $?" >> "$O/lint.txt"
   for t in 1 2 3; do npx vitest run test/nodes.test.ts test/undone.test.ts > "$O/new$t.txt" 2>&1; done;;
2) cd $G; git fetch -q --depth 1 origin main; git checkout -q FETCH_HEAD -- src; git diff --cached --stat > "$O/old-src.txt"; npx vitest run test/nodes.test.ts > "$O/old.txt" 2>&1;;
3) cd $G; npx vitest run > "$O/all.txt" 2>&1;;
4) known get-paid 50 8 1355030 1353108;;
5) T=420 play 1500000;;
6) T=420 play 1510000;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
