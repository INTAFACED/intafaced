set -uo pipefail
O="$RUNNER_TEMP/days"; mkdir -p "$O"; D="$RUNNER_TEMP/out"; mkdir -p "$D"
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
{
P="node dist/play.js --at-once 5 --out"
S="$MACHINE"; W=wallet-promises; B=wallet-promises,people-pay
say() { tee -a "$D/said.txt"; }
case $MACHINE in
1) for i in 1 2 3; do $P "$D" --part $W --from 62500 --days 1 2>&1 | say; $P "$D" --part $W --from 64514 --days 1 2>&1 | say; $P "$D" --part $B --from 64514 --days 1 2>&1 | say; $P "$D" --part $B --from 64510 --days 1 2>&1 | say;  $P "$D" --part $B --from 62500 --days 1 2>&1 | say; done;;
2) for S in 4038 16525 71537 4; do $P "$D" --part $W --from $S --days 1 2>&1 | say; $P "$D" --part $B --from $S --days 1 2>&1 | say; done; $P "$D" --part $W --from 62500 --days 50 2>&1 | say;;
3|4) $P "$D" --part $B --from $((S*1000+80500)) --days 30 2>&1 | say;;
5|6) $P "$D" --part $B --from $((S*1000+80500)) --days 45 2>&1 | say;;
7|8) timeout 1500 node dist/plants.js --of people-pay --part $((S-6))/2 --days 100 --out "$D/plants" 2>&1 | say;;
9|10|11|12) timeout 1500 node dist/plants.js --of wallet-promises --part $((S-8))/4 --days 100 --out "$D/plants" 2>&1 | say;;
esac
true
} > /dev/null 2>&1
tar cz -C "$D" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$O/said.bin" "$RUNNER_TEMP/cert.pem"
