set -uo pipefail
D="$RUNNER_TEMP/days"; O="$RUNNER_TEMP/out"; mkdir -p "$D" "$O"
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:STORIES_KEY -in .github/stories.enc | tar xz
unset STORIES_KEY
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
for k in 1 2 3; do docker run -d -p 127.0.0.1:854$k:8545 ghcr.io/foundry-rs/foundry:v1.5.1 "anvil --host 0.0.0.0 --port 8545 --chain-id 31337 --accounts 10 --balance 10000 --block-base-fee-per-gas 0 --silent" >/dev/null; done
for k in 1 2 3; do timeout 60 bash -c "until curl -sf -X POST -H 'content-type: application/json' --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\"}' http://127.0.0.1:854$k; do sleep 0.2; done" >/dev/null; done
cd services/svc-protocol
export EVERYDAY=test
one() { SEED=$1 RUNS=$2 BEHIND=$3 REQUIRE_EVM_CHAIN=1 PROTOCOL_RPC_URL=http://127.0.0.1:854$4 STORY=$O/$5.log timeout $7 pnpm exec vitest run src/keeper/random.test.ts -t "$6" > $O/$5.txt 2>&1; }
if [ "$MACHINE" = 1 ]; then
  (for S in 36039099 36053017; do LOST=1 one $S 1 1 1 a$S 'forgets or holds up' 200; done) &
  (for S in 36056043 36056063; do LOST=1 one $S 1 1 2 a$S 'forgets or holds up' 200; done) &
  (for S in 35063017 35063039 35066039 35063016 35069027; do one $S 1 1 3 b$S seed 200; done) & wait
fi
R=1; B=${N:-110}; T='forgets or holds up'; export LOST=1
[ "$MACHINE" = 5 ] || [ "$MACHINE" = 6 ] && { R=55; B=1; T=seed; unset LOST; }
for k in 1 2 3; do one $(( ${BASE:-37000000} + MACHINE * 10000 + k * 3000 )) $R $B $k $k "$T" 1300 & done; wait

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
