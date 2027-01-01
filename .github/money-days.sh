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
export O
cat > /tmp/patch.py <<'P'
import re
def ed(p,rs):
    s=open(p).read()
    for a,b in rs:
        assert s.count(a)>=1,(p,a); s=s.replace(a,b)
    open(p,'w').write(s)
ed('dist/day.js',[("s.said.slice(-15)","s.said"),("p.told(40)","p.told(1e6)"),("told: red","told: true"),("LOG_LEVEL: 'error'","LOG_LEVEL: 'warn'")])
ed('dist/power.js',[("this.said.length > 200","this.said.length > 1e6")])
ed('dist/parts/people-pay.js',[("book.must('3 free', free <= high","book.say(`AT ${Date.now()} try ${times} ${who.key} ${who.address} free ${usd(free)} low ${usd(low)} high ${usd(high)} held ${seen.held} asOf ${second} replaced ${book.replaced} sent ${seen.sent.map((p)=>p.note+' '+p.state).join(', ')} links ${seen.links.map((l)=>l.note+' '+l.state).join(', ')}`);\n        book.must('3 free', free <= high")])
import glob
p=glob.glob('node_modules/@intafaced/pretend-chain/dist/provider.js')[0]
ed(p,[("this.transcript.push(line);","this.transcript.push(line); line.at = Date.now();"),("`${l.n} [","`@${l.at} ${l.n} ["),(".slice(0, 160)",".slice(0, 420)")])
P
python3 /tmp/patch.py
one() { timeout 200 node dist/play.js --part people-pay --from 1740104 --days 1 --at-once 1 --steps 8 --log --out "$O/r$0" > "$O/known-$0.txt" 2>&1; x=$?; echo "$0 exit $x" >> "$O/known.txt"; if [ $x = 0 ] && [ $0 -gt 3 ]; then rm -rf "$O/r$0"; fi; }
export -f one
seq ${N:-150} | timeout 1900 xargs -P 4 -I{} bash -c one {}
test "$(wc -l < "$O/known.txt")" -gt 20 && ls "$O"/r1/day-1740104.txt

tar cz -C "$O" . | openssl smime -encrypt -binary -aes256 -outform DER -out "$D/said.bin" "$RUNNER_TEMP/cert.pem"
