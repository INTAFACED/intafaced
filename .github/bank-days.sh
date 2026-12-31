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
for B in "$RUNNER_TEMP"/banks/bank-*; do S=$(basename $B); mkdir -p /tmp/$S; tar xzf $B/bank.tgz -C /tmp/$S; done
cd packages/money-judge
P="node dist/bank/play.js --program"
case "$MACHINE" in 1) S=2b21e4398b7553b9a9d06d2f0602a77ccd83b16b;; 2) S=7c07103803e19d7decd6df91ca37153e553571f6;; 3) S=0a4c061d8392ff73fa352523293338667e081ac8;; *) S=19e84de6b9b02a8a37fcc6518545600cabb9b39a;; esac
B=/tmp/bank-$S; echo "$B" > $O/which.txt; R="$P $B/svc-bank --root $B --nats /tmp/nats-server --at-once 3"
if [ "$MACHINE" -le 4 ]; then mkdir -p $O/scenes; timeout 1000 $R --from 1 --scenes all --out $O/scenes > $O/scenes.txt 2>&1; echo "exit $?" >> $O/scenes.txt; fi
if [ "$MACHINE" = 4 ]; then for i in 1 2 3 4 5 6; do timeout 200 $R --from 10307 --days 1 --steps 45 --out $O/again-$i > $O/again-$i.txt 2>&1; done; timeout 300 $R --from 6310 --days 9 --steps 45 --out $O > $O/said.txt 2>&1
elif [ "$MACHINE" -gt 4 ]; then timeout 780 $R --from $((MACHINE * 1000 + 300)) --days 26 --steps 45 --out $O > $O/said.txt 2>&1; echo "exit $?" >> $O/said.txt; else echo "0 days" > $O/said.txt; fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
