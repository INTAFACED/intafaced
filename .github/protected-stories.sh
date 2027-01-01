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
one() { SEED=$1 RUNS=$5 BEHIND=$5 FROZEN=$5 HOMES=$5 LISTS=$5 TAKES=$5 TEST_DATABASE_URL=postgres://intafaced:intafaced@127.0.0.1:544$2/intafaced_test PROTOCOL_RPC_URL=http://127.0.0.1:854$2 STORY=$O/$3.log timeout $6 pnpm exec vitest run src/keeper/$7.test.ts -t "$4" > $O/$3.txt 2>&1; }
END=$(( $(date +%s) + ${MUCH:-540} ))
many() { local n=0; while [ $(date +%s) -lt $END ]; do fresh $2; one $(($1 + n * 100)) $2 $2-$n "$3" ${4:-25} 420 ${5:-random}; n=$((n+1)); done; }
B=${BASE:-83000000}; H='comes home, and nowhere else'; Z='gives nothing away'; F='forgets or holds up'; L='an account is theirs by'; T='only a wallet that we made'; E='only what somebody confirmed'
plant() { cp $2 /tmp/w0; sed -i "$3" $2; cmp -s $2 /tmp/w0 && echo "nothing planted: $1" >> $O/no; k=0; for q in 1 2 3; do fresh $q; one $((B + $4 + q * 1000)) $q $q-$1 "$5" 25 200 whose & done; wait; cp /tmp/w0 $2; }
W=src/keeper
case $MACHINE in
1) many $((B + 100000)) 1 "$L" 25 whose & many $((B + 120000)) 2 "$L" 25 whose & many $((B + 140000)) 3 "$T" 25 whose & wait;;
2) export EVERYDAY=test; many $((B + 200000)) 1 "$H" & many $((B + 220000)) 2 "$H" & STOPPED=1 many $((B + 240000)) 3 "$Z" & wait;;
3) export EVERYDAY=test; STOPPED=0 many $((B + 300000)) 1 "$Z" & many $((B + 320000)) 2 "$F" & many $((B + 340000)) 3 "$F" & wait;;
4) many $((B + 400000)) 1 "$E" & many $((B + 420000)) 2 "$E" & many $((B + 440000)) 3 "$F" & wait;;
5) plant 1 $W/own-account.ts "s/own_since <= now() - make_interval(hours => \${OWN_AFTER_HOURS})/own_since <= now()/" 510000 "$L"
   plant 2 $W/own-account.ts "s/return owner === key;/return true;/" 520000 "$L"
   plant 3 $W/warnings.ts "s/if (key !== null \&\& key === state.owner)/if (key !== null)/" 530000 "$L"
   plant 4 $W/warnings.ts "s/if (row.own !== null \&\& row.own !== now.owner) await this.deps.own?.forget(row, row.own);//" 540000 "$L"
   plant 5 $W/warnings.ts "s/await this.leave(row, 'unfollowed');/return;/" 550000 "$L"
   plant 6 $W/warnings.ts "s/    if (row.own !== null) await this.deps.own?.forget(row, row.own);//" 560000 "$L";;
6) plant 1 $W/which-wallet.ts "s/const LANDS_S = 3_600n;/const LANDS_S = 0n;/" 610000 "$T"
   plant 2 $W/which-wallet.ts "s/return known !== null \&\& has(known, who.from);/return false;/" 620000 "$T"
   plant 3 $W/which-wallet.ts "s/if (what === 'make' || what === 'accept') return has(await all(who.by), who.from);//" 630000 "$T"
   plant 4 $W/which-wallet.ts "s/said.byGuardians \&\& now.timestamp < said.frozenUntil \&\& said.next === who.from/said.next === who.from/" 640000 "$T"
   plant 5 $W/which-wallet.ts "s/if (daily \&\& !open.includes('brought wallet') \&\& !has(await made(call.by), daily)) return 'brought wallet';//" 650000 "$T"
   plant 6 src/embedded-wallet/what-leaves.ts "s/    return staysTheirs(userId, pays);/    return staysTheirs(userId, pays) || (await protects(userId, pays));/" 660000 "$L";;
esac

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
