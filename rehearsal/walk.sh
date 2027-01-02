#!/bin/bash
# What the page says, box by box, as root on the rented machine. What is added for the rehearsal stands apart and says so.
set -eu
say(){ printf '\n■ %s s  %s\n' "$SECONDS" "$*"; }
cd /root; mkdir -p pictures door; echo ok > door/mode; chmod 755 /root door; chmod 644 door/mode
curl -fsSLO https://raw.githubusercontent.com/INTAFACED/intafaced/$COMMIT/tooling/host/begin.sh
# Rehearsal: who stands outside needs docker before the one command, so the tools come first.
COMMIT=$COMMIT sh begin.sh begin.sh tools > begin.log 2>&1 || { tail -40 begin.log; exit 1; }
tail -1 begin.log
cd /opt/intafaced; [ "${PART:-day}" != doors ] || node tooling/launch/doors.mjs keys
node tooling/launch/link-outside.mjs; cp /tmp/launch-outside/owner.env /root/owner.env
# Rehearsal: a program of GitHub's own may listen on port 443 of another loopback address. The stand-ins take 127.0.0.1 alone.
ss -ltnp 'sport = :443' || true
sed -i "s/as === 'rehearsal' ? \[\] : \[80, 443\]/[]/" /opt/intafaced/tooling/host/host.mjs; git -C /opt/intafaced diff --stat
cd /root; say 'the one command'
T=$SECONDS; O=/tmp/launch-outside
# The page's box, with the stand-ins named behind it.
make_it(){ COMMIT=$COMMIT sh begin.sh owner.env production --also tooling/launch/stand-in.yml,tooling/launch/base.yml --certificate $O/site.pem,$O/site.key --store-ca $O/ca.pem --outside-ca $O/ca.pem; }
# The page says: anything else, paste the box again. So a line that breaks gets its second try, and the log says so.
make_it > make.log 2>&1 || { tail -30 make.log; say "pasted again"; make_it > make.log 2>&1 || { tail -90 make.log; exit 1; }; }
tail -6 make.log; say "the platform stands after $((SECONDS-T)) s"
# Rehearsal: the walkers come from this machine's own network, which no country list knows.
cd /opt/intafaced; node tooling/launch/link-country.mjs
node tooling/host/host.mjs open 2>&1 | tail -3
cp $O/ca.pem /usr/local/share/ca-certificates/rehearsal.crt && update-ca-certificates > /dev/null
corepack enable 2>/dev/null || { curl -fsSL https://registry.npmjs.org/pnpm/-/pnpm-10.25.0.tgz | tar xz -C /root && ln -sf /root/package/bin/pnpm.cjs /usr/local/bin/pnpm && chmod +x /root/package/bin/pnpm.cjs; }
pnpm install --frozen-lockfile --ignore-scripts --filter . --filter '@intafaced/customer...' > /root/install.log 2>&1 || { tail -20 /root/install.log; exit 1; }
apt-get install -yq --no-install-recommends libnss3-tools > /dev/null 2>&1
command -v google-chrome || { echo 'no chrome'; exit 1; }
say 'the day begins'
NODE_EXTRA_CA_CERTS=$O/ca.pem PART="${PART:-day}" BOXES="$R/boxes" node tooling/launch/link-day.mjs
