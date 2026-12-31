set -uo pipefail
ONE=f7c9f1720e4562642e5efae9579a55b4a68839ec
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
L=(21b1eb4adcb13c07661cbf88504c0e078bd453ba d5a31b1423e7e0446c0c8e97eee466c2be8c7ac5 a25de78092a5efb9ed99eb8fd196f3f2cdaef83d 81a0ea62c9f34a184e79651d44f12294ae8bd9d8 f7c9f1720e4562642e5efae9579a55b4a68839ec 9fdc792d42bd1ddc9b2efc064b77f6562a3680a4)
[ "$MACHINE" = 7 ] && L=(x x x x x x ec3a5119e7fc0242aeac5aa342045b8102d3df68)
B=/tmp/bank-${L[$((MACHINE-1))]}; R="node dist/bank/play.js --program $B/svc-bank --root $B --nats /tmp/nats-server --at-once 3"
echo "$B" > $O/which.txt; timeout 1500 $R --scenes all --out $O > $O/said.txt 2>&1; echo "exit $?" >> $O/said.txt

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
