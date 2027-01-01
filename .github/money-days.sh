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
P=get-paid,wallet-promises
day() { timeout 400 node dist/play.js --part $1 --from $2 --days 1 --steps $3 --out "$O/$4" >> "$O/known.txt" 2>&1; }
three() { n=0; while [ $# -gt 0 ]; do n=$((n+1)); for s in ${@:1:3}; do day $WHO $s $ST r$n-$s & done; wait; shift $(($#<3?$#:3)); done; }
play() { timeout ${T:-1300} node dist/play.js --part $1 --from $2 --days 100000 --at-once $3 --steps ${4:-50} --out "$O/d" > "$O/days.txt" 2>&1; }
pl() { timeout 900 node dist/plants.js --of $1 --only $2 --days $3 --at-once 4 --out "$O/p$1$2" >> "$O/plants.txt" 2>&1; }
case $MACHINE in
1) WHO=people-pay ST=50; three 1217061 1217061 1217061; WHO=$P; three 1213072 1213072 1213053 1213027 1213029 1213031 1213095 1213108 1213112 1213144 1213143 1213072; T=800 play wallet-promises 1231000 4;;
2) pl get-paid 12 100; for n in 6 7 22 24; do pl wallet-promises $n 60; done;;
3) play wallet-promises 1232000 4;;
4) play $P 1233000 4;;
5) play people-pay,wallet-promises 1234000 4;;
6) play $P,people-pay 1235000 4 60;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
