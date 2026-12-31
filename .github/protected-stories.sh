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
case $MACHINE in
B=${BASE:-52000000}; F='forgets or holds up'; Z='gives nothing away'; A='only what somebody confirmed'
export EVERYDAY=test
case $MACHINE in
1|2) export STOPPED=1; for k in 1 2 3; do many $((B + MACHINE * 100000 + k * 20000)) $k "$Z" 25 & done; wait;;
3) export STOPPED=0; for k in 1 2 3; do many $((B + 300000 + k * 20000)) $k "$Z" 25 & done; wait;;
4) i=1; for S in 35069027 37059000 37063000 37069000; do for E in test brought; do EVERYDAY=$E one $S $((i%3+1)) 9-$E-$S "seed $S.*$F" 1 200; i=$((i+1)); done; done
   for k in 1 2 3; do many $((B + 400000 + k * 20000)) $k "$F" & done; wait;;
5) many $((B + 520000)) 1 "$A" 12 & EVERYDAY=brought many $((B + 540000)) 2 "$A" 12 & many $((B + 560000)) 3 "$A" 12 & wait;;
6) export STOPPED=1; MUCH=1
   p() { fresh $1; PLANT="$2" one $((B + 600000 + $4 * 1000)) $1 $1-$4 "$Z" 25 400; }
   p 1 'no fee' x 1 & p 2 'nobody says it is stopped' x 2 & p 3 'money asked by nobody' x 3 & wait
   U=src/keeper/use.ts; L=src/embedded-wallet/what-leaves.ts; cp $U /tmp/u0; cp $L /tmp/l0
   p 1 'out of protected money' x 4 & p 2 'signed out' x 5 & p 3 'wallet asks nobody' x 6 & wait
   sed -i 's/if (!(await whileFrozen.protects(at, call.data))) return now;//' $U; cmp -s $U /tmp/u0 && echo no > $O/no7
   for k in 1 2 3; do p $k '' x 7$k & done; wait; cp /tmp/u0 $U
   sed -i "s/if (out === null) return null;/if (out === null) return 'lets fetch';/" $L; cmp -s $L /tmp/l0 && echo no > $O/no8
   for k in 1 2 3; do p $k '' x 8$k & done; wait; cp /tmp/l0 $L;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
