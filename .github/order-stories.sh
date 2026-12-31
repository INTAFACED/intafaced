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
if [ "$MACHINE" = 2 ] || [ "$MACHINE" = 3 ]; then cat > /tmp/plant.py <<'PLANT'
import sys
p='src/next/live/from-wallet/index.ts';s=open(p).read()
if sys.argv[1]=='1':
    a="        if (sent.is === 'lost') return nobodyKnows;\n"
    b="        if (sent.is === 'lost') return refuse(nothingMore(no('next.planted', 'Nothing was sent. Try again.')));\n"
else:
    a="      if (answer.ok) {\n        if (!left()) keep({ ...g, heard: true });\n"
    b="      if (answer.ok) {\n        if (g.resumed) return refuse(nothingMore(no('next.planted', 'Nothing was ordered.')));\n        if (!left()) keep({ ...g, heard: true });\n"
assert s.count(a)==1,s.count(a); open(p,'w').write(s.replace(a,b))
PLANT
python3 -I /tmp/plant.py $((MACHINE - 1)); echo planted > $O/planted.txt; fi
T=src/next/live/from-wallet/order-stories.test.ts; V="node node_modules/vitest/vitest.mjs run $T --testTimeout=1200000"
one() { k=$1; shift; for S in "$@"; do SEED=$S STORIES=1 SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.log timeout 200 $V >> $O/$k.txt 2>&1; done; }
if [ "$MACHINE" = 1 ]; then
  one 1 10084032 10083362 10087797 10065069 10069263 10129371 10104015 10094155 7044993 7120774 5049304 5109827 4033201 4073603 224237 205092 219200 218270 225617 221667 223476 225945 225200 &
  one 2 6129922 6049600 5095075 5078609 4106652 4129511 223846 225096 204772 205020 210658 219216 554084 566933 627691 &
  one 3 4053239 3083563 2106048 1403098 1407610 600512 566750 91946 1413553 1408666 &
  wait
  (cd ../..; timeout 400 pnpm exec oxlint apps/customer/src/next/live/from-wallet/order-stories.test.ts apps/customer/src/next/live/from-wallet/order-stories.testkit.ts > $O/lint.txt 2>&1; echo "lint $?" >> $O/lint.txt) &
  (node_modules/.bin/tsc --noEmit -p . > $O/tsc.txt 2>&1; echo "tsc $?" >> $O/tsc.txt) &
  wait
  (time node node_modules/vitest/vitest.mjs run $T src/next/live/from-wallet/from-wallet.test.ts) > $O/plain.txt 2>&1
else for k in 1 2 3; do
  S=$(( ${BASE:-10000000} + MACHINE * 10000 + k * 3000 ))
  (SEED=$S STORIES=2730 SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.log timeout 1200 $V > $O/$k.txt 2>&1) &
done; wait; fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
