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
plant() { cp $2 /tmp/before; sed -i "$3" $2; cmp -s $2 /tmp/before && echo "nothing planted" > $O/no$1; many $1 $4 $5 500; cp /tmp/before $2; }
B=${BASE:-48000000}
case $MACHINE in
1) WALLET=made one 1 20033064 20033252 20033360 20078602 21074862 21013798 20039125 20041553 20083965 20036706 20088682 20068472 21066016 21017598 &
   WALLET=made one 2 21114929 41039773 41067348 41026962 41016561 4033201 4073603 4106652 70200109 225096 627691 554084 566933 1403098 1407610 &
   WALLET=made one 3 21076516 21014791 21120147 21116376 21033058 21093953 21129729 21026640 21100439 15704 20379 17971 566750 30596 & wait;;
2|3) export WALLET=made FREEZES=1; for k in 1 2 3; do many $k $((B + MACHINE * 10000 + k * 3000)) 900 & done; wait;;
4) export WALLET=test FREEZES=1; for k in 1 2 3; do many $k $((B + MACHINE * 10000 + k * 3000)) 900 & done; wait;;
5) export WALLET=test; for k in 1 2; do many $k $((B + MACHINE * 10000 + k * 3000)) 900 & done; WALLET=made many 3 $((B + 59000)) 900 & wait;;
6) export WALLET=made
   plant 1 $E/sends.ts "s/ ? 'twin' : null;/ ? null : null;/" $((B + 61000)) 400
   FREEZES=1 plant 2 $E/node-send.ts 's/if (held !== null || !(await/if (!(await/' $((B + 62000)) 200
   FREEZES=1 plant 3 $E/node-send.ts "s/if (!isThere) {/if (false) {/" $((B + 63000)) 200
   plant 4 $E/sends.ts 's/!row.one \&\& !row.isClosed \&\& row.id === id/!row.one \&\& row.id === id/' $((B + 64000)) 300
   plant 5 $E/sends.ts 's/return { isOut: its.some.*/return { isOut: false };/' $((B + 65000)) 200
   FREEZES=1 PLANT='asks nobody' many 6 $((B + 66000)) 60 200;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
