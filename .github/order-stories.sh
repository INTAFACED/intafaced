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
cd apps/customer
if [ "$MACHINE" = 1 ]; then (cd ../..; timeout 400 pnpm exec eslint apps/customer/src/next/live/from-wallet/order-stories.test.ts apps/customer/src/next/live/from-wallet/order-stories.testkit.ts > $O/lint.txt 2>&1; echo "lint $?" >> $O/lint.txt); node_modules/.bin/tsc --noEmit -p . > $O/tsc.txt 2>&1; echo "tsc $?" >> $O/tsc.txt; (time node node_modules/vitest/vitest.mjs run src/next/live/from-wallet/order-stories.test.ts) > $O/plain.txt 2>&1; fi
# three at once, each its own seeds
for k in 1 2 3; do
  S=$(( ${BASE:-1400000} + MACHINE * 2000 + k * 600 ))
  (SEED=$S STORIES=${N:-500} SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.log timeout 420 node node_modules/vitest/vitest.mjs run src/next/live/from-wallet/order-stories.test.ts --testTimeout=1200000 > $O/$k.txt 2>&1) &
done; wait
if [ "$MACHINE" = 2 ]; then for S in 205092 210658 221667 225096 554084 566933 627691 600512 566750; do SEED=$S STORIES=1 SHORT=0 OUT=$O/9.jsonl TELL=$O/9.log node node_modules/vitest/vitest.mjs run src/next/live/from-wallet/order-stories.test.ts --testTimeout=1200000 >> $O/9.txt 2>&1; done; fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
