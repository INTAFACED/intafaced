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
export REQUIRE_EVM_CHAIN=1 LOST=1
fresh() { docker rm -f c$1 >/dev/null 2>&1; docker ps -q --filter publish=854$1 | xargs -r docker rm -f >/dev/null; docker run -d --name c$1 -p 127.0.0.1:854$1:8545 ghcr.io/foundry-rs/foundry:v1.5.1 "anvil --host 0.0.0.0 --port 8545 --chain-id 31337 --accounts 10 --balance 10000 --block-base-fee-per-gas 0 --silent" >/dev/null; timeout 60 bash -c "until curl -sf -X POST -H 'content-type: application/json' --data '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_chainId\"}' http://127.0.0.1:854$1; do sleep 0.2; done" >/dev/null; }
# <seed> <chain> <file> <name> <how many> <seconds>
one() { SEED=$1 RUNS=$5 BEHIND=$5 FROZEN=$5 PROTOCOL_RPC_URL=http://127.0.0.1:854$2 STORY=$O/$3.log timeout $6 pnpm exec vitest run src/keeper/random.test.ts -t "$4" > $O/$3.txt 2>&1; }
END=$(( $(date +%s) + ${MUCH:-1080} ))
many() { local n=0; while [ $(date +%s) -lt $END ]; do fresh $2; one $(($1 + n * 100)) $2 $2-$n "$3" ${4:-40} 420; n=$((n+1)); done; }
B=${BASE:-46000000}; F='forgets or holds up'; Z='gives nothing away'; A='only what somebody confirmed'
case $MACHINE in
1) i=1; for S in 35069027 37059000 37063000 37069000; do for E in test made brought; do EVERYDAY=$E one $S $((i%3+1)) 9-$i "seed $S.*$F" 1 200; i=$((i+1)); done; done
   for S in 45010015 45010039 45010050 45010065 45010071; do EVERYDAY=made one $S 1 8-$S "seed $S.*$F" 1 200; done; for S in 45010000 45010030; do EVERYDAY=test one $S 1 8-$S "seed $S.*$F" 1 200; done
   export EVERYDAY=brought; for k in 1 2 3; do many $((B + 100000 + k * 20000)) $k "$F" & done; wait;;
2) export EVERYDAY=test; for k in 1 2 3; do many $((B + 200000 + k * 20000)) $k "$F" & done; wait;;
3) export EVERYDAY=made; for k in 1 2 3; do many $((B + 300000 + k * 20000)) $k "$F" & done; wait;;
4) for k in 1 2; do EVERYDAY=test many $((B + 400000 + k * 20000)) $k "$Z" 25 & done; EVERYDAY=made many $((B + 460000)) 3 "$Z" 25 & wait;;
5) EVERYDAY=test many $((B + 520000)) 1 "$A" 12 & EVERYDAY=made many $((B + 540000)) 2 "$A" 12 & EVERYDAY=made many $((B + 560000)) 3 "$A" 12 & wait;;
6) export EVERYDAY=made; PLANT='wallet asks nobody' one $((B + 600000)) 1 1-0 "$Z" 25 400 & EVERYDAY=test PLANT='signed out' one $((B + 610000)) 2 2-0 "$Z" 25 400 & EVERYDAY=test PLANT='old tickets' one $((B + 620000)) 3 3-0 "$Z" 25 400 & wait
   N=src/embedded-wallet/node-send.ts; cp $N /tmp/n0
   for k in 1 2 3; do fresh $k; done
   sed -i 's/if (held !== null || !(await/if (!(await/' $N; cmp -s $N /tmp/n0 && echo "nothing planted" > $O/no1; for k in 1 2 3; do one $((B + 630000 + k * 1000)) $k $k-1 "$Z" 40 500 & done; wait; cp /tmp/n0 $N;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
