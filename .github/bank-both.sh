set -uo pipefail
ONE=0c1e303e361184cc3d6f2151b86dd059d0d5c860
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
NEW=/tmp/bank-0c1e303e361184cc3d6f2151b86dd059d0d5c860; OLD=/tmp/bank-87948857614e4c16c1eed7a662c5449bfcf384f0; M=../../services/svc-money
B=$NEW; [ "$MACHINE" = 1 ] && B=$OLD
R="node dist/bank/play.js --program $B/svc-bank --root $B --nats /tmp/nats-server --at-once 3 --money $M"
echo "$B" > $O/which.txt
if [ "$MACHINE" -le 2 ]; then for i in $(seq 9); do mkdir -p $O/r$i; timeout 400 $R --from 133300 --days 3 --steps 46 --out $O/r$i > $O/r$i/said.txt 2>&1; echo "exit $?" >> $O/r$i/said.txt; tail -3 $O/r$i/said.txt >> $O/said.txt; done
else timeout 1300 $R --from $((MACHINE * 1000 + 150300)) --days 24 --steps 45 --out $O > $O/said.txt 2>&1; echo "exit $?" >> $O/said.txt; fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
