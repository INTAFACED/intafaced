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
one() { SEED=$1 RUNS=$5 BEHIND=$5 FROZEN=$5 HOMES=$5 PROTOCOL_RPC_URL=http://127.0.0.1:854$2 STORY=$O/$3.log timeout $6 pnpm exec vitest run src/keeper/random.test.ts -t "$4" > $O/$3.txt 2>&1; }
END=$(( $(date +%s) + ${MUCH:-480} ))
many() { local n=0; while [ $(date +%s) -lt $END ]; do fresh $2; one $(($1 + n * 100)) $2 $2-$n "$3" ${4:-25} 420; n=$((n+1)); done; }
B=${BASE:-71000000}; H='comes home, and nowhere else'; Z='gives nothing away'; W=src/embedded-wallet/what-leaves.ts
plant() { cp $W /tmp/w0; sed -i "$2" $W; cmp -s $W /tmp/w0 && echo "nothing planted: $1" >> $O/no; k=0; for E in made test made; do k=$((k+1)); fresh $k; EVERYDAY=$E one $((B + $3 + k * 1000)) $k $k-$1 "$H" 20 200 & done; wait; cp /tmp/w0 $W; }
case $MACHINE in
1) export EVERYDAY=made; for k in 1 2 3; do many $((B + 100000 + k * 20000)) $k "$H" & done; wait;;
2) export EVERYDAY=test; for k in 1 2 3; do many $((B + 200000 + k * 20000)) $k "$H" & done; wait;;
3) git fetch -q --depth 1 origin 39d5b47750b32bb57ebb08c06928ad2ff548c26e && git show 39d5b47750b32bb57ebb08c06928ad2ff548c26e:services/svc-protocol/$W > $W || echo "no old file" >> $O/no
   k=0; for E in made test made; do k=$((k+1)); EVERYDAY=$E one $((B + 300000 + k * 1000)) $k $k-0 "$H" 30 400 & done; wait;;
4) k=0; for P in 'money asked by nobody' 'settings ask nobody' 'wallet asks nobody'; do k=$((k+1)); EVERYDAY=made PLANT="$P" one $((B + 400000 + k * 1000)) $k $k-0 "$H" 25 400 & done; wait
   plant 1 "s/if (safe?.functionName === 'approveHash') return 'lets anybody fetch';/if (safe?.functionName === 'approveHash') return null;/" 410000;;
5) plant 1 "s/if (operation !== 0n || gasPrice !== 0n) return 'lets anybody fetch';//" 500000
   plant 2 "s/if (primaryType === 'SafeMessage') return 'lets anybody fetch';//" 510000
   plant 3 "s/ || call.args\[0\].toLowerCase() !== wallet) return/) return/" 520000
   plant 4 "s/act.bytes === 32 ? 'lets anybody fetch' : null/act.bytes === 33 ? 'lets anybody fetch' : null/" 530000;;
6) export STOPPED=1; EVERYDAY=made many $((B + 620000)) 1 "$Z" & EVERYDAY=test many $((B + 640000)) 2 "$Z" & EVERYDAY=made many $((B + 660000)) 3 "$Z" & wait;;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
