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
cd apps/customer
T=src/next/live/from-wallet/order-stories.test.ts; V="node node_modules/vitest/vitest.mjs run $T --testTimeout=1200000"
if [ "$MACHINE" = 1 ]; then
  (node_modules/.bin/tsc --noEmit -p . > $O/tsc.txt 2>&1; echo "tsc $?" >> $O/tsc.txt) &
  (cd ../..; pnpm exec oxlint apps/customer/$T apps/customer/src/next/live/from-wallet/order-stories.testkit.ts > $O/lint.txt 2>&1; echo "lint $?" >> $O/lint.txt) &
  (for S in 566933 627691 554084 1403098 1407610 205092 210658 221667 225096 2106048; do SEED=$S STORIES=1 SHORT=0 OUT=$O/2.jsonl TELL=$O/2.log $V >> $O/2.txt 2>&1; done) &
  wait
  (time node node_modules/vitest/vitest.mjs run $T) > $O/plain.txt 2>&1
elif [ "$MACHINE" -le 8 ]; then
  # the stretch where it was, as it was: three at once
  for k in 1 2 3; do (SEED=$((3000000 + MACHINE*10000 + k*3000)) STORIES=2000 SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.log $V > $O/$k.txt 2>&1) & done; wait
else
  # the same stories again and again, with everything that is asked written down
  cat > "$RUNNER_TEMP/trace.py" <<'TRACEPY'
import sys
p=sys.argv[1]; s=open(p).read()
a="""    (method, params, chainId) =>
      gets(page(), async () => {
        if (how.isSilent) return undefined;"""
assert a in s
s=s.replace(a,"""    async (method, params, chainId) => { const t0=clock.now(); const got = await
      gets(page(), async () => {
        if (how.isSilent) return undefined;""")
b="""        return { ...(said as object), status: judge.bad.has(String(params[0])) ? '0x0' : '0x1', logs: [] };
      });
"""
assert b in s
s=s.replace(b,b.replace("      });\n","      });\n      if (process.env['TRACE']) log(`   ~ ${page().name} ${method} ${JSON.stringify(params).slice(0,190)} (asked ${((t0)/1000).toFixed(1)}) = ${JSON.stringify(got)?.slice(0,200)}`); return got; };\n"))
c="  const serves = async (page: Page, method: string, path: string, body: Record<string, unknown>): Promise<Result<unknown>> => {\n"
s=s.replace(c,c+"    if (process.env['TRACE'] && !(method==='GET')) log(`   ~ ${page.name} SERVICE ${method} ${path} ${JSON.stringify(body).slice(0,200)}`);\n")
s=s.replace("    const asks = <T>(does: () => Promise<T>): Promise<T> => gets(page(), does);\n    return {\n","    const asks = async <T>(does: () => Promise<T>): Promise<T> => { const t0=clock.now(); const got=await gets(page(), does); if (process.env['TRACE']) log(`   ~ ${page().name} DOOR ${String(does).slice(0,70)} (asked ${((t0)/1000).toFixed(1)}) = ${JSON.stringify(got,(k,v)=>typeof v==='bigint'?String(v):v)?.slice(0,300)}`); return got; };\n    return {\n")
open(p,'w').write(s)
TRACEPY
  python3 "$RUNNER_TEMP/trace.py" src/next/live/from-wallet/order-stories.testkit.ts
  sed -i 's/for (const seed of SEEDS) {/for (const seed of process.env["AGAIN"] ? Array(Number(process.env["AGAIN"])).fill(SEEDS.at(-1)) : SEEDS) {/' $T
  for k in 1 2 3 4; do (for turn in 1 2 3 4 5; do TRACE=1 AGAIN=100 SEED=1413553 STORIES=1 SHORT=0 OUT=$O/$k.jsonl TELL=$O/$k.all timeout 300 $V >> $O/$k.txt 2>&1
  python3 - $O/$k.all $O/$k.log <<'P'
import re,sys,os
o=open(sys.argv[2],'a'); all_=re.split(r'(?m)^(?=story )',open(sys.argv[1]).read())
for s in all_:
    if '!!' in s: o.write(s)
if not os.path.exists(sys.argv[2]+'.good'):
    for s in all_:
        if s.startswith('story') and '!!' not in s: open(sys.argv[2]+'.good','w').write(s); break
P
  rm $O/$k.all; done) & done; wait
fi

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
