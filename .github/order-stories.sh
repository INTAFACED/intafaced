set -uo pipefail
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:STORIES_KEY -in .github/stories.enc | tar xz; unset STORIES_KEY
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
T=src/next/live/from-wallet/order-stories.test.ts; V="node node_modules/vitest/vitest.mjs run $T --testTimeout=1200000"
export HOLDS=1 SERVICE=real APP_ENV=test INTAFACED_SCREENING_FAIL_CLOSED=off
one() { k=$1; shift; for S in "$@"; do SEED=$S STORIES=1 SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.log timeout 200 $V >> $O/$k.txt 2>&1; done; }
many() { SEED=$2 STORIES=$3 SHORT=0 OUT=$O/$1.jsonl TELL=$O/$1.log timeout ${4:-1100} $V >> $O/$1.txt 2>&1; }
E=../../services/svc-protocol/src/embedded-wallet
B=${BASE:-48000000}
E=../../services/svc-protocol/src/embedded-wallet; export WALLET=made; B=49000000
put() { cp $1 /tmp/before; sed -i "$2" $1; cmp -s $1 /tmp/before && echo "nothing planted" > $O/no; }
all() { for k in 1 2 3; do many $k $((B + MACHINE * 10000 + k * 3000)) $1 780 & done; wait; }
case $MACHINE in
1) put $E/node-send.ts 's/if (held !== null || !(await/if (!(await/'; FREEZES=1 all 400;;
2) put $E/node-send.ts "s/if (!isThere) {/if (false) {/"; FREEZES=1 all 100;;
3) FREEZES=1 PLANT='asks nobody' all 60;;
4) put $E/sends.ts "s/ ? 'twin' : null;/ ? null : null;/"; all 800;;
5) put $E/sends.ts 's/return { isOut: its.some.*/return { isOut: false };/'; all 800;;
6) put $E/sends.ts 's/!row.one \&\& !row.isClosed \&\& row.id === id/!row.one \&\& row.id === id/'; all 800;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
