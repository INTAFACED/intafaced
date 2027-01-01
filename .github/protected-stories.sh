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
export REQUIRE_EVM_CHAIN=1 LOST=1
for k in 1 2 3; do timeout 60 bash -c "until docker exec pg$k psql -U intafaced -h 127.0.0.1 -d intafaced_test -c 'select 1' >/dev/null 2>&1; do sleep 0.3; done"; done
fresh() { docker rm -f c$1 >/dev/null 2>&1; docker ps -q --filter publish=854$1 | xargs -r docker rm -f >/dev/null; docker run -d --name c$1 -p 127.0.0.1:854$1:8545 ghcr.io/foundry-rs/foundry:v1.5.1 "anvil --host 0.0.0.0 --port 8545 --chain-id 31337 --accounts 10 --balance 10000 --block-base-fee-per-gas 0 --silent" >/dev/null; timeout 60 bash -c "until curl -sf -X POST -H 'content-type: application/json' --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\"}' http://127.0.0.1:854$1; do sleep 0.2; done" >/dev/null; }
# <seed> <chain> <log> <name> <how many> <seconds> <file>
one() { SEED=$1 RUNS=$5 BEHIND=$5 FROZEN=$5 HOMES=$5 TWICE=$5 TEST_DATABASE_URL=postgres://intafaced:intafaced@127.0.0.1:544$2/intafaced_test PROTOCOL_RPC_URL=http://127.0.0.1:854$2 STORY=$O/$3.log timeout $6 pnpm exec vitest run src/keeper/$7.test.ts -t "$4" > $O/$3.txt 2>&1; }
END=$(( $(date +%s) + ${MUCH:-540} ))
many() { local n=0; while [ $(date +%s) -lt $END ]; do fresh $2; one $(($1 + n * 100)) $2 $2-$n "$3" ${4:-25} 420 ${5:-random}; n=$((n+1)); done; }
B=98000000; H='comes home, and nowhere else'; Z='gives nothing away'; F='forgets or holds up'; T='one payment goes once'; E1='only what somebody confirmed'
plant() { cp $2 /tmp/w0; sed -i "$3" $2; cmp -s $2 /tmp/w0 && echo "nothing planted: $1" >> $O/no; k=0; for q in 1 2 3; do fresh $q; one $((B + $4 + q * 1000)) $q $q-$1 "$T" 110 420 twice & done; wait; cp /tmp/w0 $2; }
W=src/keeper; E=src/embedded-wallet
seeds() { local q=$1 n=0; shift; fresh $q; for s in "$@"; do n=$((n+1)); one $s $q $q-$n-$s "$T" 1 120 twice; done; }
case $MACHINE in
1) for q in 1 2 3; do seeds $q 91641204 91642206 88240712 91641204 91642206 88240712 91641204 91642206 88240712 91641204 91642206 88240712 & done; wait
   for k in 1 2 3; do many $((B + 100000 + k * 20000)) $k "$T" 25 twice & done; wait;;
2|3|4) for k in 1 2 3; do many $((B + MACHINE * 100000 + k * 20000)) $k "$T" 25 twice & done; wait;;
5) plant 1 src/numbers-over.ts "s/at.is === 'failed'/at.is === 'failed' || ('isDown' in at \&\& at.isDown === true)/" 510000
   plant 2 $W/sends.ts "s/AND hash = \${hash} AND tries = 1/AND hash = \${hash}/" 520000
   plant 3 $W/sends.ts "s/ ? 'twin' : 'new'/ ? 'new' : 'new'/" 530000
   plant 4 $E/sends.ts "s/ ? 'twin' : null;/ ? null : null;/" 540000;;
6) plant 1 $E/node-send.ts "s/await sends.close({ ...press, nonce, call: null }).catch(() => undefined);//" 610000
   plant 2 $E/node-send.ts "s/if (!isThere) goesOn(await sends.wouldTake(press, one, isOver));//" 620000
   plant 3 src/numbers-over.ts "s/blockAt(ask, top.height - DEEP)/blockAt(ask, top.height)/" 630000
   plant 4 $W/use.ts "s/return whileFrozen.heldFor({ client, keeper, chainId }, { by: userId, from, data });/return null;/" 640000;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
