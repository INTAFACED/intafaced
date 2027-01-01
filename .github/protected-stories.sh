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
for k in 1 2 3; do docker run -d --name pg$k -p 127.0.0.1:544$k:5432 --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=intafaced -e POSTGRES_PASSWORD=intafaced -e POSTGRES_DB=intafaced_test postgres:16-alpine >/dev/null; done
for k in 1 2 3; do timeout 60 bash -c "until curl -sf -X POST -H 'content-type: application/json' --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\"}' http://127.0.0.1:854$k; do sleep 0.2; done" >/dev/null; done
cd services/svc-protocol
export REQUIRE_EVM_CHAIN=1 LOST=1 TRACE=1
for k in 1 2 3; do timeout 60 bash -c "until docker exec pg$k psql -U intafaced -h 127.0.0.1 -d intafaced_test -c 'select 1' >/dev/null 2>&1; do sleep 0.3; done"; done
fresh() { docker rm -f c$1 >/dev/null 2>&1; docker ps -q --filter publish=854$1 | xargs -r docker rm -f >/dev/null; docker run -d --name c$1 -p 127.0.0.1:854$1:8545 ghcr.io/foundry-rs/foundry:v1.5.1 "anvil --host 0.0.0.0 --port 8545 --chain-id 31337 --accounts 10 --balance 10000 --block-base-fee-per-gas 0 --silent" >/dev/null; timeout 60 bash -c "until curl -sf -X POST -H 'content-type: application/json' --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\"}' http://127.0.0.1:854$1; do sleep 0.2; done" >/dev/null; }
# <first seed> <chain> <log> <how many>
one() { SEED=$1 BEHIND=$4 TEST_DATABASE_URL=postgres://intafaced:intafaced@127.0.0.1:544$2/intafaced_test PROTOCOL_RPC_URL=http://127.0.0.1:854$2 STORY=$O/$3.log timeout 420 pnpm exec vitest run src/keeper/random.test.ts -t "forgets or holds up" > $O/$3.txt 2>&1; }
case $MACHINE in
1|2) S=83440814; [ $MACHINE = 2 ] && S=83440319
  for n in 1 2 3 4 5 6 7 8; do for k in 1 2 3; do fresh $k; one $S $k r$n-$k 1 & done; wait; done;;
*) END=$(( $(date +%s) + 900 )); for k in 1 2 3; do ( n=0; while [ $(date +%s) -lt $END ]; do fresh $k; one $((84000000 + MACHINE * 100000 + k * 20000 + n * 100)) $k f$n-$k 25; n=$((n+1)); done ) & done; wait;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
